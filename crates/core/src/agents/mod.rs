//! The agents that are at work now. It joins `openform-adapters`, which drives the
//! programs, to the open projects and their histories.
//!
//! One gate asks for all of them. Every agent ends with its project, and with
//! openform.

mod book;
mod choices;
mod keys;
mod models;
mod others;
mod setups;
#[cfg(test)]
pub(crate) mod tests;
mod usage;

use std::collections::HashMap;
use std::ffi::{OsStr, OsString};
use std::io;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::thread::{self, JoinHandle};
use std::time::{Duration, Instant};
use std::{env, fs};

use openform_adapters::installed::{Engines, Installed, Missing, RIPGREP, USUAL};
use openform_adapters::setup::{self, Crew};
use openform_adapters::{
    Access, AsksAt, Connection, Disk, IN_PROJECT, Judge, Limits, Open, Provider, Start, local,
};
use openform_contracts::agent_list::{AgentFrom, AgentList, DescribedAgent};
use openform_contracts::command::{CommandError, ErrorCode};
use openform_contracts::connection::{
    ConnectionChoice, ConnectionFacts, ConnectionSetup, ConnectionState, ConnectionWork,
    ListedModel, TypedKey,
};
use openform_contracts::event::{Context, Draft, Source};
use openform_contracts::id::{
    AgentId, ApprovalId, AttemptId, ProjectId, RunId, SessionId, TaskId, TurnId,
};
use openform_contracts::kinds::{ApprovalAsker, Asker, Body, ConnectionChanged, Decision};
use openform_gate::{BadAnswer, EnginePermit, Gate, InCrew, Permit, Refused, Sandbox, Wanted};
use openform_processes::{Environment, Launcher, Program};
use serde::{Deserialize, Serialize};

use crate::asks::Asks;
use crate::engines::Manager;
use crate::error::At as _;
use crate::history::Stream;
use crate::recorder::Histories;
use crate::{files, folder, hold, registry};
pub use book::Heard;
use book::{Book, Books, Question};
use keys::Keys;
pub use keys::{Opening, in_memory};
use others::Others;
use setups::{Checked, Setups};

fn error(code: ErrorCode, message: &str, next_step: &str) -> CommandError {
    CommandError {
        code,
        message: message.into(),
        next_step: next_step.into(),
        conflicts: vec![],
    }
}

/// An open project, as an agent needs it.
pub struct Place {
    pub project: ProjectId,
    pub root: PathBuf,
    pub history: Arc<Stream>,
    /// openform's own history. What is not of one project goes there.
    pub app: Arc<Stream>,
}

/// What is needed to go on with a session after a restart. It is kept apart from
/// the history, because the program's own session is only on this computer.
#[derive(Debug, Clone, Serialize, Deserialize)]
struct Kept {
    project: ProjectId,
    provider: String,
    access: String,
    model: Option<String>,
    run: Option<RunId>,
    agent: Option<AgentId>,
    #[serde(default)]
    task: Option<TaskId>,
    #[serde(default)]
    attempt: Option<AttemptId>,
    /// Where it works, when that is not the project's folder.
    #[serde(default)]
    folder: Option<PathBuf>,
    /// The project's folder at its last start.
    #[serde(default)]
    root: Option<PathBuf>,
    /// The program's own name for the session. Absent until it opened once.
    name: Option<String>,
    /// Sessions that this one goes on from, oldest first.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    before: Vec<SessionId>,
}

struct Live {
    project: ProjectId,
    provider: Provider,
    access: Access,
    /// Set for an agent of a crew.
    run: Option<RunId>,
    /// See [`Agents::is_apart`].
    apart: bool,
    /// It works for a crew, which alone gives it work.
    by_crew: bool,
    /// See [`Installed::engines`].
    engines: Vec<&'static str>,
    connection: Connection,
    /// Set before openform ends it, which is then no trouble to tell the user of.
    closing: AtomicBool,
    /// The project or openform is closing, so no screen waits to be told.
    leaving: AtomicBool,
    /// What `resume` needs, with the program's name for the session as it was saved last.
    kept: Mutex<Kept>,
    /// Waits for the session to open.
    watch: Mutex<Option<JoinHandle<()>>>,
}

/// What a program's card says of when the user is asked (record 0055).
fn starts(provider: Provider) -> String {
    let mut says = "It starts without a question.".to_owned();
    if !matches!(provider, Provider::Other(_)) {
        says += " In Auto, openform checks each step and lets ordinary work in the project \
                 go without a question, such as writing files and running the project's programs.";
    }
    if provider.sandbox() == Sandbox::None {
        says += " This computer has no sandbox for it, so a program that it runs can reach \
                 anything your account can, and openform does not see what that program does.";
    }
    says
}

/// In openform's own folder, never in a project, which can come from anyone.
const EVERY_CHANGE: &str = "ask-every-change";
/// How long a request waits for a program that openform is starting again.
const RESTART: Duration = Duration::from_secs(20);

impl Live {
    /// Saves the program's name for the session, when it has another one now.
    fn save_name(&self, note: &Path) -> Result<(), CommandError> {
        let mut kept = hold(&self.kept);
        let name = self.connection.name();
        if name.is_none() || name == kept.name {
            return Ok(());
        }
        let now = Kept {
            name,
            ..kept.clone()
        };
        save(note, &now)?;
        *kept = now;
        Ok(())
    }
}

/// One agent of a crew, and where it works.
pub struct Seat {
    pub provider: String,
    pub model: Option<String>,
    /// What the user approved for the run. It is refused when they chose otherwise
    /// for this provider since.
    pub access: Access,
    /// The agent's own copy of the project, which openform's crew made in its folder
    /// for this project. Absent: the project itself, where it only reads.
    pub folder: Option<PathBuf>,
    /// How many agents the run may have at the same time.
    pub at_once: u32,
    pub run: RunId,
    pub task: Option<TaskId>,
    pub attempt: Option<AttemptId>,
    pub agent: AgentId,
}

/// What only an agent of a crew has.
#[derive(Default)]
struct OfCrew {
    heard: Option<Heard>,
    in_crew: Option<InCrew>,
}

/// How a program is started.
struct Found {
    program: Program,
    speaks_for: Option<PathBuf>,
    loads: Option<PathBuf>,
    sha256: Option<String>,
    engines: Vec<&'static str>,
    /// openform's own folder for it.
    own: PathBuf,
}

/// Where things are on this computer.
pub struct Computer {
    pub path: OsString,
    pub home: PathBuf,
    pub supervisor: PathBuf,
    /// What keeps the commands of each program in check here.
    pub sandbox: fn(Provider) -> Sandbox,
    /// openform's own program, which agents run for openform's tools.
    pub tools: Option<String>,
    /// Where programs are put for everyone who uses the computer.
    pub usual: &'static [&'static str],
    /// Where keys are kept.
    pub keychain: keys::Opening,
    /// Which engines that agent programs need are in the engine manager's folder now.
    pub engines: fn(&Path) -> Engines,
    /// The address of the public list of agents.
    pub list: String,
}

impl Computer {
    pub fn this() -> Self {
        let openform = env::current_exe().unwrap_or_default();
        Self {
            path: env::var_os("PATH").unwrap_or_default(),
            home: env::home_dir().unwrap_or_default(),
            // It is beside openform. Windows needs none.
            supervisor: openform.with_file_name("openform-supervisor"),
            sandbox: Provider::sandbox,
            tools: openform.to_str().map(str::to_owned),
            usual: USUAL,
            keychain: keys::system(),
            engines: crate::engines::for_agents,
            list: openform_adapters::registry::SOURCE.into(),
        }
    }
}

pub struct Agents {
    folder: PathBuf,
    path: OsString,
    home: PathBuf,
    sandbox: fn(Provider) -> Sandbox,
    tools: Option<String>,
    skills: Arc<crate::skills::Store>,
    usual: &'static [&'static str],
    keys: Keys,
    brought: fn(&Path) -> Engines,
    brought_folder: PathBuf,
    launcher: Launcher,
    pub(crate) engines: Arc<Manager>,
    gate: Arc<Gate>,
    books: Arc<Books>,
    /// Where the tool server of each open session asks openform's window.
    pub(crate) asks: Asks,
    live: Mutex<HashMap<SessionId, Arc<Live>>>,
    setups: Arc<Setups>,
    /// Whether the connected programs were looked at again since openform started.
    reconnected: AtomicBool,
    others: Others,
    /// Held while a choice changes, and from reading one until what it allows is
    /// among `live` or `setups`. So a change misses nothing that it should end.
    choosing: Mutex<()>,
    histories: Arc<Histories>,
    source: Source,
    /// Whether nothing runs any more that an earlier openform left when it crashed.
    swept: Arc<AtomicBool>,
}

impl Agents {
    pub fn new(
        app_data: &Path,
        histories: Arc<Histories>,
        source: Source,
        computer: Computer,
        engines: Arc<Manager>,
        skills: Arc<crate::skills::Store>,
    ) -> Self {
        let folder = app_data.join("agents");
        let models = models::Models::new(folder.join("models.json"));
        let books = Arc::new(Books::new(source, histories.clone(), models));
        Self {
            others: Others {
                folder: folder.clone(),
                path: computer.path.clone(),
                home: computer.home.clone(),
                source: computer.list,
            },
            folder,
            path: computer.path,
            home: computer.home,
            sandbox: computer.sandbox,
            tools: computer.tools,
            skills,
            usual: computer.usual,
            keys: Keys {
                open: computer.keychain,
            },
            brought: computer.engines,
            brought_folder: crate::engines::folder(app_data),
            launcher: Launcher {
                supervisor: computer.supervisor,
                notes: app_data.join("running"),
            },
            gate: {
                let gate = Gate::new(books.clone());
                gate.ask_at_start(app_data.join("agents").join(EVERY_CHANGE).exists());
                // The chat's agent starts unasked on Manual too (record 0055).
                gate.start_chats_unasked(true);
                Arc::new(gate)
            },
            books,
            asks: Asks::new(app_data.join("asks")),
            engines,
            live: Mutex::default(),
            setups: Arc::default(),
            reconnected: AtomicBool::new(false),
            choosing: Mutex::default(),
            histories,
            source,
            swept: Arc::default(),
        }
    }

    pub fn books(&self) -> &Arc<Books> {
        &self.books
    }

    pub fn computer(&self) -> (&OsStr, &Path) {
        (&self.path, &self.home)
    }

    pub fn launcher(&self) -> &Launcher {
        &self.launcher
    }

    pub fn gate(&self) -> &Arc<Gate> {
        &self.gate
    }

    /// Begins to start a program and its session, and returns at once. The user may
    /// have to allow it first. What comes of it is told in the history.
    pub fn start(
        &self,
        place: Place,
        provider: &str,
        model: Option<String>,
        run: Option<RunId>,
        agent: Option<AgentId>,
        continues: Option<SessionId>,
    ) -> Result<SessionId, CommandError> {
        let known = self.known(provider)?;
        let _choosing = hold(&self.choosing);
        let access = choices::access(&self.choices(), known, run.is_some())?;
        let kept = Kept {
            project: place.project.clone(),
            provider: provider.into(),
            access: word(access).into(),
            model,
            run,
            agent,
            task: None,
            attempt: None,
            folder: None,
            root: Some(place.root.clone()),
            name: None,
            before: continues.map(|old| self.chain(old)).unwrap_or_default(),
        };
        let session = SessionId::new();
        self.open(
            place,
            known,
            access,
            session.clone(),
            kept,
            OfCrew::default(),
        )?;
        Ok(session)
    }

    /// The session and those that it went on from, oldest first.
    fn chain(&self, session: SessionId) -> Vec<SessionId> {
        let note = fs::read(self.note(&session)).ok();
        let kept: Option<Kept> = note.and_then(|text| serde_json::from_slice(&text).ok());
        let mut chain = kept.map(|kept| kept.before).unwrap_or_default();
        chain.push(session);
        chain
    }

    /// The same for an agent of a crew. `heard` also learns what comes of it.
    pub fn seat(
        &self,
        place: Place,
        mut seat: Seat,
        heard: Heard,
    ) -> Result<SessionId, CommandError> {
        let _choosing = hold(&self.choosing);
        let known = self.known(&seat.provider)?;
        let access = choices::access(&self.choices(), known, true)?;
        if access != seat.access {
            return Err(error(
                ErrorCode::NotAllowed,
                &format!(
                    "This run was approved with another way to pay for {} than you have chosen, so openform did not start it.",
                    known.title()
                ),
                "Look at who pays for it in the settings, then approve the run again.",
            ));
        }
        let made = seat
            .folder
            .as_deref()
            .map(|folder| self.in_crew(&place, &seat, folder, access, known))
            .transpose()?;
        // By openform's own name for it, because the other can lead elsewhere later.
        let (folder, in_crew) = made.unzip();
        seat.folder = folder;
        let of_crew = OfCrew {
            heard: Some(heard),
            in_crew,
        };
        let kept = Kept {
            project: place.project.clone(),
            provider: seat.provider,
            access: word(access).into(),
            model: seat.model,
            run: Some(seat.run),
            agent: Some(seat.agent),
            task: seat.task,
            attempt: seat.attempt,
            folder: seat.folder,
            root: Some(place.root.clone()),
            name: None,
            before: Vec::new(),
        };
        let session = SessionId::new();
        self.open(place, known, access, session.clone(), kept, of_crew)?;
        Ok(session)
    }

    /// Whether an agent of a crew cannot write in the project itself: it has a copy, and
    /// a sandbox that keeps it there. Without one it can write anywhere.
    fn is_apart(&self, provider: Provider, has_copy: bool) -> bool {
        has_copy && (self.sandbox)(provider) == Sandbox::Maker
    }

    pub fn is_seat_apart(&self, seat: &Seat) -> Result<bool, CommandError> {
        Ok(self.is_apart(self.known(&seat.provider)?, seat.folder.is_some()))
    }

    /// Tells the gate that this folder is a copy, which it takes from nobody else.
    fn in_crew(
        &self,
        place: &Place,
        seat: &Seat,
        folder: &Path,
        access: Access,
        provider: Provider,
    ) -> Result<(PathBuf, InCrew), CommandError> {
        let refused = |why: String| {
            error(
                ErrorCode::Invalid,
                &format!(
                    "openform did not start this agent, because its folder is not one that openform made for it: {why}."
                ),
                "Start the task again. If it happens again, report it, because it is a mistake in openform.",
            )
        };
        // The crew keeps its copies there, and nobody else's. Below openform's own folder
        // no step may be a link, so what it leads to is the path as it is written.
        let real = |path: &Path| fs::canonicalize(path).map_err(|e| refused(e.to_string()));
        let data = self.folder.parent().unwrap_or(&self.folder);
        let copies = |data: &Path| {
            data.join("crew")
                .join(place.project.as_str())
                .join("copies")
        };
        let inside = copies(&real(data)?);
        let name = folder.file_name().unwrap_or_default();
        if name.is_empty() || real(folder)? != inside.join(name) {
            return Err(refused("it lies somewhere else".into()));
        }
        let inside = copies(data);
        let folder = inside.join(name);
        let context = Context {
            project_id: Some(place.project.clone()),
            run_id: Some(seat.run.clone()),
            ..Context::default()
        };
        let copy = self.gate.work_copy(&context, &folder, &place.root);
        let title = provider.title();
        let in_crew = InCrew {
            copy: copy.map_err(|why| refused(why.to_string()))?,
            inside,
            at_once: seat.at_once,
            pays: match access {
                Access::Account => format!("your plan for {title}"),
                Access::Key => format!("your key for {title}, which costs money"),
                Access::AsSetUp => {
                    format!("what you set up in {title}, which can cost money")
                }
            },
        };
        Ok((folder, in_crew))
    }

    /// Ends all that belongs to one run of a crew, and every yes for it. Work that
    /// goes on later is a new run.
    pub fn end_run(&self, project: &ProjectId, run: &RunId) {
        self.gate.end_run(Some(project), run);
        self.end_those(|live| live.project == *project && live.run.as_ref() == Some(run));
    }

    /// Asks for something that openform does in a project without an agent, and waits
    /// for the answer.
    pub fn ask(&self, place: &Place, context: &Context, wanted: Wanted) -> Result<Permit, Refused> {
        self.books
            .open_project(&place.project, place.history.clone());
        self.gate.ask(context, wanted)
    }

    /// As [`Gate::device_by_hand`], for a board that an open project's screen uses.
    pub fn device_by_hand(
        &self,
        place: &Place,
        context: &Context,
        title: &str,
        device: &str,
    ) -> Result<Permit, Refused> {
        self.books
            .open_project(&place.project, place.history.clone());
        self.gate.device_by_hand(context, title, device)
    }

    /// As [`Gate::engine_by_hand`], for a build in an open project.
    pub fn engine_by_hand(
        &self,
        place: &Place,
        context: &Context,
        engine: &Path,
        first: &Program,
    ) -> Result<EnginePermit, Refused> {
        self.books
            .open_project(&place.project, place.history.clone());
        self.gate
            .engine_by_hand(context, "Build the firmware", engine, first)
    }

    /// Waits until a session is open, or says why it never will be. It returns when
    /// the session is ended meanwhile.
    pub fn wait(&self, project: &ProjectId, session: &SessionId) -> Result<(), CommandError> {
        let live = self.live(project, session).ok_or_else(closed)?;
        live.connection.session().map(drop)
    }

    /// Ends one session, and returns when its program is gone.
    pub fn end_session(&self, project: &ProjectId, session: &SessionId) {
        if let Some(live) = self.live(project, session) {
            self.end(vec![(session.clone(), live)]);
        }
    }

    /// Goes on with an earlier session, unless it is open. No prompt is sent again.
    /// False when it was open and ready already, so that nothing more will be told of it.
    pub fn resume(&self, place: Place, session: &SessionId) -> Result<bool, CommandError> {
        let old = hold(&self.live).get(session).cloned();
        if let Some(old) = old {
            if !old.connection.is_closed() {
                return Ok(!old.connection.is_ready());
            }
            self.end(vec![(session.clone(), old)]);
        }
        let mut kept: Kept = fs::read(self.note(session))
            .ok()
            .and_then(|text| serde_json::from_slice(&text).ok())
            .filter(|kept: &Kept| kept.project == place.project)
            .ok_or_else(|| {
                error(
                    ErrorCode::NotFound,
                    "openform cannot go on with this session, because it was not started on this computer, or its note is gone.",
                    "Start a new session. What was said in this one stays here to read.",
                )
            })?;
        // Also when it worked in the project itself, without a copy.
        if kept.run.is_some() {
            return Err(error(
                ErrorCode::NotAllowed,
                "This session belongs to a crew, which starts its agents itself.",
                "Go on with the run, or start a session of your own.",
            ));
        }
        let provider = self.known(&kept.provider)?;
        let _choosing = hold(&self.choosing);
        let access = choices::access(&self.choices(), provider, false)?;
        if word(access) != kept.access {
            return Err(error(
                ErrorCode::NotAllowed,
                "This session was started before you changed who pays for it, so openform does not go on with it.",
                "Start a new session.",
            ));
        }
        // The program would go on in the folder that it knows.
        let other = kept.root.replace(place.root.clone());
        if let Some(other) = other.filter(|other| !registry::same_folder(other, &place.root))
            && registry::id_at(&other).as_deref() == Some(place.project.as_str())
        {
            return Err(error(
                ErrorCode::NotAllowed,
                &format!(
                    "This session belongs to another copy of this project, in {}, so openform does not go on with it here.",
                    other.display()
                ),
                "Start a new session here, or open that copy.",
            ));
        }
        self.open(
            place,
            provider,
            access,
            session.clone(),
            kept,
            OfCrew::default(),
        )
        .map(|()| true)
    }

    fn open(
        &self,
        place: Place,
        provider: Provider,
        access: Access,
        session: SessionId,
        kept: Kept,
        OfCrew { heard, in_crew }: OfCrew,
    ) -> Result<(), CommandError> {
        let by_crew = heard.is_some();
        let root = kept.folder.clone().unwrap_or(place.root);
        let found = self.program(provider, access, &root)?;
        let folder = root.to_str().ok_or_else(|| {
            error(
                ErrorCode::Invalid,
                "The name of this project's folder has letters that an agent program cannot be told.",
                "Rename the folder, then try again.",
            )
        })?;
        let apart = self.is_apart(provider, kept.folder.is_some());
        let note = self.note(&session);
        save(&note, &kept)?;
        let context = Context {
            project_id: Some(place.project.clone()),
            run_id: kept.run.clone(),
            agent_id: kept.agent.clone(),
            task_id: kept.task.clone(),
            attempt_id: kept.attempt.clone(),
            session_id: Some(session.clone()),
            ..Context::default()
        };
        let mut live = hold(&self.live);
        if live.contains_key(&session) {
            // Someone else was just as quick.
            return Ok(());
        }
        // The user's own agents are the ones whose words openform does not know.
        let called = match provider {
            Provider::Other(_) => {
                let called = self.called(&session);
                files::write(&called, b"").at(&called)?;
                called.to_str().map(str::to_owned)
            }
            _ => None,
        };
        // Before the start, because the gate asks at once.
        let book = Book {
            project: place.history,
            app: place.app,
            heard,
        };
        let record = self.books.open(&session, book);
        // Without it, the tools that need the window say that it is closed.
        let asks = self
            .asks
            .open(session.as_str(), place.project.clone(), &root)
            .ok()
            .and_then(|given| {
                Some(AsksAt {
                    folder: given.folder.to_str()?.to_owned(),
                    key: given.key,
                })
            });
        if kept.folder.is_some() {
            self.asks.in_copy(session.as_str());
        }
        let folder_of_session: String = folder.into();
        let start = Start {
            before: kept.before.clone(),
            provider,
            gate: self.gate.clone(),
            launcher: self.launcher.clone(),
            program: found.program,
            speaks_for: found.speaks_for,
            loads: found.loads,
            sha256: found.sha256,
            own: found.own,
            open: Open {
                folder: folder.into(),
                model: kept.model.clone(),
                pick_models: kept.run.is_none() && kept.model.is_none(),
                models_off: Some(self.books.models.off(provider.name())?),
                access,
                resume: kept.name.clone(),
                every_change: self.every_change(),
                chats: in_crew.is_none(),
                tools: self.tools.clone(),
                asks,
                skills: self.skills.on(&place.project).to_str().map(str::to_owned),
                called,
            },
            sandbox: (self.sandbox)(provider),
            context: context.clone(),
            in_crew,
            source: self.source,
            record: record.clone(),
            files: Arc::new(Disk),
            limits: Limits::default(),
            judge: self.judge(provider, access, folder_of_session),
        };
        let connection = Connection::open(start).inspect_err(|_| {
            self.books.close(&session);
            self.asks.close(session.as_str());
        })?;
        let agent = Arc::new(Live {
            project: place.project,
            provider,
            access,
            run: context.run_id.clone(),
            apart,
            by_crew,
            engines: found.engines,
            connection,
            closing: AtomicBool::new(false),
            leaving: AtomicBool::new(false),
            kept: Mutex::new(kept),
            watch: Mutex::default(),
        });
        live.insert(session.clone(), agent.clone());
        drop(live);

        let watched = agent.clone();
        let watch = thread::Builder::new()
            .name("session".into())
            .spawn(move || {
                let told = match watched.connection.session() {
                    Ok(_) => watched.save_name(&note).err().map(|why| {
                        format!(
                            "openform cannot go on with this session after a restart. {}",
                            why.message
                        )
                    }),
                    Err(_) if watched.leaving.load(Ordering::Acquire) => None,
                    // Said, so that no screen goes on waiting for it.
                    Err(_) if watched.closing.load(Ordering::Acquire) => Some(
                        "This chat was closed while it started. Send your request again.".into(),
                    ),
                    // Whoever asked for the start had their reply long ago.
                    Err(why) => Some(format!("{} {}", why.message, why.next_step)),
                };
                if let Some(message) = told {
                    record.trouble(&context, message);
                }
            });
        match watch {
            Ok(watch) => *hold(&agent.watch) = Some(watch),
            Err(why) => {
                self.end(vec![(session, agent)]);
                return Err(error(
                    ErrorCode::Internal,
                    &format!("openform could not begin the work with the agent: {why}."),
                    "Close other programs, then try again.",
                ));
            }
        }
        Ok(())
    }

    fn program(
        &self,
        provider: Provider,
        access: Access,
        folder: &Path,
    ) -> Result<Found, CommandError> {
        let own = self.folder.join(provider.name());
        if matches!(provider, Provider::Other(_)) {
            let (program, sha256) = self.others.program(provider, folder)?;
            return Ok(Found {
                program,
                sha256,
                speaks_for: None,
                loads: None,
                engines: vec![],
                own,
            });
        }
        let found = self.installed(provider).inspect_err(|why| {
            if why.engines == [RIPGREP] {
                self.engines.want(RIPGREP);
            }
        })?;
        let place = (&*own, access);
        let environment = self.with_key(provider, access, found.environment)?;
        let (path, before) = (found.path, found.before);
        let program = provider.program(path, before, folder.into(), place, environment);
        Ok(Found {
            program,
            speaks_for: found.speaks_for,
            loads: found.loads,
            sha256: None,
            engines: found.engines,
            own,
        })
    }

    /// The program that the user has, with those of openform's engines that it needs.
    fn installed(&self, provider: Provider) -> Result<Installed, Missing> {
        let engines = (self.brought)(&self.brought_folder);
        provider.installed_in(&self.path, &self.home, &engines, self.usual)
    }

    /// Whether an agent program that runs now needs this engine.
    pub fn need(&self, engine: &str) -> Option<Provider> {
        let live = hold(&self.live);
        let running = live
            .values()
            .filter(|live| live.engines.contains(&engine) && !live.connection.is_closed());
        let running = running.map(|live| live.provider).next();
        running.or_else(|| self.setups.need(engine))
    }

    /// The key goes only to the program that it is for, and only when the user chose it.
    fn with_key(
        &self,
        provider: Provider,
        access: Access,
        environment: Environment,
    ) -> Result<Environment, CommandError> {
        match provider.key_name() {
            Some(name) if access == Access::Key && keys::keeps(provider) => {
                let key = self.keys.give(&self.key_list(), provider)?;
                Ok(environment.with(name, key.reveal()))
            }
            _ => Ok(environment),
        }
    }

    fn key_list(&self) -> PathBuf {
        self.folder.join("keys.json")
    }

    /// Keeps the key that the user typed, in the place of an earlier one.
    pub fn keep_key(&self, provider: &str, key: TypedKey) -> Result<(), CommandError> {
        let provider = self.known(provider)?;
        let _choosing = hold(&self.choosing);
        let changed = || self.other_key(provider);
        let done = self.keys.keep(&self.key_list(), provider, key, changed);
        self.changed(provider);
        done
    }

    pub fn forget_key(&self, provider: &str) -> Result<(), CommandError> {
        let asked = self.without_key(self.known(provider)?)?;
        asked.then_some(()).ok_or_else(|| {
            error(
                ErrorCode::NotSupported,
                "openform could not ask your system's keychain, and knows of no key there.",
                "If you ever gave openform one, look in your system's app for passwords and keys for \"openform\", and remove that.",
            )
        })
    }

    /// Gives false when the keychain could not be asked. See [`Keys::forget`].
    fn without_key(&self, provider: Provider) -> Result<bool, CommandError> {
        let _choosing = hold(&self.choosing);
        let changed = || self.other_key(provider);
        let done = self.keys.forget(&self.key_list(), provider, changed);
        self.changed(provider);
        done
    }

    /// For "Remove everything". Gives what the user should know when the keychain could
    /// not be asked.
    pub fn forget_keys(&self) -> Result<Option<String>, CommandError> {
        let mut asked = true;
        for provider in Provider::ALL.into_iter().filter(|&p| keys::keeps(p)) {
            asked &= self.without_key(provider)?;
        }
        Ok((!asked).then(|| {
            "openform could not ask your system's keychain, and knows of no key there. If you ever gave it one, look in your system's app for passwords and keys for \"openform\", and remove that.".into()
        }))
    }

    /// What was found and allowed was with the earlier key, which may be another
    /// account's.
    fn other_key(&self, provider: Provider) {
        self.forget(provider);
        self.books.models.keep_worked(provider.name(), false);
        self.end_those(|live| live.provider == provider && live.access == Access::Key);
        self.gate.forget_agent(provider.title());
    }

    /// What there is to connect, for the setup screens. The first reading also
    /// begins to look again at every program that was connected.
    pub fn connections(&self) -> Result<Vec<ConnectionSetup>, CommandError> {
        let all = choices::all(&self.choices(), self.others.all()?)?;
        if !self.reconnected.swap(true, Ordering::Relaxed) {
            self.reconnect(all.iter().filter(|(_, choice)| choice.on));
        }
        Ok(all
            .into_iter()
            .map(|(provider, choice)| self.connection(provider, choice))
            .collect())
    }

    /// Starts each connected program as Connect does, without a test request, so
    /// that what is shown is what is true now. Connecting it was the user's yes
    /// to this. Who wants to be asked at every start is not asked out of the blue.
    fn reconnect<'a>(&self, on: impl Iterator<Item = &'a (Provider, ConnectionChoice)>) {
        if self.folder.join(EVERY_CHANGE).exists() {
            return;
        }
        for (provider, _) in on {
            if self.books.models.worked(provider.name()) {
                // One that cannot begin is shown as it was found.
                let _ = self.begin_check(*provider, false, true);
            }
        }
    }

    /// What was found or heard of it no longer holds.
    fn forget(&self, provider: Provider) {
        self.setups.forget(provider);
        self.books.usage.forget(provider.name());
    }

    /// For OpenCode, those on this computer are as they are now, also before it
    /// was ever checked, and one that is gone is not shown.
    fn models_of(&self, provider: Provider) -> Vec<ListedModel> {
        let mut models = self.books.models.of(provider.name());
        if provider == Provider::OpenCode {
            let off = self.books.models.off(provider.name()).unwrap_or_default();
            models.retain(|model| !local::is_local(&model.id));
            models.extend(local::find().into_iter().map(|one| ListedModel {
                on: !off.contains(&one.id()),
                id: one.id(),
                name: one.name(),
            }));
        }
        models
    }

    fn connection(&self, provider: Provider, choice: ConnectionChoice) -> ConnectionSetup {
        let (busy, checked) = self.setups.now(provider);
        let simple = |state| Checked {
            state,
            says: None,
            check: None,
        };
        // With only ripgrep missing it can still be started, and that is what makes
        // openform ask about its own.
        let found = match provider {
            Provider::Other(_) => {
                let engines = vec![];
                let missing = |why| Missing { why, engines };
                self.others.find(provider).map(|()| None).map_err(missing)
            }
            _ => self.installed(provider).map(Some),
        };
        let own_copy = found.as_ref().ok().and_then(Option::as_ref);
        let own_copy = own_copy.filter(|found| found.is_openforms());
        let facts = facts(provider, own_copy.map(|found| &*found.path));
        let gets = match &found {
            Err(missing) => missing.engines.iter().map(|&id| id.into()).collect(),
            Ok(_) => vec![],
        };
        let now = match found {
            Err(Missing { why, engines }) if engines != [RIPGREP] => Checked {
                state: match why.code {
                    ErrorCode::NotSupported => ConnectionState::NotSupported,
                    _ => ConnectionState::NotInstalled,
                },
                says: Some(format!("{} {}", why.message, why.next_step)),
                check: None,
            },
            found => {
                let mut now = if choice.on {
                    checked.unwrap_or_else(|| simple(ConnectionState::NotChecked))
                } else {
                    simple(ConnectionState::Off)
                };
                if let Err(Missing { why, .. }) = found {
                    now.says = Some(format!("{} {}", why.message, why.next_step));
                }
                now
            }
        };
        ConnectionSetup {
            provider: provider.name().into(),
            title: provider.title().into(),
            connected: match now.state {
                ConnectionState::Ready | ConnectionState::Limited => true,
                ConnectionState::NotChecked => self.books.models.worked(provider.name()),
                _ => false,
            },
            state: now.state,
            says: now.says,
            busy,
            check: now.check,
            key_since: keys::since(&self.key_list(), provider),
            gets,
            choice,
            usage: self.books.usage.of(provider.name()),
            models: self.models_of(provider),
            facts,
        }
    }

    /// Begins to find out whether it works, and returns at once.
    pub fn check(&self, provider: &str, ask_ai: bool) -> Result<(), CommandError> {
        let provider = self.known(provider)?;
        self.begin_check(provider, ask_ai, false)
    }

    /// `again` is for a look that the user did not press for. When that fails, the
    /// program stays connected, so that the next start of openform tries again.
    fn begin_check(
        &self,
        provider: Provider,
        ask_ai: bool,
        again: bool,
    ) -> Result<(), CommandError> {
        let _choosing = hold(&self.choosing);
        let access = choices::access(&self.choices(), provider, false)?;
        let (start, engines) = self.trial("check", provider, access)?;
        let models = self.books.models.clone();
        let work = move |work: &setups::Work| looked(start, ask_ai, again, &models, work);
        self.begin(provider, ConnectionWork::Checking, engines, work)
    }

    /// Begins to sign in, and returns at once. An earlier try ends.
    pub fn sign_in(&self, provider: &str) -> Result<(), CommandError> {
        let provider = self.known(provider)?;
        let _choosing = hold(&self.choosing);
        if !can_sign_in(provider) {
            return Err(error(
                ErrorCode::NotSupported,
                &format!("openform cannot start the sign-in of {}.", provider.title()),
                provider.facts().sign_in,
            ));
        }
        let access = choices::access(&self.choices(), provider, false)?;
        if access != Access::Account {
            return Err(error(
                ErrorCode::Invalid,
                &format!(
                    "openform can only sign in to a plan, and you chose a key for {}.",
                    provider.title()
                ),
                provider.facts().sign_in,
            ));
        }
        let (start, engines) = self.trial("check", provider, access)?;
        let found = self.installed(provider)?;
        let plain = Program {
            path: found.path,
            args: vec![],
            folder: start.program.folder.clone(),
            environment: found.environment,
        };
        let program = provider.sign_in(plain, &start.own).ok_or_else(closed)?;
        self.forget(provider);
        let models = self.books.models.clone();
        self.begin(
            provider,
            ConnectionWork::SigningIn,
            engines,
            move |work| match setups::sign_in(
                provider,
                &program,
                &start.gate,
                &start.launcher,
                work,
            ) {
                Ok(()) => looked(start, false, false, &models, work),
                Err(says) => Checked {
                    state: ConnectionState::NotChecked,
                    says: Some(says),
                    check: None,
                },
            },
        )
    }

    pub fn sign_out(&self, provider: &str) -> Result<(), CommandError> {
        let provider = self.known(provider)?;
        let name = provider.title();
        if !provider.has_own_folder() {
            return Err(error(
                ErrorCode::NotSupported,
                &format!("openform keeps no sign-in for {name}."),
                provider.facts().sign_out,
            ));
        }
        let _choosing = hold(&self.choosing);
        self.forget(provider);
        self.books.models.keep_worked(provider.name(), false);
        self.end_those(|live| live.provider.name() == provider.name());
        self.gate.forget_agent(provider.title());
        let done = provider.sign_out(&self.folder.join(provider.name()));
        self.changed(provider);
        done.map(drop).map_err(|why| {
            error(
                ErrorCode::Internal,
                &format!("openform could not remove all that it keeps for {name}: {why}."),
                "Close other programs that use it, then sign out again.",
            )
        })
    }

    /// Whether openform may use this model. Chats that are open with its program
    /// are ended when it is switched off.
    pub fn switch_model(&self, provider: &str, model: &str, on: bool) -> Result<(), CommandError> {
        let provider = self.known(provider)?;
        let _choosing = hold(&self.choosing);
        self.books.models.switch(provider.name(), model, on)?;
        if !on {
            self.end_those(|live| live.provider.name() == provider.name());
        }
        self.changed(provider);
        Ok(())
    }

    /// Keeps the user's choice, and ends what it no longer allows.
    pub fn choose(&self, provider: &str, choice: ConnectionChoice) -> Result<(), CommandError> {
        let provider = self.known(provider)?;
        let _choosing = hold(&self.choosing);
        choices::choose(&self.choices(), provider, choice)?;
        self.forget(provider);
        self.end_those(|live| {
            let access = choices::access(&self.choices(), provider, live.run.is_some());
            live.provider.name() == provider.name() && access != Ok(live.access)
        });
        self.gate.forget_agent(provider.title());
        self.changed(provider);
        Ok(())
    }

    /// Whether the user wants to be asked before every change (record 0055). The
    /// file is there when they do, so what cannot be looked at counts as there.
    pub fn every_change(&self) -> bool {
        self.folder.join(EVERY_CHANGE).try_exists().unwrap_or(true)
    }

    /// Keeps that choice. Sessions that would answer more than it allows end.
    pub fn set_every_change(&self, every_change: bool) -> Result<(), CommandError> {
        let _choosing = hold(&self.choosing);
        let file = self.folder.join(EVERY_CHANGE);
        self.gate.ask_at_start(every_change);
        if every_change {
            save(&file, &true)?;
            self.end_those(|_| true);
        } else if let Err(why) = fs::remove_file(&file)
            && why.kind() != std::io::ErrorKind::NotFound
        {
            return Err(error(
                ErrorCode::Internal,
                &format!("openform could not keep your choice: {why}."),
                "Check that the disk has room, then try again.",
            ));
        }
        Ok(())
    }

    fn known(&self, provider: &str) -> Result<Provider, CommandError> {
        if let Some(known) = Provider::named(provider) {
            return Ok(known);
        }
        self.others.named(provider)?.ok_or_else(|| {
            error(
                ErrorCode::NotSupported,
                "openform does not know that agent program, and you have not added it.",
                "Choose one from the list, or add it.",
            )
        })
    }

    /// Those that openform does not know. With `refresh` it fetches the list.
    pub fn list(&self, refresh: bool) -> Result<AgentList, CommandError> {
        self.others.list(&self.gate, refresh)
    }

    /// What the user has to read before they add one.
    pub fn describe(&self, from: &AgentFrom) -> Result<DescribedAgent, CommandError> {
        self.others.describe(from)
    }

    /// Keeps the user's yes to it, and turns it on. Sessions of what it was before
    /// end.
    pub fn add(
        &self,
        from: &AgentFrom,
        fingerprint: &str,
        keys: &[String],
    ) -> Result<(), CommandError> {
        let _choosing = hold(&self.choosing);
        let provider = self.others.add(from, fingerprint, keys)?;
        self.forget(provider);
        self.end_those(|live| live.provider.name() == provider.name());
        self.gate.forget_agent(provider.title());
        let on = ConnectionChoice {
            on: true,
            pays: None,
            accepts_plan_risk: false,
            crew_on_plan: false,
        };
        let done = choices::choose(&self.choices(), provider, on);
        self.changed(provider);
        done
    }

    /// Ends what goes on with it, and forgets the user's yes.
    pub fn remove(&self, provider: &str) -> Result<(), CommandError> {
        let _choosing = hold(&self.choosing);
        if Provider::named(provider).is_some() {
            return Err(error(
                ErrorCode::Invalid,
                "openform knows this agent program, so it stays in the list.",
                "Turn it off if you do not want to use it.",
            ));
        }
        let provider = self.known(provider)?;
        self.forget(provider);
        self.end_those(|live| live.provider.name() == provider.name());
        self.gate.forget_agent(provider.title());
        self.others.remove(provider)?;
        let done = choices::forget(&self.choices(), provider);
        self.changed(provider);
        done
    }

    /// The small model that looks at what the rules do not settle (record 0055):
    /// the same program and way of paying, in a session of its own in an empty
    /// folder. None where openform cannot start one, and then the user is asked.
    fn judge(&self, provider: Provider, access: Access, project: String) -> Option<Judge> {
        if self.every_change() || matches!(provider, Provider::Other(_)) {
            return None;
        }
        let (mut start, _) = self.trial("judge", provider, access).ok()?;
        start.open.pick_models = true;
        if provider.name() == "claude" {
            start.open.model = Some("haiku".into());
        }
        Some(Arc::new(move |asked| {
            setup::judge(start.clone(), asked, &project)
        }))
    }

    /// One answer about a piece of code from a small model of the session's
    /// program, as `judge` starts one. Nothing of it is kept.
    pub fn explain(
        &self,
        project: &ProjectId,
        session: &SessionId,
        code: &str,
    ) -> Result<String, CommandError> {
        let provider = fs::read(self.note(session))
            .ok()
            .and_then(|text| serde_json::from_slice::<Kept>(&text).ok())
            .filter(|kept| kept.project == *project)
            .and_then(|kept| self.known(&kept.provider).ok())
            .ok_or_else(|| {
                error(
                    ErrorCode::NotFound,
                    "openform does not know which agent this session uses.",
                    "Open a session, then ask again.",
                )
            })?;
        let access = {
            let _choosing = hold(&self.choosing);
            choices::access(&self.choices(), provider, false)?
        };
        let (mut start, _) = self.trial("explain", provider, access)?;
        start.open.pick_models = true;
        // Only where the program offers it. Codex picks its own (`pick::size`).
        start.open.model = match provider {
            Provider::Claude => Some("haiku"),
            Provider::OpenCode => Some("opencode/big-pickle"),
            Provider::Other(_) => Some("composer-2.5"),
            _ => None,
        }
        .map(Into::into);
        setup::explain(start, code).ok_or_else(|| {
            error(
                ErrorCode::Internal,
                "No explanation came back.",
                "Try again, or ask in the chat.",
            )
        })
    }

    /// A start that is only checked, in an empty folder, and the engines that it needs.
    fn trial(
        &self,
        name: &str,
        provider: Provider,
        access: Access,
    ) -> Result<(Start, Vec<&'static str>), CommandError> {
        let folder = self.folder.join(name);
        files::make_folder(&folder).at(&folder)?;
        let found = self.program(provider, access, &folder)?;
        let start = Start {
            provider,
            gate: self.gate.clone(),
            launcher: self.launcher.clone(),
            program: found.program,
            speaks_for: found.speaks_for,
            loads: found.loads,
            sha256: found.sha256,
            own: found.own,
            open: Open {
                folder: folder.to_string_lossy().into(),
                model: None,
                access,
                resume: None,
                // A check refuses whatever it is asked.
                every_change: true,
                chats: false,
                tools: None,
                asks: None,
                skills: None,
                pick_models: false,
                models_off: Some(self.books.models.off(provider.name())?),
                called: None,
            },
            sandbox: (self.sandbox)(provider),
            context: Context::default(),
            in_crew: None,
            source: self.source,
            record: setup::no_record(),
            before: Vec::new(),
            files: Arc::new(Disk),
            limits: Limits::default(),
            judge: None,
        };
        Ok((start, found.engines))
    }

    fn begin(
        &self,
        provider: Provider,
        doing: ConnectionWork,
        engines: Vec<&'static str>,
        work: impl FnOnce(&setups::Work) -> Checked + Send + 'static,
    ) -> Result<(), CommandError> {
        // Its questions and its end are told there.
        self.histories.app()?;
        let (histories, source) = (self.histories.clone(), self.source);
        let then = move || changed(&histories, source, provider);
        self.setups.begin(provider, doing, engines, work, then)?;
        self.changed(provider);
        Ok(())
    }

    fn changed(&self, provider: Provider) {
        changed(&self.histories, self.source, provider);
    }

    fn end_those(&self, which: impl Fn(&Live) -> bool) {
        let all = hold(&self.live)
            .iter()
            .filter(|(_, live)| which(live))
            .map(|(session, live)| (session.clone(), live.clone()))
            .collect();
        self.end(all);
    }

    /// Sends it, unless the session is not open now. Then nothing was sent.
    pub fn prompt(
        &self,
        project: &ProjectId,
        session: &SessionId,
        text: &str,
        asked_by: Asker,
    ) -> Result<TurnId, CommandError> {
        let live = self.live(project, session).ok_or_else(closed)?;
        if live.connection.is_closed() {
            return Err(closed());
        }
        if live.by_crew && matches!(asked_by, Asker::User) {
            return Err(error(
                ErrorCode::NotAllowed,
                "This agent works on a task of a run, so only the run gives it work. Your request was not sent.",
                "Change the task, or stop the run. Then look at its work and send it back with what you want.",
            ));
        }
        // A restart of openform's own takes seconds, and nobody is asked anything.
        let until = Instant::now() + RESTART;
        while live.connection.is_restarting()
            && !live.connection.is_closed()
            && Instant::now() < until
        {
            thread::sleep(Duration::from_millis(100));
        }
        if !live.connection.is_ready() {
            // It would wait for the user's answer, for as long as that takes.
            return Err(error(
                ErrorCode::Invalid,
                "The agent is not ready yet. Your request was not sent.",
                "If openform asks whether it may start, answer that first. Then send your request again.",
            ));
        }
        // After a Stop it can have begun anew. What it is asked now is kept under that
        // name alone.
        live.save_name(&self.note(session))?;
        let turn = live.connection.prompt(text, asked_by)?;
        // A session that was just given what was said before has its name only now.
        // When this fails, the next request saves it.
        let _ = live.save_name(&self.note(session));
        Ok(turn)
    }

    /// Hands more words to a turn that runs. Nothing was sent when this says
    /// `NotSupported`.
    pub fn add_to_turn(
        &self,
        project: &ProjectId,
        session: &SessionId,
        text: &str,
    ) -> Result<(), CommandError> {
        let live = self.live(project, session).ok_or_else(closed)?;
        if live.connection.is_closed() || !live.connection.is_ready() {
            return Err(closed());
        }
        if live.by_crew {
            return Err(error(
                ErrorCode::NotAllowed,
                "This agent works on a task of a run, so only the run gives it work. Your words were not sent.",
                "Change the task, or stop the run.",
            ));
        }
        live.connection.add(text)
    }

    /// The project of an open question. None when it is of no project.
    pub fn asked_in(&self, approval: &ApprovalId) -> Result<Option<ProjectId>, CommandError> {
        let of = self.books.asked(approval).ok_or_else(answered)?;
        let Some(session) = of.session else {
            return Ok(of.project);
        };
        let live = hold(&self.live);
        let live = live.get(&session).ok_or_else(answered)?;
        Ok(Some(live.project.clone()))
    }

    pub fn answer(&self, approval: &ApprovalId, decision: Decision) -> Result<(), CommandError> {
        let Question { session, by, .. } = self.books.asked(approval).ok_or_else(answered)?;
        if by == ApprovalAsker::Openform {
            return self
                .gate
                .answer(approval, decision)
                .map_err(|why| match why {
                    BadAnswer::NotWaiting => answered(),
                    BadAnswer::NotAChoice => error(
                        ErrorCode::Invalid,
                        "That was not one of the choices.",
                        "Choose one of the answers that are shown.",
                    ),
                });
        }
        let live = session.and_then(|session| hold(&self.live).get(&session).cloned());
        live.ok_or_else(answered)?
            .connection
            .answer(approval, decision)
    }

    /// Returns when nothing of the turn goes on.
    pub fn stop(&self, project: &ProjectId, session: &SessionId) -> Result<(), CommandError> {
        match self.live(project, session) {
            Some(live) => {
                self.asks.cancel(session.as_str());
                live.connection.stop()
            }
            None => Ok(()),
        }
    }

    /// To set once nothing is left of an earlier openform.
    pub fn swept(&self) -> &Arc<AtomicBool> {
        &self.swept
    }

    /// Whether a program may still write in the project's folder. An agent of a crew that
    /// is kept in its copy cannot.
    pub fn at_work(&self, project: &ProjectId) -> bool {
        !self.swept.load(Ordering::Acquire) || self.is_live(project)
    }

    /// The same for the programs of this openform alone.
    pub fn is_live(&self, project: &ProjectId) -> bool {
        let is_open = |live: &Arc<Live>| {
            live.project == *project && !live.apart && !live.connection.is_closed()
        };
        hold(&self.live).values().any(is_open)
    }

    /// Ends every agent of one project, and returns when nothing of them is left.
    pub fn close_project(&self, project: &ProjectId) {
        self.gate.close_project(project);
        self.books.close_project(project);
        self.leave(|live| live.project == *project);
        self.end_those(|live| live.project == *project);
    }

    /// Ends them all, and starts none after this.
    pub fn close(&self) {
        self.gate.close();
        self.setups.close();
        self.leave(|_| true);
        self.end_those(|_| true);
    }

    fn leave(&self, which: impl Fn(&Live) -> bool) {
        for live in hold(&self.live).values().filter(|live| which(live)) {
            live.leaving.store(true, Ordering::Release);
        }
    }

    /// All at the same time, because each can take some seconds.
    fn end(&self, all: Vec<(SessionId, Arc<Live>)>) {
        for (_, live) in &all {
            live.closing.store(true, Ordering::Release);
        }
        thread::scope(|scope| {
            for (_, live) in &all {
                scope.spawn(|| {
                    live.connection.close();
                    if let Some(watch) = hold(&live.watch).take() {
                        let _ = watch.join();
                    }
                });
            }
        });
        let mut now = hold(&self.live);
        for (session, old) in &all {
            // It may have been opened again meanwhile.
            if now.get(session).is_some_and(|live| Arc::ptr_eq(live, old)) {
                now.remove(session);
                self.books.close(session);
                self.asks.close(session.as_str());
                // It holds nothing that anybody needs again, and most have none.
                let _ = fs::remove_file(self.called(session));
            }
        }
    }

    fn live(&self, project: &ProjectId, session: &SessionId) -> Option<Arc<Live>> {
        let live = hold(&self.live);
        live.get(session).filter(|l| l.project == *project).cloned()
    }

    fn choices(&self) -> PathBuf {
        self.folder.join("choices.json")
    }

    /// Where openform's tool server notes the calls of a session, for a program that
    /// openform does not know.
    fn called(&self, session: &SessionId) -> PathBuf {
        self.note(session).with_extension("called")
    }

    fn note(&self, session: &SessionId) -> PathBuf {
        let name = format!("{}.json", session.as_str());
        self.folder.join("sessions").join(name)
    }
}

/// With one short prompt to its AI when `ask_ai`.
fn looked(
    start: Start,
    ask_ai: bool,
    again: bool,
    models: &models::Models,
    work: &setups::Work,
) -> Checked {
    let patience = ask_ai.then_some(Duration::from_secs(60));
    let opened = |agent: &Arc<Connection>| {
        let agent = Arc::downgrade(agent);
        work.stops_with(move || {
            if let Some(agent) = agent.upgrade() {
                agent.close();
            }
        });
    };
    let provider = start.provider.name();
    let found = setup::check(start, &[], patience, &opened);
    if let Some(listed) = &found.models {
        models.note(listed);
    }
    let checked: Checked = found.into();
    let worked = matches!(
        checked.state,
        ConnectionState::Ready | ConnectionState::Limited
    );
    if worked || !again {
        models.keep_worked(provider, worked);
    }
    checked
}

/// Tells the screen to read the connections again.
fn changed(histories: &Histories, source: Source, provider: Provider) {
    let provider = provider.name().into();
    let body = Body::ConnectionChanged(ConnectionChanged { provider });
    let told = Draft::new(source, jiff::Timestamp::now(), Context::default(), body);
    // When the history cannot be used, the user is told that already.
    let _ = histories.app().and_then(|app| app.add(vec![told]));
}

/// The others need a terminal.
fn can_sign_in(provider: Provider) -> bool {
    matches!(
        provider,
        Provider::Codex | Provider::Gemini | Provider::Grok
    )
}

/// `own_copy` is openform's download of the program, where that is the one in use. No
/// terminal knows it by its name.
fn facts(provider: Provider, own_copy: Option<&Path>) -> ConnectionFacts {
    let facts = provider.facts();
    let commands = |words: &str| match own_copy {
        Some(program) => {
            let start = if cfg!(windows) { "& " } else { "" };
            let name = provider.name();
            // On Windows with the same signs between all its folders.
            let program: PathBuf = program.components().collect();
            let whole = format!("`{start}\"{}\" ", program.display());
            words.replace(&format!("`{name} "), &whole)
        }
        None => words.into(),
    };
    ConnectionFacts {
        needs: facts.needs.into(),
        costs: facts.costs.into(),
        data: facts.data.into(),
        links: facts.links.iter().map(|&link| link.into()).collect(),
        at_start: format!("{IN_PROJECT}. {}", starts(provider)),
        terms_read: facts.terms_read.map(Into::into),
        asks_who_pays: choices::asks_who_pays(provider),
        plan_warning: facts.plan_warning.map(Into::into),
        takes_key: choices::takes_key(provider),
        keeps_key: keys::keeps(provider),
        crew_warning: match facts.crew {
            Crew::Yes => None,
            Crew::KeyUnlessAgreed(why) => Some(why.into()),
        },
        can_sign_in: can_sign_in(provider),
        sign_in: commands(facts.sign_in),
        can_sign_out: provider.has_own_folder(),
        sign_out: commands(facts.sign_out),
    }
}

fn save(note: &Path, kept: &impl Serialize) -> Result<(), CommandError> {
    let write = || -> io::Result<()> {
        let text = folder::json(kept).map_err(io::Error::other)?;
        files::make_folder(note.parent().unwrap_or(note))?;
        let draft = note.with_extension("new");
        files::write(&draft, &text)?;
        files::replace(&draft, note)
    };
    Ok(write().at(note)?)
}

fn word(access: Access) -> &'static str {
    match access {
        Access::Account => "plan",
        Access::Key => "key",
        Access::AsSetUp => "as_set_up",
    }
}

fn closed() -> CommandError {
    error(
        ErrorCode::NotFound,
        "This session is not open. Your request was not sent.",
        "Resume the session, then send your request again.",
    )
}

fn answered() -> CommandError {
    error(
        ErrorCode::NotFound,
        "Nobody is waiting for this answer any more.",
        "Nothing to do. If the agent still needs it, it asks again.",
    )
}
