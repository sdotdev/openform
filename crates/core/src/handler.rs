//! Takes a request from the screen and always gives a reply.

use std::collections::{HashMap, VecDeque};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex, MutexGuard, OnceLock, TryLockError};
use std::thread;
use std::time::{Duration, Instant};

use base64::prelude::*;
use openform_contracts::artifact::{ArtifactKind, Content, NewFile, NewResult, SourceRef, Tool};
use openform_contracts::buying::{Buying, OffersTaken};
use openform_contracts::command::{
    About, Answer, Changed, Command, CommandError, CommandResult, ErrorCode, Read, Reply, Request,
    SavedResult,
};
use openform_contracts::event::{Context, Draft, EVENT_SCHEMA_VERSION, Source, StreamId};
use openform_contracts::firmware::{BuildStep, FirmwareBuild};
use openform_contracts::id::{AgentId, CommandId, ProjectId, RunId, SessionId, TurnId};
use openform_contracts::kinds::{
    Asker, Body, ChangedBy, Decision, Problem, ProblemKind, ProblemReported,
};
use openform_contracts::project::{
    Access, Notice, OpenedProject, PROJECT_SCHEMA_VERSION, ReadOnlyReason,
};
use openform_contracts::record::{RecordChange, RecordField, RecordRef};
use openform_contracts::run::RunNow;
use openform_contracts::stream::Batch;
use openform_gate::{Gate, Permit, Refused, Wanted};
use openform_processes::Launcher;

use crate::agents::{self, Agents, Computer, Heard, Place, Seat};
use crate::asks::Next;
use crate::board;
use crate::browse;
use crate::crews::Crews;
use crate::engines::{self, Manager};
use crate::error::ProjectError;
use crate::firmware;
use crate::folder;
use crate::history::{Claim, History, Mode, Stream};
use crate::hold;
use crate::keep::{self, Ask, Keeper};
use crate::offers;
use crate::open_in;
use crate::preview::{self, Previews};
use crate::recorder::{Histories, Meanwhile, Recorder};
use crate::registry::Registry;
use crate::skills;
use crate::store::{self, Apart, ProjectStore};
use crate::units;
use openform_contracts::artifact::ArtifactRef;
use openform_contracts::board::{BoardPort, BoardWritten};
use openform_contracts::preview::{PreviewNow, PreviewState};

/// How many replies are kept for a retry. A retry follows within seconds.
const REMEMBERED: usize = 64;

/// How long closing waits for a project that is being opened.
const PATIENCE: Duration = Duration::from_secs(1);
/// The longest that a Pico is waited for each time it restarts.
const PICO_RESTART: Duration = Duration::from_secs(12);

pub struct Core {
    /// openform's own folder for its data, which no delete may reach.
    data: PathBuf,
    registry: Registry,
    pub(crate) histories: Arc<Histories>,
    pub(crate) agents: Agents,
    pub(crate) engines: Arc<Manager>,
    /// openform's own folder for builds. Held for one build at a time.
    building: Mutex<PathBuf>,
    /// How often the user has pressed Stop for a build.
    build_stops: AtomicU64,
    /// How far the build that runs is.
    build_step: Mutex<Option<BuildStep>>,
    previews: Previews,
    skills: Arc<skills::Store>,
    pub(crate) ports: Arc<dyn board::Ports>,
    /// Held by whatever opens or writes a port, so that only one does at a time.
    board_use: Mutex<()>,
    /// What listens to a real board. Held only for a moment, and never while
    /// waiting for `open`: what closes a project holds that and takes this.
    board: Mutex<board::Monitor>,
    apart: Apart,
    open: Mutex<HashMap<ProjectId, OpenProject>>,
    closed: AtomicBool,
    replies: Mutex<Replies>,
    crews: OnceLock<Arc<dyn Crews>>,
    /// Held while the crews hear which projects are open, so that an older list never
    /// comes after a newer one.
    telling: Mutex<()>,
    /// Another window took a project over, and the crews have not heard of it.
    taken_over: AtomicBool,
}

struct OpenProject {
    store: ProjectStore,
    recorder: Recorder,
    /// Absent when the project is open for reading only.
    keeper: Option<Keeper>,
    /// What the keeper knows of.
    kept: (u64, Vec<RecordChange>),
}

impl OpenProject {
    fn new(store: ProjectStore, recorder: Recorder, registry: &Registry) -> Self {
        let writes = *store.access() == Access::ReadWrite;
        let name = &store.project().manifest.name;
        Self {
            keeper: writes
                .then(|| Keeper::new(store.root(), registry.clone(), name, store.saves())),
            kept: (store.saves().count(), store.revisions()),
            store,
            recorder,
        }
    }

    /// Before the project is closed. Another window may open it right after.
    fn last_commit(&mut self, patience: Duration) {
        if let Some(keeper) = self.keeper.take()
            && *self.store.access() == Access::ReadWrite
        {
            keeper.now(patience);
        }
    }

    /// Tells the keeper when the project is not as it was.
    fn keep(&mut self, now: &[RecordChange]) {
        let saves = self.store.saves().count();
        if let Some(keeper) = &self.keeper
            && (self.kept.0 != saves || self.kept.1 != now)
        {
            self.kept = (saves, now.to_vec());
            keeper.changed(&self.store.project().manifest.name);
        }
    }

    /// Writes down what is different now, and what the user changed of it.
    fn record(&mut self, histories: &Histories, mut by_user: Vec<RecordChange>) {
        by_user.extend(self.store.saved_late());
        let meanwhile = Meanwhile {
            during: self.store.during(),
            set_aside: self.store.set_aside_now(),
        };
        let now = self.store.revisions();
        self.keep(&now);
        self.recorder.changed(histories, now, by_user, meanwhile);
        self.store.compared();
    }

    /// Looks at the files after agents worked here, for the last time when it is over.
    /// When that fails, openform goes on watching, and says why when the project is
    /// used.
    fn settle(&mut self, histories: &Histories, is_over: bool) {
        if !self.store.is_watched() || *self.store.access() != Access::ReadWrite {
            return;
        }
        let during = self.store.during();
        let looked = match is_over {
            true => self.store.last_look(),
            false => self.store.look(),
        };
        if *self.store.access() != Access::ReadWrite {
            return;
        }
        let meanwhile = Meanwhile {
            during,
            set_aside: self.store.set_aside_now(),
        };
        let now = self.store.revisions();
        self.keep(&now);
        self.recorder.changed(histories, now, vec![], meanwhile);
        self.store.compared();
        if let Some(keeper) = self.keeper.as_ref().filter(|_| is_over) {
            keeper.soon();
        }
        // The next use of the project meets the same trouble, and tells the user.
        drop(looked);
    }
}

#[derive(Default)]
struct Replies {
    by_id: HashMap<CommandId, Arc<OnceLock<Reply>>>,
    order: VecDeque<CommandId>,
}

/// The board that the project's sketch is built for, and what says so: the board's
/// parts and where each is used. The first that the design holds of an Uno, a
/// Nano, a Mega 2560, an ESP32-S3, an ESP32-C3 and a Raspberry Pi Pico, and else an Uno.
fn board_of(project: &openform_contracts::project::Project) -> (firmware::Board, Vec<SourceRef>) {
    let mut named = Vec::new();
    let mut holds = |model: &str| {
        let mut found = false;
        for part in &project.parts {
            if part.twin_model.as_deref() != Some(model) {
                continue;
            }
            for instance in project.instances.iter().filter(|i| i.part_id == part.id) {
                found = true;
                named.push(SourceRef::Record {
                    target: RecordRef::Instance(instance.id.clone()),
                    fields: vec![RecordField::PartId],
                });
                let part = SourceRef::Record {
                    target: RecordRef::Part(part.id.clone()),
                    fields: vec![RecordField::TwinModel],
                };
                if !named.contains(&part) {
                    named.push(part);
                }
            }
        }
        found
    };
    let (esp32, uno) = (holds("esp32-s3"), holds("uno-r3"));
    let (nano, mega) = (holds("nano-v3"), holds("mega2560"));
    let c3 = holds("esp32-c3");
    let pico = holds("pico");
    let board = match () {
        () if uno => firmware::Board::Uno,
        () if nano => firmware::Board::Nano,
        () if mega => firmware::Board::Mega,
        () if esp32 => firmware::Board::Esp32S3,
        () if c3 => firmware::Board::Esp32C3,
        () if pico => firmware::Board::Pico,
        () => firmware::Board::Uno,
    };
    (board, named)
}

impl Core {
    /// `app_data` is openform's own folder on this computer.
    pub fn new(app_data: PathBuf) -> Self {
        Self::on(app_data, Source::Live, Computer::this())
    }

    /// Where the speech models are, once they are downloaded (the engine `speech`).
    pub fn speech_models(&self) -> Option<PathBuf> {
        Some(self.engines.compiler("speech")?.0)
    }

    /// For tests that use the fake agent. What it does is marked as a test's. It keeps
    /// keys only in memory, so that no test takes away the key of whoever runs it.
    pub fn for_tests(app_data: PathBuf) -> Self {
        let computer = Computer {
            keychain: agents::in_memory(),
            ..Computer::this()
        };
        Self::on(app_data, Source::Test, computer)
    }

    /// With programs from somewhere else than usual, such as the ones of a test.
    pub fn on(app_data: PathBuf, source: Source, computer: Computer) -> Self {
        let histories = Arc::new(Histories::new(History::new(&app_data)));
        let engines = Arc::new(Manager::new(engines::folder(&app_data), engines::catalog()));
        let skills = Arc::new(skills::Store::new(&app_data, &computer.home));
        let core = Self {
            data: app_data.clone(),
            registry: Registry::new(&app_data),
            agents: Agents::new(
                &app_data,
                histories.clone(),
                source,
                computer,
                engines.clone(),
                skills.clone(),
            ),
            engines,
            building: Mutex::new(app_data.join("builds")),
            build_stops: AtomicU64::new(0),
            skills,
            build_step: Mutex::new(None),
            previews: Previews::new(app_data.join("preview")),
            ports: Arc::new(board::System),
            board_use: Mutex::default(),
            board: Mutex::default(),
            histories,
            apart: Apart::new(&app_data),
            open: Mutex::default(),
            closed: AtomicBool::new(false),
            replies: Mutex::default(),
            crews: OnceLock::new(),
            telling: Mutex::default(),
            taken_over: AtomicBool::new(false),
        };
        core.sweep(source);
        core
    }

    /// Ends what an earlier openform left running when it crashed. In the
    /// background, because each program can take some seconds.
    fn sweep(&self, source: Source) {
        let (launcher, histories) = (self.agents.launcher().clone(), self.histories.clone());
        let swept = self.agents.swept().clone();
        let work = move || {
            let left = launcher.sweep().left;
            if left.is_empty() {
                swept.store(true, Ordering::Release);
                return;
            }
            let ids: Vec<_> = left.iter().map(ToString::to_string).collect();
            let message = format!(
                "Something that an agent started before openform last closed is still running, and openform could not end it. Its process number is {}. End it in your system's task manager.",
                ids.join(", ")
            );
            let kind = ProblemKind::Other;
            let body = Body::ProblemReported(ProblemReported {
                problem: Problem { kind, message },
                retrying: false,
            });
            let told = Draft::new(source, jiff::Timestamp::now(), Context::default(), body);
            // openform goes on without it, and tries again at its next start.
            let _ = histories.app().and_then(|app| app.add(vec![told]));
        };
        // The same holds when there is no thread for it.
        let _ = std::thread::Builder::new().name("sweep".into()).spawn(work);
    }

    /// An agent program reads its files for as long as it runs.
    fn not_needed(&self, engine: &str) -> Result<(), CommandError> {
        self.agents.need(engine).map_or(Ok(()), |provider| {
            Err(CommandError {
                code: ErrorCode::NotAllowed,
                message: format!(
                    "{} is open and works with it, so openform did not remove it.",
                    provider.title()
                ),
                next_step:
                    "Close the project, or turn that AI off under AI connections. Then try again."
                        .into(),
                conflicts: vec![],
            })
        })
    }

    /// Ends every agent and closes every project. Call it before openform ends.
    /// It can take some seconds, and nothing can be opened or started after it.
    pub fn close(&self) {
        self.closed.store(true, Ordering::Release);
        // They keep what their agents did, so they end them themselves.
        if let Some(crews) = self.crews.get() {
            crews.close_all();
        }
        self.previews.close();
        hold(&self.board).leave();
        self.agents.close();
        self.engines.stop();
        // Opening a big project can take long. What is cut off there is safe, as it is
        // after a crash, and the app must not hang when its window is gone.
        let begun = Instant::now();
        let mut all = loop {
            match self.open.try_lock() {
                Ok(all) => break all,
                Err(TryLockError::Poisoned(all)) => break all.into_inner(),
                Err(TryLockError::WouldBlock) if begun.elapsed() > PATIENCE => return,
                Err(TryLockError::WouldBlock) => std::thread::sleep(Duration::from_millis(10)),
            }
        };
        // All of them together take no longer than one.
        let begun = Instant::now();
        for (_, mut project) in all.drain() {
            let id = project.store.project().manifest.id.clone();
            project.settle(&self.histories, !self.agents.at_work(&id));
            project.last_commit(keep::PATIENCE.saturating_sub(begun.elapsed()));
            project.recorder.close();
        }
    }

    /// Hears of every new event and every piece of text on its way, in batches,
    /// for the app and for each open project. A new listener takes the place of
    /// the old one.
    ///
    /// Listen before reading events. Then nothing can be missed in between.
    pub fn listen(&self, listener: impl Fn(Batch) + Send + Sync + 'static) {
        self.listen_as("main", listener);
    }

    /// The same for one window among several, by its name. A new listener takes the
    /// place of the old one of that name only.
    pub fn listen_as(&self, name: &str, listener: impl Fn(Batch) + Send + Sync + 'static) {
        self.histories.listen(name, Arc::new(listener));
    }

    /// The window of that name is gone.
    pub fn unlisten(&self, name: &str) {
        self.histories.unlisten(name);
    }

    /// An open project as it is now, for a window that only looks. It is marked as
    /// read only, and what the user has not been told yet stays for the main window.
    pub fn look(&self, id: &ProjectId) -> Result<OpenedProject, CommandError> {
        let mut found = None;
        self.with(id, |store| {
            store.refresh()?;
            let mut view = store.view(vec![]);
            view.access = Access::ReadOnly {
                why: ReadOnlyReason::OpenElsewhere,
            };
            found = Some(view);
            Ok(Answer::Done)
        })?;
        found.ok_or_else(not_open)
    }

    /// The one gate for everything that openform does to the computer. A question
    /// without a project and a session is kept in openform's own history.
    pub fn gate(&self) -> &Arc<Gate> {
        self.agents.gate()
    }

    #[cfg(test)]
    pub(crate) fn agents_at_work(&self, project: &ProjectId) -> bool {
        self.agents.at_work(project)
    }

    /// What every program is started with.
    pub fn launcher(&self) -> &Launcher {
        self.agents.launcher()
    }

    /// The history of an open project, for work that must not happen unless it is
    /// recorded. Ask before starting an agent and before answering an approval, and
    /// do neither when this fails. The user can still edit the project then.
    pub fn history_for_work(&self, id: &ProjectId) -> Result<Arc<Stream>, CommandError> {
        Ok(self.place(&mut hold(&self.open), id)?.history)
    }

    /// Begins to start an agent of a crew, by the same way as a session of the user's.
    /// It returns at once, because the user may have to allow it first.
    pub fn start_seat(
        &self,
        project: &ProjectId,
        seat: Seat,
        heard: Heard,
    ) -> Result<SessionId, CommandError> {
        let is_apart = self.agents.is_seat_apart(&seat)?;
        if !is_apart {
            self.commit_first(project);
        }
        // Held until the agent is known, so that closing cannot miss it.
        let mut all = hold(&self.open);
        if is_apart {
            let place = self.place(&mut all, project)?;
            return self.agents.seat(place, seat, heard);
        }
        let place = self.place_to_work(&mut all, project)?;
        let session = self
            .agents
            .seat(place, seat, heard)
            .inspect_err(|_| self.nothing_began(&mut all, project))?;
        self.work_begins(&mut all, project, &session);
        Ok(session)
    }

    /// Gives an agent of a crew its work. After an error nothing was sent.
    pub fn prompt_seat(
        &self,
        project: &ProjectId,
        session: &SessionId,
        text: &str,
        asked_by: AgentId,
    ) -> Result<TurnId, CommandError> {
        self.history_for_work(project)?;
        let agent_id = asked_by;
        self.agents
            .prompt(project, session, text, Asker::Agent { agent_id })
    }

    /// Waits until an agent of a crew can be given work, or says why it never can. That
    /// takes as long as the user takes to allow its start. It returns when the session
    /// is ended meanwhile.
    pub fn wait_for_seat(
        &self,
        project: &ProjectId,
        session: &SessionId,
    ) -> Result<(), CommandError> {
        self.agents.wait(project, session)
    }

    /// Asks the user for something that openform itself wants to do in an open project,
    /// such as running a check, and waits for the answer.
    pub fn ask(
        &self,
        project: &ProjectId,
        context: &Context,
        wanted: Wanted,
    ) -> Result<Permit, CommandError> {
        let place = self.place(&mut hold(&self.open), project)?;
        let asked = self.agents.ask(&place, context, wanted);
        asked.map_err(|why| {
            let (code, next_step) = match why {
                Refused::ByTheUser => (ErrorCode::NotAllowed, "Allow it, or do it yourself."),
                Refused::Withdrawn => (ErrorCode::NotAllowed, "Start it again if you want it."),
                Refused::Unclear(_) => (ErrorCode::Invalid, "Change what is to be done."),
                Refused::NotRecorded(_) => (
                    ErrorCode::Internal,
                    "Free some space on the disk, then try again.",
                ),
            };
            CommandError {
                code,
                message: format!("It was not allowed: {why}."),
                next_step: next_step.into(),
                conflicts: vec![],
            }
        })
    }

    /// Puts the crews beside this core. Only the first ones count.
    pub fn join(&self, crews: Arc<dyn Crews>) {
        let _ = self.crews.set(crews);
    }

    /// Lets a crew change an open project. False when it is not open for changes, and
    /// then `act` was not called. What the crew writes into the project's history
    /// counts as told, and everything else that is different was done by somebody else.
    pub fn with_project(&self, id: &ProjectId, act: &mut dyn FnMut(&mut ProjectStore)) -> bool {
        let mut all = hold(&self.open);
        let Some(project) = all.get_mut(id) else {
            return false;
        };
        let writes = |store: &ProjectStore| *store.access() == Access::ReadWrite;
        if project.store.keep_the_lock().is_err() || !writes(&project.store) {
            self.previews.stop(id);
            self.taken_over.store(true, Ordering::Release);
            return false;
        }
        // Asked before the files are read, so that nothing can come in between.
        if project.store.is_watched() && !self.agents.at_work(id) {
            project.settle(&self.histories, true);
        }
        // What others did until now is written down first. Otherwise the crew would read
        // it and change it, and it would look like the crew's own work. When this fails,
        // the crew meets the same and says so.
        if let Ok(read) = project.store.read(&[]) {
            project.recorder.tell(read.notices);
        }
        if writes(&project.store) {
            project.record(&self.histories, vec![]);
        }
        act(&mut project.store);
        if writes(&project.store) {
            let told = project.store.told_by_the_crew().to_vec();
            project.recorder.crew_tells(told);
            project.recorder.heed_the_crew(&self.histories);
            project.record(&self.histories, vec![]);
        } else {
            self.taken_over.store(true, Ordering::Release);
        }
        true
    }

    /// The next question that an agent's tools have for openform's window, waited
    /// for no longer than `wait`.
    pub fn next_question(&self, wait: Duration) -> Option<Next> {
        let start = Instant::now();
        loop {
            let asked = self.agents.asks.next();
            if asked.is_some() || start.elapsed() >= wait || self.closed.load(Ordering::Acquire) {
                return asked;
            }
            thread::sleep(Duration::from_millis(100));
        }
    }

    /// The window's answer to one of them.
    pub fn answer_question(&self, id: &str, reply: serde_json::Value) {
        self.agents.asks.answer(id, reply);
    }

    /// Tells the user something about an open project with the next answer about it.
    pub fn tell(&self, id: &ProjectId, notices: Vec<Notice>) {
        if let Some(open) = hold(&self.open).get_mut(id) {
            open.recorder.tell(notices);
        }
    }

    fn crews(&self) -> Result<&Arc<dyn Crews>, CommandError> {
        self.crews.get().ok_or_else(|| CommandError {
            code: ErrorCode::NotSupported,
            message: "This version of openform cannot do that yet.".into(),
            next_step: "Update openform when a newer version is out.".into(),
            conflicts: vec![],
        })
    }

    /// Tells the crews which projects are open for changes now.
    fn tell_the_crews(&self) {
        let Some(crews) = self.crews.get() else {
            return;
        };
        let _telling = hold(&self.telling);
        self.taken_over.store(false, Ordering::Release);
        let mut open = vec![];
        for (id, project) in hold(&self.open).iter_mut() {
            let OpenProject {
                store, recorder, ..
            } = project;
            // Without its history no agent may work, and the user is told of that.
            if *store.access() == Access::ReadWrite
                && let Ok(history) = recorder.for_work(&self.histories)
            {
                open.push((id.clone(), history));
            }
        }
        crews.now_open(open);
    }

    /// Ends all agents of one run, and what the user allowed for it. A run that ended
    /// starts no agent again.
    pub fn end_run(&self, project: &ProjectId, run: &RunId) {
        self.agents.end_run(project, run);
    }

    /// Ends one session, and returns when its program is gone.
    pub fn end_session(&self, project: &ProjectId, session: &SessionId) {
        self.agents.end_session(project, session);
    }

    fn place(
        &self,
        all: &mut HashMap<ProjectId, OpenProject>,
        id: &ProjectId,
    ) -> Result<Place, CommandError> {
        let OpenProject {
            store, recorder, ..
        } = all.get_mut(id).ok_or_else(not_open)?;
        // Another window may have taken over since it was last used.
        store.keep_the_lock()?;
        if let Access::ReadOnly { why } = store.access().clone() {
            self.end_work(id);
            store.no_agents_left();
            return Err(ProjectError::ReadOnly(why).into());
        }
        Ok(Place {
            project: id.clone(),
            root: store.root().to_owned(),
            history: recorder.for_work(&self.histories)?,
            app: self.histories.app()?,
        })
    }

    /// Makes a commit of what is there before somebody else changes it. Call it without
    /// holding the open projects, because it can take a moment, and the others go on.
    fn commit_first(&self, id: &ProjectId) {
        if let Ok(keeper) = self.asker(id) {
            keeper.now(keep::PATIENCE);
        }
    }

    /// The same as [`Self::place`] for a program that is about to start in the folder. From here on, what
    /// changes in it is judged. No program starts when that cannot be done.
    fn place_to_work(
        &self,
        all: &mut HashMap<ProjectId, OpenProject>,
        id: &ProjectId,
    ) -> Result<Place, CommandError> {
        let place = self.place(all, id)?;
        let project = all.get_mut(id).ok_or_else(not_open)?;
        if !self.agents.at_work(id) {
            project.settle(&self.histories, true);
        }
        let watched = project.store.watch();
        project.record(&self.histories, vec![]);
        watched?;
        Ok(place)
    }

    /// No program started. So what changes from here on is the user's again.
    fn nothing_began(&self, all: &mut HashMap<ProjectId, OpenProject>, id: &ProjectId) {
        if let Some(project) = all.get_mut(id) {
            project.settle(&self.histories, !self.agents.at_work(id));
        }
    }

    /// Only names the session. That files are judged is certain already.
    fn work_begins(
        &self,
        all: &mut HashMap<ProjectId, OpenProject>,
        id: &ProjectId,
        session: &SessionId,
    ) {
        if let Some(project) = all.get_mut(id) {
            let _ = project.store.watch_during(session);
        }
    }

    /// Does something that must not happen twice, also when openform closed in
    /// between and the screen asks again.
    fn once(
        &self,
        id: &CommandId,
        act: impl FnOnce() -> Result<Answer, CommandError>,
    ) -> Result<Answer, CommandError> {
        let app = self.histories.app()?;
        match app.claim(id)? {
            Claim::Run => {}
            Claim::Answered(reply) => {
                return match reply.result {
                    CommandResult::Done { answer } => Ok(answer),
                    CommandResult::Failed { error } => Err(error),
                };
            }
            Claim::Unfinished => {
                return Err(CommandError {
                    code: ErrorCode::Internal,
                    message: "openform closed while it was doing this, so it may have been done. It was not done again.".into(),
                    next_step: "Look at the session to see, then decide.".into(),
                    conflicts: vec![],
                });
            }
        }
        let result = act();
        let reply = Reply {
            command_id: id.clone(),
            result: match &result {
                Ok(answer) => CommandResult::Done {
                    answer: answer.clone(),
                },
                Err(error) => CommandResult::Failed {
                    error: error.clone(),
                },
            },
        };
        // Without it, asking again says that it may have been done.
        let _ = app.answered(&reply);
        result
    }

    /// Runs a command once. A second request with the same `command_id` waits
    /// for the first and gets its reply. May take a while, so never call it on
    /// the thread that draws the window.
    pub fn handle(&self, request: Request) -> Reply {
        let Request {
            command_id,
            command,
        } = request;
        let reply = {
            let mut replies = hold(&self.replies);
            if let Some(reply) = replies.by_id.get(&command_id) {
                reply.clone()
            } else {
                if replies.order.len() == REMEMBERED
                    && let Some(oldest) = replies.order.pop_front()
                {
                    replies.by_id.remove(&oldest);
                }
                replies.order.push_back(command_id.clone());
                replies.by_id.entry(command_id.clone()).or_default().clone()
            }
        };
        reply
            .get_or_init(|| {
                let result = match self.run(&command_id, command) {
                    Ok(answer) => CommandResult::Done { answer },
                    Err(error) => CommandResult::Failed { error },
                };
                Reply { command_id, result }
            })
            .clone()
    }

    /// The link of one offer in a project's list, read from the file again and
    /// checked, for the shell to open. The page names the offer and never the
    /// address, so it cannot have one of its own choice opened. It also says
    /// which link it shows, and another in the file by now is not opened.
    pub fn offer_link(
        &self,
        project_id: &ProjectId,
        offer: &str,
        shown: &str,
    ) -> Result<String, CommandError> {
        let mut found = None;
        self.with(project_id, |store| {
            found = store.offer_link(offer)?;
            Ok(Answer::Done)
        })?;
        let link = found.ok_or_else(|| CommandError {
            code: ErrorCode::NotFound,
            message: "That offer is not in the list any more.".into(),
            next_step: "Read the list again.".into(),
            conflicts: vec![],
        })?;
        if link != shown {
            return Err(CommandError {
                code: ErrorCode::Conflict,
                message: "The link has changed, so it was not opened.".into(),
                next_step: "Look at the new one before you open it.".into(),
                conflicts: vec![],
            });
        }
        Ok(link)
    }

    /// The address of one source of a requirement, for the shell to open. It is
    /// given back only when the requirement holds it and it starts with `https://`,
    /// so the page cannot have any other address opened.
    pub fn source_link(
        &self,
        project_id: &ProjectId,
        requirement: &str,
        shown: &str,
    ) -> Result<String, CommandError> {
        let mut found = false;
        self.with(project_id, |store| {
            let mut all = store.project().requirements.iter();
            found = all
                .any(|r| r.id.as_str() == requirement && r.sources.iter().any(|s| s.url == shown));
            Ok(Answer::Done)
        })?;
        if !found || !shown.starts_with("https://") {
            return Err(CommandError {
                code: ErrorCode::NotFound,
                message: "That is not an https source of the requirement, so it was not opened."
                    .into(),
                next_step: "Look at the source again.".into(),
                conflicts: vec![],
            });
        }
        Ok(shown.to_owned())
    }

    /// A project's folder, and one of its results, for [`Core::open_in`].
    pub(crate) fn files_of(
        &self,
        project_id: &ProjectId,
        artifact: &str,
    ) -> Result<open_in::Found, CommandError> {
        let mut found = None;
        self.with(project_id, |store| {
            let result = store.project().artifacts.iter();
            let result = result.into_iter().find(|a| a.id.as_str() == artifact);
            found = result.map(|a| open_in::Found {
                root: store.root().to_owned(),
                sketch: a.kind == ArtifactKind::Sketch,
                exported: a
                    .latest
                    .tool
                    .as_ref()
                    .is_some_and(|t| t.name == "openform export"),
                files: a
                    .latest
                    .files
                    .iter()
                    .map(|f| (f.path.as_str().to_owned(), f.sha256.to_string()))
                    .collect(),
                access: store.access().clone(),
            });
            Ok(Answer::Done)
        })?;
        found.ok_or_else(|| CommandError {
            code: ErrorCode::NotFound,
            message: "That result is not in the project.".into(),
            next_step: "Make it again.".into(),
            conflicts: vec![],
        })
    }

    fn buying(&self, project_id: &ProjectId) -> Result<Buying, CommandError> {
        let project_id = project_id.clone();
        let found = self.run(&CommandId::new(), Command::ReadBuying { project_id })?;
        let Answer::Buying(buying) = found else {
            unreachable!("read_buying answers with the list");
        };
        Ok(*buying)
    }

    fn offers_request(&self, project_id: &ProjectId) -> Result<String, CommandError> {
        let buying = self.buying(project_id)?;
        let Some(list) = &buying.list else {
            return Err(refused(
                "There is no buying list yet.",
                "Say what you pay in, in the Buy tab.",
            ));
        };
        offers::request(list, &buying.tally).ok_or_else(|| {
            refused(
                "Every line that is bought has a current price.",
                "There is nothing to look for.",
            )
        })
    }

    /// The answer comes from openform's own history, never from the page.
    fn take_offers(
        &self,
        project_id: &ProjectId,
        session_id: &SessionId,
        turn_id: &TurnId,
    ) -> Result<Answer, CommandError> {
        let history = self.history_for_work(project_id)?;
        let said = offers::said(&history, session_id, turn_id)?;
        let buying = self.buying(project_id)?;
        let Some(list) = buying.list.clone() else {
            return Err(refused(
                "There is no buying list any more.",
                "Start the list again.",
            ));
        };
        let taken = offers::take(list, &buying.tally, &said.reply, &said.agent, today())
            .ok_or_else(|| {
                refused(
                    "The agent's answer held no list of offers that could be read.",
                    "Ask it again.",
                )
            })?;
        let buying = if taken.added == 0 {
            buying
        } else {
            let (list, based_on) = (taken.list, buying.revision);
            let project_id = project_id.clone();
            let save = Command::SaveBuying {
                project_id,
                list: Box::new(list),
                based_on,
            };
            let Answer::Buying(saved) = self.run(&CommandId::new(), save)? else {
                unreachable!("save_buying answers with the list");
            };
            *saved
        };
        Ok(Answer::Offers(Box::new(OffersTaken {
            buying,
            added: taken.added,
            left_out: taken.left_out,
        })))
    }

    fn run(&self, id: &CommandId, command: Command) -> Result<Answer, CommandError> {
        let opens = matches!(
            command,
            Command::CreateProject { .. }
                | Command::CreateExample { .. }
                | Command::OpenProject { .. }
                | Command::MakeIndependent { .. }
                | Command::CloseProject { .. }
        );
        let result = self.act(id, command);
        if opens || self.taken_over.load(Ordering::Acquire) {
            self.tell_the_crews();
        }
        result
    }

    fn act(&self, id: &CommandId, command: Command) -> Result<Answer, CommandError> {
        match command {
            Command::About => Ok(Answer::About(About {
                version: env!("CARGO_PKG_VERSION").into(),
                project_schema: PROJECT_SCHEMA_VERSION,
                event_schema: EVENT_SCHEMA_VERSION,
            })),
            Command::CreateProject { folder, name } => self.opened(full_path(&folder)?, |f| {
                let (mut store, mut notices) =
                    ProjectStore::create(f, &name, jiff::Timestamp::now())?;
                store.start_apart(&self.apart);
                notices.extend(store.untold());
                Ok((store, notices))
            }),
            Command::CreateExample { parent, example } => {
                self.opened(full_path(&parent)?, |parent| {
                    let (mut store, mut notices) = ProjectStore::create_example(
                        parent,
                        example.as_deref(),
                        jiff::Timestamp::now(),
                    )?;
                    store.start_apart(&self.apart);
                    notices.extend(store.untold());
                    Ok((store, notices))
                })
            }
            Command::OpenProject { folder } => self.open(full_path(&folder)?),
            Command::DeleteProject { folder, name, id } => {
                self.delete(full_path(&folder)?, &name, id.as_ref())
            }
            Command::ChangeProject { project_id, edits } => {
                // Agents do not come this way, so this is the user.
                self.with(&project_id, |store| {
                    store.change(&edits, &ChangedBy::User).map(Answer::Changed)
                })
            }
            Command::ReadRecords {
                project_id,
                targets,
            } => self.with(&project_id, |store| {
                store.read(&targets).map(Answer::Records)
            }),
            Command::MakeIndependent { project_id } => {
                // While the project still has its old id, so that they can write down how
                // far their work got.
                if let Some(crews) = self.crews.get() {
                    crews.close(&project_id);
                }
                self.make_independent(&project_id)
            }
            Command::CloseProject { project_id } => {
                if let Some(crews) = self.crews.get() {
                    crews.close(&project_id);
                }
                self.commit_first(&project_id);
                // Under the lock, so that no preview begins while it closes.
                let mut all = hold(&self.open);
                let mut closed = all.remove(&project_id).ok_or_else(not_open)?;
                self.end_work(&project_id);
                closed.settle(&self.histories, !self.agents.at_work(&project_id));
                closed.last_commit(keep::PATIENCE);
                closed.recorder.close();
                Ok(Answer::Done)
            }
            Command::LookUpSources {
                project_id,
                sources,
            } => self.with(&project_id, |store| {
                store.look_up_sources(&sources).map(Answer::Sources)
            }),
            Command::SaveResult { project_id, result } => self.with(&project_id, |store| {
                store
                    .save_result(*result, &ChangedBy::User, jiff::Timestamp::now())
                    .map(Answer::Saved)
            }),
            Command::RestoreResult { project_id, result } => self.with(&project_id, |store| {
                store
                    .restore_result(&result, &ChangedBy::User, jiff::Timestamp::now())
                    .map(Answer::Saved)
            }),
            Command::ReadResult {
                project_id,
                result,
                path,
            } => self.with(&project_id, |store| {
                let bytes = store.read_result(&result, &path)?;
                Ok(Answer::File(content(bytes)))
            }),
            Command::ListFiles { project_id, folder } => self.with(&project_id, |store| {
                Ok(Answer::Folder(browse::list(store.root(), folder.as_ref())?))
            }),
            Command::ReadFile { project_id, path } => self.with(&project_id, |store| {
                Ok(Answer::ProjectFile(browse::read(store.root(), &path)?))
            }),
            Command::WriteFile {
                project_id,
                path,
                text,
                based_on,
            } => self.with(&project_id, |store| {
                store
                    .write_file(&path, &text, based_on.as_ref())
                    .map(Answer::ProjectFile)
            }),
            Command::Attach {
                project_id,
                name,
                data,
            } => {
                let bytes = BASE64_STANDARD.decode(data).map_err(|_| {
                    ProjectError::Invalid("the attached file did not arrive whole".into())
                })?;
                self.with(&project_id, |store| {
                    store.attach(&name, &bytes).map(Answer::Attached)
                })
            }
            Command::CompareResults {
                project_id,
                artifact_id,
                one,
                two,
            } => self.with(&project_id, |store| {
                store
                    .compare_results(&artifact_id, one, two)
                    .map(Answer::Comparison)
            }),
            Command::ReadVersions {
                project_id,
                artifact_id,
                before,
                most,
            } => self.with(&project_id, |store| {
                store
                    .read_versions(&artifact_id, before, most)
                    .map(Answer::Versions)
            }),
            Command::ReadLinks { project_id, result } => self.with(&project_id, |store| {
                store.links_of_result(&result).map(Answer::Links)
            }),
            Command::ListOutOfDate { project_id } => self.with(&project_id, |store| {
                store.out_of_date().map(Answer::OutOfDate)
            }),
            Command::WeighProject { project_id } => self.with(&project_id, |store| {
                store.weigh().map(|report| Answer::Weight(Box::new(report)))
            }),
            Command::Convert { number, unit, to } => units::to_stored(number, &unit, to)
                .map(Answer::Number)
                .map_err(|why| ProjectError::Invalid(why.to_string()).into()),
            Command::ReadGit { project_id } => {
                let now = self.asker(&project_id)?.read()?;
                Ok(Answer::Git(Box::new(now)))
            }
            Command::KeepInGit {
                project_id,
                on,
                name,
            } => {
                let now = self.asker(&project_id)?.keep(on, name.as_deref())?;
                Ok(Answer::Git(Box::new(now)))
            }
            Command::SaveState {
                project_id,
                message,
                branch,
            } => {
                // What an agent may not change is put back first.
                self.with(&project_id, |store| {
                    store.look()?;
                    Ok(Answer::Done)
                })?;
                let now = self
                    .asker(&project_id)?
                    .save_state(&message, branch.as_deref())?;
                Ok(Answer::Git(Box::new(now)))
            }
            Command::ListSetAside { project_id } => self.with(&project_id, |store| {
                store.look()?;
                store.list_set_aside().map(Answer::SetAside)
            }),
            Command::TakeSetAside {
                project_id,
                set_aside_id,
                based_on,
            } => self.with(&project_id, |store| {
                store
                    .take_set_aside(&set_aside_id, based_on, &ChangedBy::User)
                    .map(Answer::Changed)
            }),
            Command::DropSetAside {
                project_id,
                set_aside_id,
            } => self.with(&project_id, |store| {
                store.drop_set_aside(&set_aside_id, &ChangedBy::User)?;
                Ok(Answer::Done)
            }),
            Command::ReadBuying { project_id } => self.with(&project_id, |store| {
                store
                    .read_buying(today())
                    .map(|buying| Answer::Buying(Box::new(buying)))
            }),
            Command::SaveBuying {
                project_id,
                list,
                based_on,
            } => self.with(&project_id, |store| {
                store
                    .save_buying(&list, based_on.as_ref(), today())
                    .map(|buying| Answer::Buying(Box::new(buying)))
            }),
            Command::ReadBrand { project_id } => {
                self.with(&project_id, |store| store.read_brand().map(Answer::Brand))
            }
            Command::SaveBrand {
                project_id,
                file,
                based_on,
            } => self.with(&project_id, |store| {
                store
                    .save_brand(&file, based_on.as_ref())
                    .map(Answer::Brand)
            }),
            Command::ReadGuide { project_id } => self.with(&project_id, |store| {
                store.read_guide().map(|g| Answer::Guide(Box::new(g)))
            }),
            Command::ReadStepPhoto {
                project_id,
                step_id,
            } => self.with(&project_id, |store| {
                store.read_step_photo(&step_id).map(Answer::StepPhoto)
            }),
            Command::MarkStep {
                project_id,
                step_id,
                revision,
                done,
                note,
                photo,
            } => self.with(&project_id, |store| {
                store
                    .mark_step(&step_id, &revision, done, note.as_deref(), photo.as_deref())
                    .map(|g| Answer::Guide(Box::new(g)))
            }),
            Command::ReadShapes { project_id } => {
                self.with(&project_id, |store| store.read_shapes().map(Answer::Shapes))
            }
            Command::ReadEvents { stream, after } => self.read_events(&stream, after),
            Command::BuildFirmware { project_id } => self.build_firmware(&project_id),
            Command::ListBoardPorts => self.board_ports().map(Answer::BoardPorts),
            Command::WriteBoard {
                project_id,
                port,
                version,
            } => self.write_board(&project_id, &port, version),
            Command::ListenBoard {
                project_id,
                port,
                baud,
            } => self.listen_board(&project_id, &port, baud),
            Command::ReadBoard { after } => Ok(Answer::Said(hold(&self.board).said(after))),
            Command::SayBoard { project_id, text } => {
                self.is_open(&project_id)?;
                if !hold(&self.board).say(project_id.as_str(), text.into_bytes()) {
                    return Err(board_broke(
                        "openform is not listening to a board.".into(),
                        "Connect to the board again.",
                    ));
                }
                Ok(Answer::Done)
            }
            Command::LeaveBoard => {
                hold(&self.board).leave();
                Ok(Answer::Done)
            }
            Command::StartPreview { project_id } => {
                // Held until the preview is known, so that closing cannot miss it.
                let mut all = hold(&self.open);
                let place = self.place(&mut all, &project_id)?;
                let (path, home) = self.agents.computer();
                let computer = preview::On {
                    node: openform_adapters::find(
                        path,
                        home,
                        &[if cfg!(windows) { "node.exe" } else { "node" }],
                        &[],
                    ),
                    gate: self.gate().clone(),
                    launcher: self.launcher().clone(),
                };
                self.agents.books().open_project(&project_id, place.history);
                let state = self.previews.start(&project_id, &place.root, computer);
                drop(all);
                Ok(self.preview_of(project_id, state))
            }
            Command::StopPreview { project_id } => {
                self.is_open(&project_id)?;
                self.previews.stop(&project_id);
                let state = self.previews.read(&project_id);
                Ok(self.preview_of(project_id, state))
            }
            Command::PickInPreview { project_id, on } => {
                self.look_for_preview(&project_id)?;
                self.previews.pick(&project_id, on);
                let state = self.previews.read(&project_id);
                Ok(self.preview_of(project_id, state))
            }
            Command::SharePreview { project_id, on } => {
                self.look_for_preview(&project_id)?;
                self.previews.share(&project_id, on);
                let state = self.previews.read(&project_id);
                Ok(self.preview_of(project_id, state))
            }
            Command::PreviewSerial { project_id, tell } => {
                self.look_for_preview(&project_id)?;
                Ok(Answer::AppSerial(self.previews.serial(&project_id, &tell)))
            }
            Command::ReadPreview { project_id } => {
                self.look_for_preview(&project_id)?;
                let state = self.previews.read(&project_id);
                Ok(self.preview_of(project_id, state))
            }
            Command::StopBuild => {
                self.build_stops.fetch_add(1, Ordering::SeqCst);
                Ok(Answer::Done)
            }
            Command::ReadBuild => Ok(Answer::Building(hold(&self.build_step).clone())),
            Command::ReadEngines => Ok(Answer::Engines(self.engines.list())),
            Command::InstallEngine { engine_id } => {
                self.engines.install(self.gate(), &engine_id)?;
                Ok(Answer::Done)
            }
            Command::CancelEngine { engine_id } => {
                self.engines.cancel(&engine_id)?;
                Ok(Answer::Done)
            }
            Command::RemoveEngine { engine_id } => {
                self.not_needed(&engine_id)?;
                self.engines.remove(&engine_id)?;
                Ok(Answer::Done)
            }
            Command::RemoveLeftovers { engine_id } => {
                self.engines.remove_leftovers(&engine_id)?;
                Ok(Answer::Done)
            }
            Command::RemoveEverything => {
                for engine in engines::catalog() {
                    self.not_needed(&engine.id)?;
                }
                // A keychain that is locked keeps nothing else from going.
                let keys = self.agents.forget_keys();
                let engines = self.engines.remove_all();
                let key = match keys {
                    Ok(note) => return engines.map(|()| Answer::Removed(note)),
                    Err(key) => key,
                };
                let rest = match engines {
                    Ok(()) => "The engines and caches are removed.".to_owned(),
                    Err(why) => why.message,
                };
                Err(CommandError {
                    message: format!("{rest} {}", key.message),
                    ..key
                })
            }
            Command::StartSession {
                project_id,
                provider,
                model,
                run_id,
                agent_id,
                continues,
            } => {
                self.once(id, || {
                    // An agent can write as soon as its program runs.
                    self.commit_first(&project_id);
                    // Held until the agent is known, so that closing cannot miss it.
                    let mut all = hold(&self.open);
                    let place = self.place_to_work(&mut all, &project_id)?;
                    let session = self
                        .agents
                        .start(place, &provider, model, run_id, agent_id, continues)
                        .inspect_err(|_| self.nothing_began(&mut all, &project_id))?;
                    self.work_begins(&mut all, &project_id, &session);
                    Ok(Answer::Session(session))
                })
            }
            Command::ResumeSession {
                project_id,
                session_id,
            } => {
                self.commit_first(&project_id);
                let mut all = hold(&self.open);
                let place = self.place_to_work(&mut all, &project_id)?;
                let opening = self
                    .agents
                    .resume(place, &session_id)
                    .inspect_err(|_| self.nothing_began(&mut all, &project_id))?;
                self.work_begins(&mut all, &project_id, &session_id);
                Ok(if opening {
                    Answer::Session(session_id)
                } else {
                    Answer::Done
                })
            }
            Command::FindOffers {
                project_id,
                session_id,
            } => {
                self.history_for_work(&project_id)?;
                self.once(id, || {
                    let text = self.offers_request(&project_id)?;
                    let turn = self
                        .agents
                        .prompt(&project_id, &session_id, &text, Asker::User)?;
                    Ok(Answer::Turn(turn))
                })
            }
            Command::TakeOffers {
                project_id,
                session_id,
                turn_id,
            } => self.take_offers(&project_id, &session_id, &turn_id),
            Command::Explain {
                project_id,
                session_id,
                code,
            } => self
                .agents
                .explain(&project_id, &session_id, &code)
                .map(Answer::Explained),
            Command::Prompt {
                project_id,
                session_id,
                text,
            } => {
                self.history_for_work(&project_id)?;
                let keeper = self.asker(&project_id)?;
                self.once(id, || {
                    // What the user did until now and what the agent does are two commits.
                    // The second is made when the turn ends.
                    keeper.now(keep::PATIENCE);
                    let turn = self
                        .agents
                        .prompt(&project_id, &session_id, &text, Asker::User)?;
                    Ok(Answer::Turn(turn))
                })
            }
            Command::AddToTurn {
                project_id,
                session_id,
                text,
            } => {
                self.history_for_work(&project_id)?;
                self.once(id, || {
                    self.agents.add_to_turn(&project_id, &session_id, &text)?;
                    Ok(Answer::Done)
                })
            }
            Command::Answer {
                approval_id,
                decision,
            } => {
                let answer = || {
                    self.agents.answer(&approval_id, decision)?;
                    Ok(Answer::Done)
                };
                // A no does no harm when it comes twice, and must always work.
                if decision == Decision::Refuse {
                    return answer();
                }
                if let Some(project) = self.agents.asked_in(&approval_id)? {
                    self.history_for_work(&project)?;
                }
                self.once(id, answer)
            }
            Command::Stop {
                project_id,
                session_id,
            } => {
                self.agents.stop(&project_id, &session_id)?;
                Ok(Answer::Done)
            }
            Command::ReadSkills { project_id } => self.skills_now(project_id.as_ref()),
            Command::LookAtSkill { folder } => {
                Ok(Answer::Skill(Box::new(self.skills.look(&folder)?)))
            }
            Command::ReadSkill { name } => Ok(Answer::Skill(Box::new(self.skills.read(&name)?))),
            Command::KeepSkill {
                folder,
                sha256,
                project_id,
            } => {
                self.root_of(project_id.as_ref())?;
                // Agents do not come this way, so this is the user.
                self.skills.keep(&folder, &sha256, project_id.as_ref())?;
                self.skills_now(project_id.as_ref())
            }
            Command::ChooseSkill {
                project_id,
                name,
                on,
            } => {
                self.is_open(&project_id)?;
                self.skills.choose(&project_id, &name, on)?;
                self.skills_now(Some(&project_id))
            }
            Command::RemoveSkill { name, project_id } => {
                self.skills.remove(&name)?;
                self.skills_now(project_id.as_ref())
            }
            Command::ReadConnections => self.agents.connections().map(Answer::Connections),
            Command::CheckConnection { provider, ask_ai } => {
                self.agents.check(&provider, ask_ai)?;
                Ok(Answer::Done)
            }
            Command::SignIn { provider } => {
                self.agents.sign_in(&provider)?;
                Ok(Answer::Done)
            }
            Command::SignOut { provider } => {
                self.agents.sign_out(&provider)?;
                Ok(Answer::Done)
            }
            Command::KeepKey { provider, key } => {
                self.agents.keep_key(&provider, key)?;
                Ok(Answer::Done)
            }
            Command::ForgetKey { provider } => {
                self.agents.forget_key(&provider)?;
                Ok(Answer::Done)
            }
            Command::SwitchModel {
                provider,
                model,
                on,
            } => {
                // Agents do not come this way, so this is the user.
                self.agents.switch_model(&provider, &model, on)?;
                Ok(Answer::Done)
            }
            Command::ChooseConnection { provider, choice } => {
                // Agents do not come this way, so this is the user.
                self.agents.choose(&provider, choice)?;
                Ok(Answer::Done)
            }
            Command::ReadAsking => Ok(Answer::Asking(self.agents.every_change())),
            Command::SetAsking { every_change } => {
                // Agents do not come this way, so this is the user.
                self.agents.set_every_change(every_change)?;
                Ok(Answer::Done)
            }
            Command::StartRun { project_id, run } => {
                let crews = self.crews()?;
                self.once(id, || crews.start(&project_id, *run).map(run_now))
            }
            Command::PauseRun { project_id, run_id } => {
                self.crews()?.pause(&project_id, &run_id).map(run_now)
            }
            Command::ResumeRun { project_id, run_id } => {
                self.crews()?.resume(&project_id, &run_id).map(run_now)
            }
            Command::StopRun { project_id, run_id } => {
                self.crews()?.stop(&project_id, &run_id).map(run_now)
            }
            Command::ReadRun { project_id } => {
                let now = self.crews()?.read(&project_id)?;
                Ok(Answer::Run(now.map(Box::new)))
            }
            Command::ReadWork {
                project_id,
                attempt_id,
            } => {
                let work = self.crews()?.work(&project_id, &attempt_id)?;
                Ok(Answer::Work(Box::new(work)))
            }
            Command::DecideWork {
                project_id,
                attempt_id,
                decision,
            } => {
                self.crews()?
                    .decide_work(&project_id, &attempt_id, decision)?;
                Ok(Answer::Done)
            }
            Command::DecideTask {
                project_id,
                task_id,
                choice,
            } => {
                self.crews()?.decide_task(&project_id, &task_id, choice)?;
                Ok(Answer::Done)
            }
            Command::ReadAgentList { refresh } => self.agents.list(refresh).map(Answer::AgentList),
            // Agents do not come this way for these three either, so this is the user.
            Command::DescribeAgent { agent } => {
                let described = self.agents.describe(&agent)?;
                Ok(Answer::Agent(Box::new(described)))
            }
            Command::AddAgent {
                agent,
                fingerprint,
                keys,
            } => {
                self.agents.add(&agent, &fingerprint, &keys)?;
                Ok(Answer::Done)
            }
            Command::RemoveAgent { provider } => {
                self.agents.remove(&provider)?;
                Ok(Answer::Done)
            }
        }
    }

    /// To open one more, which only works until openform closes.
    fn all(&self) -> Result<MutexGuard<'_, HashMap<ProjectId, OpenProject>>, CommandError> {
        let all = hold(&self.open);
        if self.closed.load(Ordering::Acquire) {
            return Err(CommandError {
                code: ErrorCode::NotAllowed,
                message: "openform is closing, so it opens no project any more.".into(),
                next_step: "Start openform again.".into(),
                conflicts: vec![],
            });
        }
        Ok(all)
    }

    fn open(&self, folder: &Path) -> Result<Answer, CommandError> {
        let mut all = self.all()?;
        let real = std::fs::canonicalize(folder).ok();
        let here = all.iter().find_map(|(id, OpenProject { store, .. })| {
            let same = store.root() == folder
                || (real.is_some() && std::fs::canonicalize(store.root()).ok() == real);
            same.then(|| id.clone())
        });
        // Opening it again here reads it afresh. Our own lock would be in the way.
        let mut old = here.and_then(|id| all.remove(&id));
        if let Some(old) = &mut old {
            // What is known here must not depend on the copy, which an agent that is at
            // work may have damaged.
            let id = old.store.project().manifest.id.clone();
            if old.store.watch_anew().is_err() {
                self.end_work(&id);
                old.settle(&self.histories, true);
            }
            old.store.let_go();
        }
        let opened = ProjectStore::open_with(folder, Some(&self.apart))
            .map_err(CommandError::from)
            .and_then(|(store, notices)| self.keep(&mut all, store, notices, &mut old));
        // A mistake in one file must not close what the user has open.
        if let Some(mut old) = old {
            old.store.hold_again();
            all.insert(old.store.project().manifest.id.clone(), old);
        }
        opened
    }

    /// Where the project is. Nothing without one, and an error when it is not open.
    fn root_of(&self, project: Option<&ProjectId>) -> Result<Option<PathBuf>, CommandError> {
        let all = hold(&self.open);
        let root = |id| {
            all.get(id)
                .map(|p| p.store.root().to_owned())
                .ok_or_else(not_open)
        };
        project.map(root).transpose()
    }

    fn skills_now(&self, project: Option<&ProjectId>) -> Result<Answer, CommandError> {
        let root = self.root_of(project)?;
        let project = project.zip(root.as_deref());
        Ok(Answer::Skills(self.skills.all(project)?))
    }

    fn delete(
        &self,
        folder: &Path,
        name: &str,
        id: Option<&ProjectId>,
    ) -> Result<Answer, CommandError> {
        // Without a slash or "." at the end, which would make a link look like its target.
        let folder: PathBuf = folder.components().collect();
        let folder = folder.as_path();
        let refuse = |message: &str, next_step: &str| CommandError {
            code: ErrorCode::NotAllowed,
            message: message.into(),
            next_step: next_step.into(),
            conflicts: vec![],
        };
        let broke = |error: std::io::Error| CommandError {
            code: ErrorCode::Internal,
            message: format!("Nothing was deleted: {error}"),
            next_step: "Delete it in your file manager.".into(),
            conflicts: vec![],
        };
        // Held to the end, so that nothing opens it meanwhile.
        let all = self.all()?;
        match std::fs::symlink_metadata(folder) {
            // Gone, unless the whole drive or share it was on is away.
            Err(error)
                if error.kind() == std::io::ErrorKind::NotFound
                    && folder.parent().is_some_and(Path::is_dir) =>
            {
                return Ok(Answer::Done);
            }
            Err(error) => return Err(broke(error)),
            Ok(found) if !found.is_dir() => {
                return Err(refuse(
                    "This is a link, not the project's own folder.",
                    "Delete it in your file manager.",
                ));
            }
            Ok(_) => {}
        }
        let real = std::fs::canonicalize(folder).map_err(broke)?;
        if store::is_wide(&real) {
            return Err(refuse(
                "openform does not delete a drive or your home folder.",
                "Delete the project's own files in your file manager.",
            ));
        }
        let data = std::fs::canonicalize(&self.data).unwrap_or_else(|_| self.data.clone());
        if data.starts_with(&real) || real.starts_with(&data) {
            return Err(refuse(
                "openform keeps its own data in this folder.",
                "Delete the project's own files in your file manager.",
            ));
        }
        if all.values().any(|one| {
            std::fs::canonicalize(one.store.root()).is_ok_and(|root| root.starts_with(&real))
        }) {
            return Err(refuse(
                "This project is open.",
                "Close its tab, then delete it.",
            ));
        }
        // It opens as a project that this window may write, or nothing is touched.
        let (store, _) = ProjectStore::open(folder)?;
        if !matches!(store.access(), Access::ReadWrite) {
            return Err(refuse(
                "This project can only be read here, so it is not deleted.",
                "Close what else has it open, then try again.",
            ));
        }
        // The list can be old, and another project can be there now.
        let there = &store.project().manifest;
        if there.name != name || id.is_some_and(|id| *id != there.id) {
            return Err(refuse(
                "Another project is in this folder now.",
                "Open it to see what it is.",
            ));
        }
        if there.theirs {
            return Err(refuse(
                "This folder held your own files before openform, so openform does not delete it.",
                "Delete it in your file manager if you mean to.",
            ));
        }
        // Its lock is held until the folder has moved, so that no other openform takes it
        // meanwhile. Windows moves no folder with an open file in it, so there it lets go
        // first, and the move fails if another one has taken it.
        let held = cfg!(not(windows)).then_some(store);
        // Moved aside first: what has a file in use fails here with everything still in place.
        let aside = real.with_file_name(format!(
            ".{}.deleting-{}",
            real.file_name().unwrap_or_default().to_string_lossy(),
            std::process::id()
        ));
        std::fs::rename(&real, &aside).map_err(|error| CommandError {
            code: ErrorCode::Internal,
            message: format!("Nothing was deleted: {error}"),
            next_step: "Close what uses the folder, then try again.".into(),
            conflicts: vec![],
        })?;
        drop(held);
        std::fs::remove_dir_all(&aside).map_err(|error| CommandError {
            code: ErrorCode::Internal,
            message: format!("The folder was not deleted completely: {error}"),
            next_step: format!("Delete {} in your file manager.", aside.display()),
            conflicts: vec![],
        })?;
        Ok(Answer::Done)
    }

    fn read_events(&self, stream: &StreamId, after: u64) -> Result<Answer, CommandError> {
        let history = match stream {
            StreamId::App => self.histories.app()?,
            StreamId::Project { project_id } => hold(&self.open)
                .get_mut(project_id)
                .ok_or_else(not_open)?
                .recorder
                .stream(&self.histories)?,
        };
        // Other commands need not wait while it reads.
        Ok(Answer::Events(history.read(after)?))
    }

    fn opened(
        &self,
        folder: &Path,
        open: impl FnOnce(&Path) -> Result<(ProjectStore, Vec<Notice>), ProjectError>,
    ) -> Result<Answer, CommandError> {
        let mut all = self.all()?;
        let (store, notices) = open(folder)?;
        self.keep(&mut all, store, notices, &mut None)
    }

    /// Takes `old`, the same folder as it was open before, unless this fails.
    fn keep(
        &self,
        all: &mut HashMap<ProjectId, OpenProject>,
        mut store: ProjectStore,
        mut notices: Vec<Notice>,
        old: &mut Option<OpenProject>,
    ) -> Result<Answer, CommandError> {
        let id = store.project().manifest.id.clone();
        if all.contains_key(&id) {
            return Err(ProjectError::Invalid(
                "a copy of this project is open here. Close that one first, then open this one"
                    .into(),
            )
            .into());
        }
        if self.agents.is_live(&id) && *store.access() == Access::ReadWrite && !store.is_watched() {
            let watched = match old {
                Some(old) => store.judge_from(&old.store),
                None => store.watch(),
            };
            if watched.is_err() {
                // Never without the rules.
                self.end_work(&id);
            }
            notices.extend(store.untold());
        }
        match self.registry.seen(&id, store.root()) {
            Ok(notice) => notices.extend(notice),
            Err(error) => notices.push(Notice::CopyCheckFailed {
                why: error.to_string(),
            }),
        }
        let mode = match store.access() {
            Access::ReadWrite => Mode::Write,
            Access::ReadOnly { .. } => Mode::Read,
        };
        let old = old.take().map(|mut old| {
            notices.extend(old.store.untold());
            let was = old.store.project().manifest.id.clone();
            (was, old.recorder)
        });
        let during = store.during();
        if store.is_watched() && !self.agents.at_work(&id) {
            // What changes from here on is the user's. If this fails, the next use of
            // the project tries again.
            let _ = store.last_look();
        }
        let now = store.revisions();
        let meanwhile = Meanwhile {
            during,
            set_aside: store.set_aside_now(),
        };
        // What a crash kept a crew from telling, it tells when it opens.
        let writes = mode == Mode::Write;
        let crews = self.crews.get().filter(|_| writes);
        let to_come = crews.map(|crews| crews.untold(&id));
        let recorder = match old {
            // Whatever works in this project goes on with the same history.
            Some((_, mut recorder)) if recorder.suits(&id, mode) => {
                if let Some(to_come) = to_come {
                    recorder.crew_tells(to_come);
                }
                recorder.changed(&self.histories, now, vec![], meanwhile);
                recorder
            }
            old => {
                if let Some((was, old)) = old {
                    // They write to the history that is closed here. It can have had
                    // another id, when its file was changed or put back.
                    self.end_work(&was);
                    old.close();
                }
                Recorder::new(
                    &self.histories,
                    id.clone(),
                    mode,
                    now,
                    meanwhile,
                    to_come.unwrap_or_default(),
                )
            }
        };
        Ok(insert(
            &self.histories,
            &self.registry,
            all,
            id,
            store,
            recorder,
            notices,
        ))
    }

    /// Builds the sketch and saves the firmware. The project is not held while
    /// the compiler runs.
    fn build_firmware(&self, id: &ProjectId) -> Result<Answer, CommandError> {
        let mut sources = Vec::new();
        let mut board = firmware::Board::Uno;
        let answer = self.with(id, |store| {
            let (found, mut named) = board_of(store.project());
            board = found;
            let root = store.root().to_owned();
            for name in folder::names(&root, firmware::FOLDER)? {
                let path = format!("{}/{name}", firmware::FOLDER);
                if !firmware::is_source(&name) || !root.join(&path).is_file() {
                    continue;
                }
                let at = path
                    .parse()
                    .map_err(|_| ProjectError::Invalid(format!("{path} is not a usable name")))?;
                named.push(SourceRef::File { path: at });
            }
            // Before they are read, so that a change meanwhile shows as out of date.
            let looked = store.look_up_sources(&named)?;
            for source in &named {
                let SourceRef::File { path } = source else {
                    continue;
                };
                let bytes = folder::read_file(&root, path.as_str())?.unwrap_or_default();
                let text = String::from_utf8(bytes)
                    .map_err(|_| ProjectError::Invalid(format!("{path} is not text")))?;
                sources.push((path.as_str().to_owned(), text));
            }
            Ok(Answer::Sources(looked))
        })?;
        let Answer::Sources(looked) = answer else {
            return Err(build_broke("the sketch could not be read"));
        };
        let Some((engine, version)) = self.engines.compiler(board.engine()) else {
            self.engines.want(board.engine());
            return Err(CommandError {
                code: ErrorCode::NotFound,
                message: format!(
                    "openform builds with its {}, which is not on this computer yet.",
                    board.compiler()
                ),
                next_step: "Download it, then build again.".into(),
                conflicts: vec![],
            });
        };
        let place = self.place(&mut hold(&self.open), id)?;
        let context = Context {
            project_id: Some(id.clone()),
            ..Default::default()
        };
        let (flash_most, ram_most) = board.room();
        let allow = |engine: &Path, first: &openform_processes::Program| {
            self.agents.engine_by_hand(&place, &context, engine, first)
        };
        // A press on Stop from here on is meant for this build, also while it waits.
        let stops = self.build_stops.load(Ordering::SeqCst);
        let stopped = move || self.build_stops.load(Ordering::SeqCst) != stops;
        let held = hold(&self.building);
        // One folder for each openform that runs, emptied before and after.
        let work = held.join(std::process::id().to_string());
        let _ = std::fs::remove_dir_all(&work);
        std::fs::create_dir_all(&work).map_err(build_broke)?;
        let build = firmware::Build {
            board,
            allow: &allow,
            launcher: self.agents.launcher(),
            // The compiler cannot read its own path when it has other letters.
            engine: openform_processes::plain_path(&engine),
            work: openform_processes::plain_path(&work),
            tell: &|step| *hold(&self.build_step) = Some(step),
            stopped: &stopped,
            begun: std::time::Instant::now(),
        };
        let built = build.run(&sources);
        // Still under the lock, so that the next build's steps are not wiped.
        *hold(&self.build_step) = None;
        let _ = std::fs::remove_dir_all(&work);
        drop(held);
        let built = match built {
            Ok(built) => built,
            Err(firmware::Failed::Sketch(mistakes)) => {
                return Ok(Answer::Built(Box::new(FirmwareBuild {
                    mistakes,
                    saved: None,
                    flash_bytes: 0,
                    ram_bytes: 0,
                    flash_most,
                    ram_most,
                })));
            }
            Err(firmware::Failed::Other(error)) => return Err(error),
        };
        let (name, path, content) = match board {
            firmware::Board::Uno | firmware::Board::Nano | firmware::Board::Mega => (
                match board {
                    firmware::Board::Nano => "openform Nano build",
                    firmware::Board::Mega => "openform Mega build",
                    _ => "openform Uno build",
                },
                "firmware.hex",
                Content::Text(String::from_utf8(built.firmware).map_err(build_broke)?),
            ),
            firmware::Board::Pico => (
                "openform Pico build",
                "firmware.bin",
                Content::Base64(BASE64_STANDARD.encode(built.firmware)),
            ),
            firmware::Board::Esp32S3 | firmware::Board::Esp32C3 => (
                if board == firmware::Board::Esp32C3 {
                    "openform ESP32-C3 build"
                } else {
                    "openform ESP32-S3 build"
                },
                "firmware.bin",
                Content::Base64(BASE64_STANDARD.encode(built.firmware)),
            ),
        };
        let result = NewResult {
            id: "firmware".parse().map_err(build_broke)?,
            name: "Firmware".into(),
            kind: ArtifactKind::Firmware,
            about: None,
            tool: Some(Tool {
                name: name.into(),
                version,
            }),
            sources: looked,
            files: vec![NewFile {
                path: path.parse().map_err(build_broke)?,
                content,
            }],
        };
        let answer = self.with(id, |store| {
            store
                .save_result(result, &ChangedBy::User, jiff::Timestamp::now())
                .map(Answer::Saved)
        })?;
        let Answer::Saved(saved) = answer else {
            return Err(build_broke("the firmware could not be saved"));
        };
        Ok(Answer::Built(Box::new(FirmwareBuild {
            mistakes: Vec::new(),
            saved: Some(saved),
            flash_bytes: built.flash,
            ram_bytes: built.ram,
            flash_most,
            ram_most,
        })))
    }

    fn board_ports(&self) -> Result<Vec<BoardPort>, CommandError> {
        self.ports.list().map_err(|error| {
            board_broke(
                format!("openform could not look for USB ports: {error}"),
                "Try again.",
            )
        })
    }

    /// The port that the user's button named, if it is still there, and the gate's
    /// record of the press. Only a port from the list can be opened, so that no
    /// other file of the computer can be.
    fn open_board(
        &self,
        project_id: &ProjectId,
        title: &str,
        port: &str,
        baud: u32,
    ) -> Result<Box<dyn board::Line>, CommandError> {
        if !self.board_ports()?.iter().any(|found| found.name == port) {
            return Err(board_broke(
                format!("There is no board at {port} now."),
                "Plug it in, then look for boards again.",
            ));
        }
        self.record_board(project_id, title, port)?;
        self.ports.open(port, baud).map_err(|error| {
            let next = match error.kind() {
                std::io::ErrorKind::PermissionDenied if cfg!(target_os = "linux") => {
                    "Add yourself to the \"dialout\" group, sign in to the computer again, \
                     then try again."
                }
                _ => {
                    "Close other programs that use the board, such as the Arduino IDE, \
                      then try again."
                }
            };
            board_broke(format!("openform could not open {port}: {error}"), next)
        })
    }

    /// The gate's record of the press, without which a device is left alone.
    fn record_board(
        &self,
        project_id: &ProjectId,
        title: &str,
        port: &str,
    ) -> Result<(), CommandError> {
        let place = self.place(&mut hold(&self.open), project_id)?;
        let context = Context {
            project_id: Some(project_id.clone()),
            ..Default::default()
        };
        let refused = |why: &dyn std::fmt::Display| {
            board_broke(format!("openform did not use {port}: {why}"), "Try again.")
        };
        let permit = self
            .agents
            .device_by_hand(&place, &context, title, port)
            .map_err(|why| refused(&why))?;
        permit.device(port).map_err(|why| refused(&why))?;
        Ok(())
    }

    /// Puts one version of the firmware on the Uno, Nano, Mega or Pico at `port`. The project is not
    /// held meanwhile.
    fn write_board(
        &self,
        project_id: &ProjectId,
        port: &str,
        version: u32,
    ) -> Result<Answer, CommandError> {
        // Whatever comes of it, the screen has stopped listening.
        let _one = hold(&self.board_use);
        hold(&self.board).leave();
        let mut board = firmware::Board::Uno;
        let result = ArtifactRef {
            artifact_id: "firmware".parse().map_err(build_broke)?,
            version,
        };
        let hex = "firmware.hex".parse().map_err(build_broke)?;
        let bin = "firmware.bin".parse().map_err(build_broke)?;
        let answer = self.with(project_id, |store| {
            board = board_of(store.project()).0;
            let path = match board {
                firmware::Board::Esp32S3 | firmware::Board::Esp32C3 => return Ok(Answer::Done),
                firmware::Board::Pico => &bin,
                _ => &hex,
            };
            let bytes = store.read_result(&result, path)?;
            Ok(Answer::File(content(bytes)))
        })?;
        if matches!(board, firmware::Board::Esp32S3 | firmware::Board::Esp32C3) {
            return Err(board_broke(
                "openform can put a program only on an Arduino Uno, Nano or Mega, or a Raspberry Pi Pico so far."
                    .into(),
                "Use the Arduino IDE for this board.",
            ));
        }
        let text = match answer {
            Answer::File(Content::Base64(program)) if board == firmware::Board::Pico => {
                let program = BASE64_STANDARD.decode(program).map_err(build_broke)?;
                return self.write_pico(project_id, port, version, &program);
            }
            Answer::File(Content::Text(text)) => text,
            _ => String::new(),
        };
        let image = board::image(&text, board.room().0 as usize)
            .map_err(|why| board_broke(why, "Build the firmware again."))?;
        let send = |speed: u32| -> Result<Result<(), board::Fault>, CommandError> {
            let mut line =
                self.open_board(project_id, "Put the firmware on the board", port, speed)?;
            Ok(match board {
                firmware::Board::Mega => board::write_mega(line.as_mut(), &image),
                _ => board::write(line.as_mut(), &image),
            })
        };
        let mut sent = send(board::BOOTLOADER)?;
        // Many Nano copies still have the older bootloader, which is slower.
        // Nothing is written to a board that did not answer, so trying is safe.
        if board == firmware::Board::Nano && matches!(sent, Err(board::Fault::Silent)) {
            sent = send(board::OLD_NANO_BOOTLOADER)?;
        }
        sent.map_err(|fault| {
            let next = match fault {
                board::Fault::Silent => {
                    "Check the board and that this is its port. A copy with a CH340 USB chip may need that chip's driver. Then try again."
                }
                board::Fault::OtherChip => "Choose the port of the board that the design holds.",
                board::Fault::Broke | board::Fault::Differs => {
                    "Its program may be incomplete now. Leave the cable in and try again."
                }
            };
            board_broke(fault.to_string(), next)
        })?;
        Ok(Answer::Written(BoardWritten {
            port: port.to_owned(),
            version,
            bytes: u32::try_from(image.len()).unwrap_or(u32::MAX),
            listen: Some(port.to_owned()),
        }))
    }

    /// Copies the program to a Pico's drive, restarting it into that drive first
    /// when `port` is its serial port.
    pub(crate) fn write_pico(
        &self,
        project_id: &ProjectId,
        port: &str,
        version: u32,
        program: &[u8],
    ) -> Result<Answer, CommandError> {
        const TITLE: &str = "Put the firmware on the board";
        const HOLD: &str = "Unplug the Pico, hold its BOOTSEL button while you plug it in, \
                            then look for boards again.";
        if program.is_empty() || program.len() > firmware::Board::Pico.room().0 as usize {
            return Err(board_broke(
                "The built program does not fit on the board.".into(),
                "Build the firmware again.",
            ));
        }
        let list = || self.ports.list().unwrap_or_default();
        let before = self.board_ports()?;
        let there = before.iter().find(|found| found.name == port);
        let drive = match there {
            Some(found) if found.drive => port.to_owned(),
            Some(found) if !found.pico => {
                return Err(board_broke(format!("{port} is not a Pico."), HOLD));
            }
            _ => {
                let mut line = self.open_board(project_id, TITLE, port, board::pico::RESTART)?;
                // The port can go while it is let go, which is what is asked for.
                let _ = board::pico::restart(line.as_mut());
                drop(line);
                let new = |now: &[BoardPort]| {
                    now.iter()
                        .find(|p| p.drive && !before.iter().any(|b| b.name == p.name))
                        .map(|p| p.name.clone())
                };
                board::pico::wait(PICO_RESTART, list, new).ok_or_else(|| {
                    board_broke("The Pico did not show itself as a drive.".into(), HOLD)
                })?
            }
        };
        self.record_board(project_id, TITLE, &drive)?;
        let others = list();
        self.ports
            .copy(&drive, &board::pico::uf2(program))
            .map_err(|error| {
                board_broke(
                    format!("openform could not copy the program to {drive}: {error}"),
                    HOLD,
                )
            })?;
        let gone = |now: &[BoardPort]| (!now.iter().any(|p| p.name == drive)).then_some(());
        board::pico::wait(PICO_RESTART, list, gone).ok_or_else(|| {
            board_broke(
                "The Pico did not restart, so it did not take the program.".into(),
                HOLD,
            )
        })?;
        let back = |now: &[BoardPort]| {
            now.iter()
                .find(|p| p.pico && !p.drive && !others.iter().any(|o| o.name == p.name))
                .map(|p| p.name.clone())
        };
        Ok(Answer::Written(BoardWritten {
            port: port.to_owned(),
            version,
            bytes: u32::try_from(program.len()).unwrap_or(u32::MAX),
            listen: board::pico::wait(PICO_RESTART, list, back),
        }))
    }

    fn listen_board(
        &self,
        project_id: &ProjectId,
        port: &str,
        baud: u32,
    ) -> Result<Answer, CommandError> {
        if !board::SPEEDS.contains(&baud) {
            return Err(board_broke(
                format!("{baud} is not a speed that openform listens at."),
                "Choose the speed that the sketch gives Serial.begin.",
            ));
        }
        let _one = hold(&self.board_use);
        hold(&self.board).leave();
        // Letting a Pico's port go at this speed would restart it into its drive.
        let pico = self.board_ports()?.iter().any(|p| p.name == port && p.pico);
        let baud = if pico && baud == board::pico::RESTART {
            9600
        } else {
            baud
        };
        let line = self.open_board(project_id, "Listen to the board", port, baud)?;
        // Closing a project holds `open` while it lets the board go. Held here too,
        // so that the project cannot close between the look and the listening.
        let open = hold(&self.open);
        if !open.contains_key(project_id) {
            return Err(not_open());
        }
        let mut monitor = hold(&self.board);
        monitor.listen(port, project_id.as_str(), line);
        Ok(Answer::Said(monitor.said(u64::MAX)))
    }

    /// Ends the preview when the folder is no longer this window's to work in.
    fn look_for_preview(&self, id: &ProjectId) -> Result<(), CommandError> {
        let mut all = hold(&self.open);
        let project = all.get_mut(id).ok_or_else(not_open)?;
        let kept = project.store.keep_the_lock().is_ok();
        if !kept || *project.store.access() != Access::ReadWrite {
            self.previews.stop(id);
        }
        Ok(())
    }

    /// The address of the preview that is on, for the shell to show.
    pub fn preview_url(&self, project: &ProjectId) -> Option<String> {
        self.look_for_preview(project).ok()?;
        match self.previews.read(project) {
            PreviewState::On { url } => Some(url),
            _ => None,
        }
    }

    /// How many clicks were taken in the preview, for the shell to know when to
    /// come to the front.
    pub fn preview_picks(&self, project: &ProjectId) -> u64 {
        self.previews.picks(project)
    }

    fn preview_of(&self, project_id: ProjectId, state: PreviewState) -> Answer {
        let root = hold(&self.open)
            .get(&project_id)
            .map(|project| project.store.root().to_owned());
        let has = |file: &str| root.as_ref().is_some_and(|root| root.join(file).is_file());
        let vite = has("node_modules/vite/package.json");
        let plain = has("app/index.html");
        let available = vite || plain;
        let share = self.previews.shared(&project_id);
        let (picking, picked) = self.previews.picked(&project_id);
        Answer::Preview(PreviewNow {
            project_id,
            state,
            available,
            picking,
            picked,
            can_share: plain && !vite,
            share,
        })
    }

    fn is_open(&self, id: &ProjectId) -> Result<(), CommandError> {
        hold(&self.open)
            .contains_key(id)
            .then_some(())
            .ok_or_else(not_open)
    }

    /// Ends everything that works in the project's folder or runs its code.
    fn end_work(&self, id: &ProjectId) {
        self.previews.stop(id);
        hold(&self.board).leave_of(id.as_str());
        self.agents.close_project(id);
    }

    fn with(
        &self,
        id: &ProjectId,
        act: impl FnOnce(&mut ProjectStore) -> Result<Answer, ProjectError>,
    ) -> Result<Answer, CommandError> {
        let mut all = hold(&self.open);
        let project = all.get_mut(id).ok_or_else(not_open)?;
        // Asked before the files are read, so that nothing can come in between.
        if project.store.is_watched() && !self.agents.at_work(id) {
            project.settle(&self.histories, true);
        }
        let mut result = act(&mut project.store);
        // Also when it was refused, because it may have noticed someone else's work.
        let by_user = match &result {
            Ok(Answer::Changed(changed) | Answer::Saved(SavedResult { changed, .. })) => {
                changed.changes.clone()
            }
            _ => vec![],
        };
        // Another window may have taken over, and then it does the recording.
        if *project.store.access() == Access::ReadWrite {
            project.record(&self.histories, by_user);
        } else {
            project.keeper = None;
            // An agent writes in the folder that is the other window's now.
            self.end_work(id);
            project.store.no_agents_left();
            self.taken_over.store(true, Ordering::Release);
        }
        if let Ok(
            Answer::Changed(Changed { notices, .. })
            | Answer::Saved(SavedResult {
                changed: Changed { notices, .. },
                ..
            })
            | Answer::Records(Read { notices, .. }),
        ) = &mut result
        {
            notices.extend(project.recorder.untold());
            notices.extend(project.keeper.as_ref().and_then(Keeper::untold));
        }
        Ok(result?)
    }

    /// Asked for apart, so that nobody else waits while a commit is written.
    fn asker(&self, id: &ProjectId) -> Result<Ask, CommandError> {
        let mut all = hold(&self.open);
        let project = all.get_mut(id).ok_or_else(not_open)?;
        project.store.keep_the_lock()?;
        if let Access::ReadOnly { why } = project.store.access().clone() {
            return Err(ProjectError::ReadOnly(why).into());
        }
        let keeper = project.keeper.as_ref().ok_or_else(not_open)?;
        Ok(keeper.asker())
    }

    fn make_independent(&self, old: &ProjectId) -> Result<Answer, CommandError> {
        let mut all = hold(&self.open);
        // What they do is of the project under its old id.
        self.end_work(old);
        let project = all.get_mut(old).ok_or_else(not_open)?;
        project.settle(&self.histories, true);
        let store = &mut project.store;
        let new = store.make_independent()?;
        let notices = match self.registry.renamed(old, &new, store.root()) {
            Ok(()) => vec![],
            Err(error) => vec![Notice::CopyCheckFailed {
                why: error.to_string(),
            }],
        };
        let OpenProject {
            store, recorder, ..
        } = all.remove(old).ok_or_else(not_open)?;
        recorder.close();
        let recorder = Recorder::new(
            &self.histories,
            new.clone(),
            Mode::Write,
            store.revisions(),
            Meanwhile::default(),
            vec![],
        );
        Ok(insert(
            &self.histories,
            &self.registry,
            &mut all,
            new,
            store,
            recorder,
            notices,
        ))
    }
}

/// Whoever forgets [`Core::close`] must not leave agents running.
impl Drop for Core {
    fn drop(&mut self) {
        self.agents.close();
    }
}

fn refused(message: &str, next_step: &str) -> CommandError {
    CommandError {
        code: ErrorCode::Invalid,
        message: message.into(),
        next_step: next_step.into(),
        conflicts: vec![],
    }
}

fn run_now(run: RunNow) -> Answer {
    Answer::Run(Some(Box::new(run)))
}

/// The day by the clock of the world, which is near enough to say a price is old.
fn today() -> jiff::civil::Date {
    jiff::tz::TimeZone::UTC
        .to_datetime(jiff::Timestamp::now())
        .date()
}

/// As text when it is text, because that is shorter and can be read.
fn content(bytes: Vec<u8>) -> Content {
    String::from_utf8(bytes)
        .map(Content::Text)
        .unwrap_or_else(|e| Content::Base64(BASE64_STANDARD.encode(e.as_bytes())))
}

fn insert(
    histories: &Histories,
    registry: &Registry,
    all: &mut HashMap<ProjectId, OpenProject>,
    id: ProjectId,
    store: ProjectStore,
    mut recorder: Recorder,
    mut notices: Vec<Notice>,
) -> Answer {
    notices.extend(recorder.untold());
    let view = store.view(notices);
    let project = OpenProject::new(store, recorder, registry);
    if let Some(keeper) = &project.keeper {
        histories.keep(id.clone(), keeper.heedful());
    }
    all.insert(id, project);
    Answer::Project(Box::new(view))
}

/// Only a full path means the same thing in every window.
fn full_path(folder: &str) -> Result<&Path, ProjectError> {
    let folder = Path::new(folder);
    if folder.is_absolute() {
        Ok(folder)
    } else {
        Err(ProjectError::Invalid(
            "the folder must be given as a full path".into(),
        ))
    }
}

fn not_open() -> CommandError {
    CommandError {
        code: ErrorCode::NotFound,
        message: "That project is not open.".into(),
        next_step: "Open it, then try again.".into(),
        conflicts: vec![],
    }
}

fn board_broke(message: String, next_step: &str) -> CommandError {
    CommandError {
        code: ErrorCode::NotAllowed,
        message,
        next_step: next_step.into(),
        conflicts: vec![],
    }
}

fn build_broke(why: impl std::fmt::Display) -> CommandError {
    CommandError {
        code: ErrorCode::Internal,
        message: format!("openform could not build the firmware: {why}"),
        next_step: "Try again.".into(),
        conflicts: vec![],
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::folder::tests::{copy, fixture};
    use openform_contracts::command::Reply;
    use openform_contracts::record::{Edit, ProjectRecord};
    use std::fs;
    use tempfile::TempDir;

    fn ask(core: &Core, command: Command) -> Result<Answer, CommandError> {
        let command_id = CommandId::new();
        let reply = core.handle(Request {
            command_id: command_id.clone(),
            command,
        });
        assert_eq!(reply.command_id, command_id);
        match reply.result {
            CommandResult::Done { answer } => Ok(answer),
            CommandResult::Failed { error } => Err(error),
        }
    }

    fn opened(core: &Core, command: Command) -> OpenedProject {
        match ask(core, command) {
            Ok(Answer::Project(opened)) => *opened,
            other => panic!("{other:?}"),
        }
    }

    fn create(folder: &Path) -> Command {
        Command::CreateProject {
            folder: folder.to_str().unwrap().into(),
            name: "Arm".into(),
        }
    }

    fn open(folder: &Path) -> Command {
        Command::OpenProject {
            folder: folder.to_str().unwrap().into(),
        }
    }

    #[test]
    fn looking_at_an_open_project_reads_it_and_gives_no_right_to_change_it() {
        let dir = TempDir::new().unwrap();
        let core = Core::for_tests(dir.path().join("data"));
        let folder = dir.path().join("arm");
        let id = opened(&core, create(&folder)).project.manifest.id;
        fs::write(folder.join("brief.md"), "Changed outside.").unwrap();
        let seen = core.look(&id).unwrap();
        assert_eq!(seen.project.brief, "Changed outside.");
        assert_eq!(seen.folder, folder.to_str().unwrap());
        assert!(matches!(seen.access, Access::ReadOnly { .. }));
        // Only what that window got says so: the project is as writable as before.
        assert_eq!(opened(&core, open(&folder)).access, Access::ReadWrite);
        assert!(core.look(&ProjectId::new()).is_err());
    }

    #[test]
    fn a_change_is_followed_by_a_commit_when_nothing_more_changes() {
        let dir = TempDir::new().unwrap();
        let core = Core::new(dir.path().join("data"));
        let folder = dir.path().join("arm");
        let id = opened(&core, create(&folder)).project.manifest.id;
        let is_due = || {
            let open = hold(&core.open);
            open[&id].keeper.as_ref().unwrap().is_due()
        };
        assert!(!is_due());
        let revisions = opened(&core, open(&folder)).revisions;
        // What opening asks for would be done with the change, and nothing be due.
        core.asker(&id).unwrap().now(keep::LONG);
        let brief = revisions.into_iter().find(|r| r.target == RecordRef::Brief);
        let edits = vec![Edit::Write {
            record: Box::new(ProjectRecord::Brief("It turns".into())),
            based_on: brief.unwrap().revision,
        }];
        let project_id = id.clone();
        ask(&core, Command::ChangeProject { project_id, edits }).unwrap();
        assert!(is_due());
    }

    /// A commit of one project can take a moment. The others are not held up by it.
    #[test]
    fn whoever_waits_for_a_commit_holds_up_no_other_project() {
        let dir = TempDir::new().unwrap();
        let core = Core::new(dir.path().join("data"));
        let make = |name: &str| {
            let opened = opened(&core, create(&dir.path().join(name)));
            opened.project.manifest.id
        };
        let (slow, other) = (make("slow"), make("other"));
        let keeper = core.asker(&slow).unwrap();
        for command in [
            Command::StartSession {
                continues: None,
                project_id: slow.clone(),
                provider: "nobody".into(),
                model: None,
                run_id: None,
                agent_id: None,
            },
            Command::ResumeSession {
                project_id: slow.clone(),
                session_id: SessionId::new(),
            },
            Command::CloseProject {
                project_id: slow.clone(),
            },
        ] {
            std::thread::scope(|threads| {
                let still = keeper.stand_still();
                let waits = threads.spawn(|| ask(&core, command));
                let (say, heard) = std::sync::mpsc::channel();
                let (core, other) = (&core, &other);
                threads.spawn(move || {
                    let begun = Instant::now();
                    while begun.elapsed() < Duration::from_millis(300) {
                        core.is_open(other).unwrap();
                    }
                    say.send(()).unwrap();
                });
                let is_free = heard.recv_timeout(Duration::from_secs(20)).is_ok();
                assert!(!waits.is_finished());
                drop(still);
                assert!(is_free);
            });
        }
    }

    #[test]
    fn only_a_link_that_is_in_the_list_is_given_to_be_opened() {
        let dir = TempDir::new().unwrap();
        let core = Core::new(dir.path().join("data"));
        let folder = dir.path().join("arm");
        let id = opened(&core, create(&folder)).project.manifest.id;
        let list = |link: &str| {
            format!(
                r#"{{"format":1,"currency":"GBP","units":1,"items":[{{"id":"a","name":"Screws","each":1,"supply":{{"by":"bought"}},"offers":[{{"id":"o1","shop":"A shop","link":"{link}","price":{{"millionths":1000000,"currency":"GBP"}},"pack":1,"min_packs":1,"price_steps":[],"tax":"included","seen":"2026-12-27","brought_by":{{"who":"user"}}}}]}}]}}"#
            )
        };
        let file = folder.join("buying.json");
        let shown = "https://shop.example/screws";
        fs::write(&file, list("https://shop.example/screws")).unwrap();
        assert_eq!(core.offer_link(&id, "o1", shown).unwrap(), shown);
        let missing = core.offer_link(&id, "o2", shown).unwrap_err();
        assert_eq!(missing.code, ErrorCode::NotFound);
        // Changed by someone else since the screen read it: not opened, though
        // the new one is a good link.
        fs::write(&file, list("https://other.example/screws")).unwrap();
        let changed = core.offer_link(&id, "o1", shown).unwrap_err();
        assert_eq!(changed.code, ErrorCode::Conflict);
        // And checked again, whatever the screen says it shows.
        fs::write(&file, list("file:///etc/passwd")).unwrap();
        assert!(core.offer_link(&id, "o1", "file:///etc/passwd").is_err());
        fs::remove_file(&file).unwrap();
        assert!(core.offer_link(&id, "o1", shown).is_err());
    }

    #[test]
    fn only_an_https_source_of_that_requirement_is_given_to_be_opened() {
        let dir = TempDir::new().unwrap();
        let core = Core::new(dir.path().join("data"));
        let folder = dir.path().join("arm");
        let id = opened(&core, create(&folder)).project.manifest.id;
        let good = "https://standards.example/uno";
        fs::create_dir_all(folder.join("requirements")).unwrap();
        fs::write(
            folder.join("requirements/r1.json"),
            format!(
                r#"{{"id":"r1","text":"Runs from USB","priority":"must","sources":[{{"url":"{good}","title":"Uno","seen":"2026-12-29"}},{{"url":"file:///etc/passwd","title":"No","seen":"2026-12-29"}}]}}"#
            ),
        )
        .unwrap();
        opened(&core, open(&folder));
        assert_eq!(core.source_link(&id, "r1", good).unwrap(), good);
        assert!(core.source_link(&id, "r2", good).is_err());
        assert!(
            core.source_link(&id, "r1", "https://other.example/")
                .is_err()
        );
        assert!(core.source_link(&id, "r1", "file:///etc/passwd").is_err());
    }

    #[test]
    fn a_retry_runs_once_and_gets_the_same_reply() {
        let dir = TempDir::new().unwrap();
        let core = Core::new(dir.path().join("data"));
        let request = Request {
            command_id: CommandId::new(),
            command: create(&dir.path().join("arm")),
        };
        // At the same time, as after a reply that was slow rather than lost.
        let replies: Vec<Reply> = std::thread::scope(|s| {
            let all: Vec<_> = (0..8)
                .map(|_| s.spawn(|| core.handle(request.clone())))
                .collect();
            all.into_iter().map(|t| t.join().unwrap()).collect()
        });
        assert!(
            matches!(replies[0].result, CommandResult::Done { .. }),
            "{replies:?}"
        );
        assert!(replies.iter().all(|r| *r == replies[0]));
        // The same command with a new id really runs again, and is refused.
        let error = ask(&core, request.command).unwrap_err();
        assert_eq!(error.code, ErrorCode::AlreadyExists);
        // The project that is open stays open.
        let CommandResult::Done {
            answer: Answer::Project(first),
        } = &replies[0].result
        else {
            panic!("{replies:?}")
        };
        let read = Command::ReadRecords {
            project_id: first.project.manifest.id.clone(),
            targets: vec![RecordRef::Brief],
        };
        ask(&core, read).unwrap();
    }

    /// What the twin does: it saves a report, and reads the hex of a firmware.
    #[test]
    fn results_and_figures_can_be_asked_for() {
        use openform_contracts::artifact::{ArtifactKind, ArtifactRef, NewFile, NewResult};
        use openform_contracts::value::Unit;
        let dir = TempDir::new().unwrap();
        let core = Core::new(dir.path().join("data"));
        let project = opened(&core, create(&dir.path().join("arm"))).project;
        let project_id = project.manifest.id;
        let file = |name: &str, content| NewFile {
            path: name.parse().unwrap(),
            content,
        };
        let (text, bytes) = (
            Content::Text(":00000001FF\n".into()),
            Content::Base64("/w==".into()),
        );
        let result = NewResult {
            id: "hex".parse().unwrap(),
            name: "Firmware".into(),
            kind: ArtifactKind::Firmware,
            about: None,
            tool: None,
            sources: vec![],
            files: vec![
                file("out/a.hex", text.clone()),
                file("out/b", bytes.clone()),
            ],
        };
        let save = Command::SaveResult {
            project_id: project_id.clone(),
            result: Box::new(result),
        };
        let Answer::Saved(saved) = ask(&core, save).unwrap() else {
            panic!("it was not saved");
        };
        let at = ArtifactRef {
            artifact_id: "hex".parse().unwrap(),
            version: 1,
        };
        assert_eq!(saved.result, at);
        for (path, content) in [("out/a.hex", text), ("out/b", bytes)] {
            let read = Command::ReadResult {
                project_id: project_id.clone(),
                result: at.clone(),
                path: path.parse().unwrap(),
            };
            assert_eq!(ask(&core, read).unwrap(), Answer::File(content));
        }
        let list = Command::ListOutOfDate {
            project_id: project_id.clone(),
        };
        assert_eq!(ask(&core, list).unwrap(), Answer::OutOfDate(vec![]));
        let weigh = Command::WeighProject { project_id };
        assert!(matches!(ask(&core, weigh).unwrap(), Answer::Weight(_)));
        let convert = |unit: &str| {
            ask(
                &core,
                Command::Convert {
                    number: 2.0,
                    unit: unit.into(),
                    to: Unit::Millimetre,
                },
            )
        };
        assert_eq!(convert("in").unwrap(), Answer::Number(50.8));
        assert_eq!(convert("kg").unwrap_err().code, ErrorCode::Invalid);
    }

    #[test]
    fn only_so_many_replies_are_kept() {
        let core = Core::new(TempDir::new().unwrap().path().into());
        for _ in 0..REMEMBERED * 2 {
            ask(&core, Command::About).unwrap();
        }
        assert_eq!(hold(&core.replies).by_id.len(), REMEMBERED);
    }

    #[test]
    fn deleting_takes_a_closed_project_and_nothing_else() {
        let dir = TempDir::new().unwrap();
        let core = Core::for_tests(dir.path().join("data"));
        let folder = dir.path().join("arm");
        let delete = |folder: &Path| Command::DeleteProject {
            folder: folder.to_str().unwrap().into(),
            name: "Arm".into(),
            id: None,
        };
        let id = opened(&core, create(&folder)).project.manifest.id;
        // Open, or around one that is open: refused.
        assert!(ask(&core, delete(&folder)).is_err());
        assert!(ask(&core, delete(dir.path())).is_err());
        ask(&core, Command::CloseProject { project_id: id }).unwrap();
        // A folder that holds no project keeps what is in it.
        let other = dir.path().join("other");
        fs::create_dir(&other).unwrap();
        fs::write(other.join("notes.txt"), "Mine.").unwrap();
        assert!(ask(&core, delete(&other)).is_err());
        assert!(other.join("notes.txt").exists());
        // A link to it, also with a slash behind it, keeps what it points to.
        #[cfg(unix)]
        {
            let link = dir.path().join("link");
            std::os::unix::fs::symlink(&folder, &link).unwrap();
            assert!(ask(&core, delete(&link.join(""))).is_err());
            assert!(folder.join("brief.md").exists());
        }
        // The name the user was asked about is another one.
        let mut wrong = delete(&folder);
        if let Command::DeleteProject { name, .. } = &mut wrong {
            *name = "Lamp".into();
        }
        assert!(ask(&core, wrong).is_err());
        // The same name, but not the project that was last open here.
        let mut other_one = delete(&folder);
        if let Command::DeleteProject { id, .. } = &mut other_one {
            *id = Some(ProjectId::new());
        }
        assert!(ask(&core, other_one).is_err());
        assert_eq!(ask(&core, delete(&folder)), Ok(Answer::Done));
        assert!(!folder.exists());
        // Gone already.
        assert_eq!(ask(&core, delete(&folder)), Ok(Answer::Done));
    }

    #[test]
    fn a_project_from_start_to_finish() {
        let dir = TempDir::new().unwrap();
        let core = Core::new(dir.path().join("data"));
        let arm = opened(&core, create(&dir.path().join("arm")));
        let project_id = arm.project.manifest.id.clone();
        assert_eq!(
            (arm.access, arm.notices),
            (openform_contracts::project::Access::ReadWrite, vec![])
        );

        let edits = vec![Edit::Write {
            based_on: arm
                .revisions
                .iter()
                .find(|r| r.target == RecordRef::Brief)
                .unwrap()
                .revision
                .clone(),
            record: Box::new(ProjectRecord::Brief("Lift it".into())),
        }];
        let change = |edits| Command::ChangeProject {
            project_id: project_id.clone(),
            edits,
        };
        assert!(matches!(
            ask(&core, change(edits.clone())),
            Ok(Answer::Changed(_))
        ));
        let error = ask(&core, change(edits)).unwrap_err();
        assert_eq!(
            (error.code, error.conflicts.len()),
            (ErrorCode::Conflict, 1)
        );

        // Opening it again in the same window reads it afresh, and stays writable.
        let again = opened(&core, open(&dir.path().join("arm")));
        assert_eq!(again.project.brief, "Lift it");
        assert_eq!(again.access, openform_contracts::project::Access::ReadWrite);

        // A slip in a text editor does not close it, and it keeps its lock.
        let lid = dir.path().join("arm/parts/lid.json");
        fs::create_dir_all(lid.parent().unwrap()).unwrap();
        fs::write(&lid, "{ oops").unwrap();
        let error = ask(&core, open(&dir.path().join("arm"))).unwrap_err();
        assert!(error.message.contains("lid.json"), "{}", error.message);
        let (other, _) = ProjectStore::open(&dir.path().join("arm")).unwrap_or_else(|_| {
            fs::remove_file(&lid).unwrap();
            ProjectStore::open(&dir.path().join("arm")).unwrap()
        });
        assert!(matches!(
            other.view(vec![]).access,
            openform_contracts::project::Access::ReadOnly { .. }
        ));
        let read = Command::ReadRecords {
            project_id: project_id.clone(),
            targets: vec![RecordRef::Brief],
        };
        assert!(matches!(ask(&core, read), Ok(Answer::Records(r)) if r.records.len() == 1));

        let close = || Command::CloseProject {
            project_id: project_id.clone(),
        };
        assert_eq!(ask(&core, close()), Ok(Answer::Done));
        assert_eq!(ask(&core, close()).unwrap_err().code, ErrorCode::NotFound);
        assert_eq!(
            ask(
                &core,
                Command::CheckConnection {
                    provider: "x".into(),
                    ask_ai: false
                }
            )
            .unwrap_err()
            .code,
            ErrorCode::NotSupported
        );
        assert_eq!(
            ask(&core, open(Path::new("arm"))).unwrap_err().code,
            ErrorCode::Invalid
        );
    }

    #[test]
    fn a_copy_is_noticed_until_it_gets_its_own_id_and_a_move_only_once() {
        let dir = TempDir::new().unwrap();
        let (one, two, three) = (
            dir.path().join("one"),
            dir.path().join("two"),
            dir.path().join("three"),
        );
        let core = Core::new(dir.path().join("data"));
        let id = opened(&core, create(&one)).project.manifest.id;
        copy(&one, &two);
        // Both at once would mix their histories.
        assert_eq!(ask(&core, open(&two)).unwrap_err().code, ErrorCode::Invalid);
        ask(
            &core,
            Command::CloseProject {
                project_id: id.clone(),
            },
        )
        .unwrap();

        let other = one.display().to_string();
        for _ in 0..2 {
            assert_eq!(
                opened(&core, open(&two)).notices,
                [Notice::Copied {
                    other: other.clone()
                }]
            );
        }
        let new = opened(
            &core,
            Command::MakeIndependent {
                project_id: id.clone(),
            },
        )
        .project
        .manifest
        .id;
        assert_ne!(new, id);
        for folder in [&one, &two] {
            assert_eq!(opened(&core, open(folder)).notices, [], "{folder:?}");
        }
        ask(&core, Command::CloseProject { project_id: new }).unwrap();

        fs::rename(&two, &three).unwrap();
        // The list outlives the window.
        let core = Core::new(dir.path().join("data"));
        let from = two.display().to_string();
        assert_eq!(
            opened(&core, open(&three)).notices,
            [Notice::Moved { from }]
        );
        assert_eq!(opened(&core, open(&three)).notices, []);
    }

    #[test]
    fn a_file_comes_as_text_only_when_it_is_text() {
        assert_eq!(
            content(b":00000001FF\n".to_vec()),
            Content::Text(":00000001FF\n".into())
        );
        assert_eq!(content(vec![0xff]), Content::Base64("/w==".into()));
    }

    /// What the Run panel asks for.
    #[test]
    fn firmware_and_shapes_can_be_asked_for() {
        let dir = TempDir::new().unwrap();
        let arm = dir.path().join("arm");
        copy(&fixture("v4"), &arm);
        let core = Core::new(dir.path().join("data"));
        let project = opened(&core, open(&arm)).project;
        let project_id = project.manifest.id;
        for board in &project.simulations[0].boards {
            let result = board.firmware.clone();
            let mut all = project.artifacts.iter();
            let firmware = all.find(|a| a.id == result.artifact_id).unwrap();
            let read = Command::ReadResult {
                project_id: project_id.clone(),
                path: firmware.latest.files[0].path.clone(),
                result,
            };
            let Ok(Answer::File(Content::Text(hex))) = ask(&core, read) else {
                panic!("no text");
            };
            assert!(hex.starts_with(':') && hex.trim_end().ends_with(":00000001FF"));
        }
        let shapes = Command::ReadShapes { project_id };
        assert_eq!(ask(&core, shapes), Ok(Answer::Shapes(vec![])));
    }

    #[test]
    fn a_broken_list_of_projects_stops_nothing() {
        let dir = TempDir::new().unwrap();
        let data = dir.path().join("data");
        fs::create_dir(&data).unwrap();
        fs::write(data.join("projects.json"), "{ half").unwrap();
        let arm = dir.path().join("arm");
        assert_eq!(opened(&Core::new(data), create(&arm)).notices, []);
        // Where openform's own folder should be, there is a file.
        fs::write(dir.path().join("file"), "").unwrap();
        let notices = opened(&Core::new(dir.path().join("file")), open(&arm)).notices;
        assert!(
            matches!(
                &notices[..],
                [Notice::CopyCheckFailed { .. }, Notice::HistoryFailed { .. }]
            ),
            "{notices:?}"
        );
    }

    /// The window is gone by then, so nobody would see why the app is still there.
    #[test]
    fn closing_does_not_wait_long_for_a_project_that_opens() {
        let data = TempDir::new().unwrap();
        let core = Core::for_tests(data.path().to_owned());
        let opening = hold(&core.open);
        let begun = Instant::now();
        std::thread::scope(|scope| {
            scope.spawn(|| core.close()).join().unwrap();
        });
        assert!(begun.elapsed() < PATIENCE * 5);
        drop(opening);
    }
}
