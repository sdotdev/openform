//! The gate itself: questions, answers, and what a yes lets openform do.

use std::collections::HashMap;
use std::fmt;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Condvar, Mutex, MutexGuard, PoisonError, RwLock};

use openform_contracts::event::Context;
use openform_contracts::id::{ApprovalId, ProjectId, RunId};
use openform_contracts::kinds::{
    Action, ApprovalAsker, ApprovalClosed, ApprovalOutcome, ApprovalRequested, Body, Decision,
    ExactProgram, RunLimits,
};
use openform_contracts::stream::EVENT_LIMIT_BYTES;
use openform_processes::{Caps, Launcher, Program, Running, StartError};

use crate::copies::{Copies, Wide};
use crate::folder::Folder;
use crate::wanted::{Behind, Wanted, What, address, exact, fingerprint};

/// Room for the rest of the event around a question.
const AROUND: usize = 4 * 1024;

/// Where questions and answers are kept. The event history is one.
pub trait History: Send + Sync {
    /// Saves these events together, in order. The gate does nothing that it
    /// could not record first.
    fn save(&self, context: &Context, events: Vec<Body>) -> Result<(), String>;
}

/// Why something did not happen. It had no effect at all.
#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
pub enum Refused {
    #[error("the user said no")]
    ByTheUser,
    /// Nobody was asked, because the question could not be shown.
    #[error("openform refused it, because nobody could check it: {0}")]
    Unclear(String),
    #[error("the run ended, or openform closed, before anyone answered")]
    Withdrawn,
    #[error("openform could not record it, so it did not go on: {0}")]
    NotRecorded(String),
}

#[derive(Debug, thiserror::Error)]
pub enum NotAllowed {
    #[error(transparent)]
    Refused(Refused),
    /// openform tried to go further than the yes. That is a mistake in openform.
    #[error("the user's yes does not cover {0}")]
    NotCovered(String),
    #[error("the yes for {0} is over, because the work it was for has ended")]
    Over(String),
    #[error(transparent)]
    NotStarted(#[from] StartError),
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, thiserror::Error)]
pub enum BadAnswer {
    #[error("nobody is waiting for this answer any more")]
    NotWaiting,
    #[error("that was not one of the choices")]
    NotAChoice,
}

pub struct Gate {
    history: Arc<dyn History>,
    state: Mutex<State>,
    changed: Condvar,
    /// The user's setting is "Auto" (record 0055).
    starts_unasked: AtomicBool,
    chats_unasked: AtomicBool,
}

/// Whether a yes still counts. A new one does not.
#[derive(Debug, Clone, Default)]
pub(crate) struct Live(Arc<RwLock<bool>>);

impl Live {
    fn now() -> Self {
        Self(Arc::new(RwLock::new(true)))
    }

    /// Acts only while the yes counts, and keeps it from ending meanwhile.
    pub fn during<T>(&self, act: impl FnOnce() -> T) -> Option<T> {
        let live = self.0.read().unwrap_or_else(PoisonError::into_inner);
        live.then(act)
    }

    /// Waits for what is being done right now. After that nothing more happens.
    fn end(&self) {
        *self.0.write().unwrap_or_else(PoisonError::into_inner) = false;
    }
}

/// Lets another thread take back a question, and the yes to it. See
/// [`Gate::ask_agent`].
#[derive(Debug, Clone)]
pub struct Asking(pub(crate) Live);

impl Default for Asking {
    fn default() -> Self {
        Self(Live::now())
    }
}

impl Asking {
    fn is_over(&self) -> bool {
        self.0.during(|| ()).is_none()
    }
}

struct State {
    waiting: HashMap<ApprovalId, Waiting>,
    /// Every run that asked for something, also after its end.
    runs: HashMap<Run, OfRun>,
    /// For what belongs to no run.
    live: Live,
    closed: bool,
}

struct OfRun {
    allowed: Vec<Allowed>,
    copies: Copies,
    live: Live,
    ended: bool,
}

impl OfRun {
    fn covers(&self, what: &What) -> bool {
        self.allowed
            .iter()
            .any(|yes| yes.covers(what, &self.copies))
    }
}

impl State {
    fn of(&mut self, run: &Run) -> &mut OfRun {
        self.runs.entry(run.clone()).or_insert_with(|| OfRun {
            allowed: vec![],
            copies: Copies::default(),
            live: Live::now(),
            ended: false,
        })
    }

    /// What a yes would live by now, unless the run or openform ended.
    fn live(&mut self, run: Option<&Run>) -> Result<Live, Refused> {
        let live = match run {
            _ if self.closed => None,
            None => Some(self.live.clone()),
            Some(run) => Some(self.of(run))
                .filter(|r| !r.ended)
                .map(|r| r.live.clone()),
        };
        live.ok_or(Refused::Withdrawn)
    }
}

fn run_of(context: &Context) -> Option<Run> {
    let run = context.run_id.clone()?;
    Some((context.project_id.clone(), run))
}

/// Two projects can use the same run id, as after a copy.
type Run = (Option<ProjectId>, RunId);

struct Waiting {
    run: Option<Run>,
    choices: Vec<Decision>,
    answer: Option<Decision>,
    withdrawn: bool,
}

/// A yes for the rest of a run.
struct Allowed {
    limits: RunLimits,
    /// The yes was on these terms, which also name what a link leads to. When they
    /// have changed, the question is a new one.
    terms: Vec<String>,
    behind: Vec<Behind>,
    /// Then this counts and not the limits: it is for all agents of the run.
    wide: Option<Wide>,
    contents: Vec<(PathBuf, String)>,
    agent: Option<String>,
}

impl Gate {
    pub fn new(history: Arc<dyn History>) -> Self {
        Self {
            history,
            state: Mutex::new(State {
                waiting: HashMap::new(),
                runs: HashMap::new(),
                live: Live::now(),
                closed: false,
            }),
            changed: Condvar::new(),
            starts_unasked: AtomicBool::new(false),
            chats_unasked: AtomicBool::new(false),
        }
    }

    /// Whether a start of a connected agent is asked about. Until openform says
    /// otherwise it is, as for "Manual".
    pub fn ask_at_start(&self, asks: bool) {
        self.starts_unasked.store(!asks, Ordering::Relaxed);
    }

    /// The agent of a chat, which the user connected, starts unasked even then.
    /// The agents of a crew's run are still asked about.
    pub fn start_chats_unasked(&self, unasked: bool) {
        self.chats_unasked.store(unasked, Ordering::Relaxed);
    }

    pub(crate) fn chats_start_unasked(&self) -> bool {
        self.chats_unasked.load(Ordering::Relaxed)
    }

    pub(crate) fn asks_at_start(&self) -> bool {
        !self.starts_unasked.load(Ordering::Relaxed)
    }

    fn state(&self) -> MutexGuard<'_, State> {
        self.state.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// Fails when the run ended, or openform closed, or there is no run.
    pub(crate) fn in_run<T>(
        &self,
        context: &Context,
        act: impl FnOnce(&mut Copies) -> T,
    ) -> Result<T, Refused> {
        let run = run_of(context).ok_or(Refused::Withdrawn)?;
        let mut state = self.state();
        state.live(Some(&run))?;
        Ok(act(&mut state.of(&run).copies))
    }

    fn save(&self, context: &Context, events: Vec<Body>) -> Result<(), Refused> {
        self.history
            .save(context, events)
            .map_err(Refused::NotRecorded)
    }

    /// Asks the user, unless an earlier yes covers it, and waits for as long as
    /// it takes. Call it from a thread that may wait.
    pub fn ask(&self, context: &Context, wanted: Wanted) -> Result<Permit, Refused> {
        self.ask_unless(false, context, wanted)
    }

    /// For what the user just did by hand, such as connecting an agent. Nobody is
    /// asked, but it is recorded, and nothing happens when that fails.
    pub(crate) fn by_hand(&self, context: &Context, wanted: Wanted) -> Result<Permit, Refused> {
        self.ask_unless(true, context, wanted)
    }

    /// For a download the user has just pressed a button for, on a screen that
    /// showed every program, the size, the licence and every host. It is recorded
    /// like any other yes, and fits only that. Nothing else can be allowed this
    /// way, and what an agent wants is asked about with [`Gate::ask`].
    pub fn fetch_by_hand(&self, context: &Context, wanted: Wanted) -> Result<Permit, Refused> {
        if matches!(&wanted.what, Ok(what) if !matches!(what.action, Action::Install { .. })) {
            return Err(Refused::Unclear(
                "a button can only allow a download".into(),
            ));
        }
        self.by_hand(context, wanted)
    }

    /// For one text from one host that the user just pressed a button to read, such
    /// as the public list of agents. It is recorded, and fits that host alone.
    pub fn read_by_hand(&self, title: &str, host: (&str, u16)) -> Result<Permit, Refused> {
        self.by_hand(&Context::default(), Wanted::network(title, &[host]))
    }

    /// For the one device that the user just pressed a button for, which the button
    /// named. It is recorded, and fits that device alone.
    pub fn device_by_hand(
        &self,
        context: &Context,
        title: &str,
        device: &str,
    ) -> Result<Permit, Refused> {
        self.by_hand(context, Wanted::device(title, &[device]))
    }

    /// For the preview that the user just pressed Start for. Nobody is asked, also
    /// where it runs the project's own config: the press is the yes. It is
    /// recorded like any other.
    pub fn preview_by_hand(&self, context: &Context, wanted: Wanted) -> Result<Permit, Refused> {
        self.by_hand(context, wanted)
    }

    /// For building with an engine, at the user's own press. The yes to its
    /// download said that its programs are run later. This is recorded once for
    /// one piece of work, and allows only programs that are inside that folder.
    /// `first` is the one that is shown.
    pub fn engine_by_hand(
        &self,
        context: &Context,
        title: &str,
        engine: &Path,
        first: &Program,
    ) -> Result<EnginePermit, Refused> {
        let unclear = |why: std::io::Error| Refused::Unclear(why.to_string());
        let engine = std::fs::canonicalize(engine).map_err(unclear)?;
        if !std::fs::canonicalize(&first.path)
            .map_err(unclear)?
            .starts_with(&engine)
        {
            return Err(Refused::Unclear("it is not a program of the engine".into()));
        }
        let permit = self.by_hand(context, Wanted::run(title, first))?;
        Ok(EnginePermit { permit, engine })
    }

    fn ask_unless(
        &self,
        by_hand: bool,
        context: &Context,
        wanted: Wanted,
    ) -> Result<Permit, Refused> {
        let run = run_of(context);
        let asking = wanted.asking.clone();
        if asking.is_over() {
            return Err(Refused::Withdrawn);
        }
        self.state().live(run.as_ref())?;
        let approval_id = ApprovalId::new();
        let ready = wanted.ready();
        let mut request = ApprovalRequested {
            approval_id: approval_id.clone(),
            asked_by: ApprovalAsker::Openform,
            call: None,
            title: ready.title,
            details: ready.details,
            choices: vec![Decision::AllowOnce],
            for_run: None,
        };
        let (mut what, allows) = match (ready.what, ready.allows) {
            (Ok(what), Some(allows)) => (what, allows),
            (what, _) => {
                let why = what.err().unwrap_or_default();
                return Err(self.refuse(context, request, why));
            }
        };
        // A copy of another run is none here, and what cannot be shown is not offered.
        let is_copy = |wide: &Wide| self.in_run(context, |copies| copies.has(&wide.copy));
        let wide = ready
            .wide
            .filter(|_| what.wide.as_ref().map(is_copy) == Some(Ok(true)));
        what.wide = what.wide.filter(|_| wide.is_some());
        // Limits for a run cannot name the hosts of an install.
        if run.is_some() && what.hosts.is_empty() && !what.once && !by_hand {
            request.choices.push(Decision::AllowForRun);
            request.for_run = Some(RunLimits {
                allows: wide.unwrap_or(allows),
                times: None,
            });
        }
        request.choices.push(Decision::Refuse);
        let long = serde_json::to_vec(&request).map_or(usize::MAX, |json| json.len());
        if long > EVENT_LIMIT_BYTES - AROUND {
            return Err(self.refuse(context, request, "it is too long to show".into()));
        }

        let closed = |outcome, decision| {
            Body::ApprovalClosed(ApprovalClosed {
                approval_id: approval_id.clone(),
                asked_by: ApprovalAsker::Openform,
                outcome,
                decision,
                interrupted: false,
                by_rule: false,
            })
        };
        let covered = {
            let mut state = self.state();
            let live = state.live(run.as_ref())?;
            let covered = by_hand || run.as_ref().is_some_and(|run| state.of(run).covers(&what));
            if !covered {
                // Before the question is saved, because the answer can be quick.
                state.waiting.insert(
                    approval_id.clone(),
                    Waiting {
                        run: run.clone(),
                        choices: request.choices.clone(),
                        answer: None,
                        withdrawn: false,
                    },
                );
            }
            covered.then_some(live)
        };
        if let Some(live) = covered {
            // The history still shows every use of an earlier yes.
            let decision = (!by_hand).then_some(Decision::AllowForRun);
            let events = vec![
                Body::ApprovalRequested(request),
                closed(ApprovalOutcome::Allowed, decision),
            ];
            self.save(context, events)?;
            // The run may have ended meanwhile, or its project closed.
            live.during(|| ()).ok_or(Refused::Withdrawn)?;
            return Ok(Permit::new(what, live, asking));
        }

        if let Err(refused) = self.save(context, vec![Body::ApprovalRequested(request)]) {
            self.state().waiting.remove(&approval_id);
            return Err(refused);
        }
        let (decision, is_new) = match self.wait(&approval_id, &asking, run.as_ref(), &what) {
            Some((decision, is_new)) => (Some(decision), is_new),
            None => (None, false),
        };
        let outcome = match decision {
            None => ApprovalOutcome::Withdrawn,
            Some(Decision::AllowOnce | Decision::AllowForRun) => ApprovalOutcome::Allowed,
            // An answer has to be one of the choices, so this is a no.
            Some(Decision::Refuse | Decision::AllowForSession) => ApprovalOutcome::Refused,
        };
        let saved = self.save(context, vec![closed(outcome, decision)]);

        let mut state = self.state();
        let gone = state
            .waiting
            .remove(&approval_id)
            .is_none_or(|waiting| waiting.withdrawn)
            || asking.is_over();
        saved?;
        match outcome {
            ApprovalOutcome::Refused => return Err(Refused::ByTheUser),
            // It may also have ended while the answer was being saved.
            _ if gone => return Err(Refused::Withdrawn),
            _ => {}
        }
        let live = state.live(run.as_ref())?;
        if let (Some(Decision::AllowForRun), true, Some(run)) = (decision, is_new, run) {
            state.of(&run).allowed.push(Allowed {
                // The question went without the secrets in it. This is the whole.
                limits: RunLimits {
                    allows: what.action.clone(),
                    times: None,
                },
                terms: what.terms.clone(),
                behind: what.behind.clone(),
                wide: what.wide.clone(),
                contents: what.contents.clone(),
                agent: what.agent.clone(),
            });
            // It can answer other questions that are open.
            self.changed.notify_all();
        }
        Ok(Permit::new(what, live, asking))
    }

    /// Records what was refused without a question.
    fn refuse(&self, context: &Context, mut request: ApprovalRequested, why: String) -> Refused {
        let approval_id = request.approval_id.clone();
        // Whatever made it unclear is left out, and may be huge.
        request.details = Default::default();
        request.details.reason = Some(format!("openform refused this without asking: {why}"));
        request.choices = vec![Decision::Refuse];
        request.for_run = None;
        let events = vec![
            Body::ApprovalRequested(request),
            Body::ApprovalClosed(ApprovalClosed {
                approval_id,
                asked_by: ApprovalAsker::Openform,
                outcome: ApprovalOutcome::Refused,
                decision: None,
                interrupted: false,
                by_rule: false,
            }),
        ];
        match self.save(context, events) {
            Ok(()) => Refused::Unclear(why),
            Err(not_recorded) => not_recorded,
        }
    }

    /// The answer, and whether the user gave it to this question. A yes for the run
    /// that they gave to another one meanwhile counts here as well.
    fn wait(
        &self,
        id: &ApprovalId,
        asking: &Asking,
        run: Option<&Run>,
        what: &What,
    ) -> Option<(Decision, bool)> {
        let mut state = self.state();
        loop {
            if asking.is_over() {
                return None;
            }
            let covered = run.is_some_and(|run| state.of(run).covers(what));
            match state.waiting.get_mut(id) {
                Some(waiting) if waiting.withdrawn => return None,
                Some(Waiting {
                    answer: Some(answer),
                    ..
                }) => return Some((*answer, true)),
                Some(waiting) if covered => {
                    // A no would come too late now.
                    waiting.answer = Some(Decision::AllowForRun);
                    return Some((Decision::AllowForRun, false));
                }
                Some(_) => {}
                None => return None,
            }
            state = self
                .changed
                .wait(state)
                .unwrap_or_else(PoisonError::into_inner);
        }
    }

    /// The user's answer. The first one counts.
    pub fn answer(&self, id: &ApprovalId, decision: Decision) -> Result<(), BadAnswer> {
        let mut state = self.state();
        let waiting = state
            .waiting
            .get_mut(id)
            .filter(|w| w.answer.is_none() && !w.withdrawn)
            .ok_or(BadAnswer::NotWaiting)?;
        if !waiting.choices.contains(&decision) {
            return Err(BadAnswer::NotAChoice);
        }
        waiting.answer = Some(decision);
        self.changed.notify_all();
        Ok(())
    }

    /// Takes back one question, and the yes to it. When this returns, whatever it
    /// was for has either been started or never will be.
    pub fn withdraw(&self, asking: &Asking) {
        asking.0.end();
        // Whoever waits looks again. It holds this while it looks.
        let _state = self.state();
        self.changed.notify_all();
    }

    /// Ends every yes for this run, also one that is being used, and withdraws its
    /// open questions. Nothing more is allowed in it: work that goes on later is a
    /// new run. It waits for a start or a write that is happening right now.
    pub fn end_run(&self, project: Option<&ProjectId>, run: &RunId) {
        let run = (project.cloned(), run.clone());
        let mut state = self.state();
        let of = state.of(&run);
        of.allowed.clear();
        of.ended = true;
        let live = of.live.clone();
        for waiting in state.waiting.values_mut() {
            waiting.withdrawn |= waiting.run.as_ref() == Some(&run);
        }
        self.changed.notify_all();
        drop(state);
        live.end();
    }

    /// Ends every yes for the rest of a run that starts this agent. For when the user
    /// turned it off or chose anew who pays. End its agents first, because one that
    /// still waits for its answer could bring a new yes.
    pub fn forget_agent(&self, name: &str) {
        for of in self.state().runs.values_mut() {
            of.allowed.retain(|yes| yes.agent.as_deref() != Some(name));
        }
    }

    /// Ends every yes of this project's runs, and withdraws their open questions. For
    /// when the project closes. Its runs can go on later, and ask again.
    pub fn close_project(&self, project: &ProjectId) {
        let mut state = self.state();
        let is_its = |run: &Run| run.0.as_ref() == Some(project);
        let mut ended = vec![];
        for (_, of) in state.runs.iter_mut().filter(|(run, _)| is_its(run)) {
            of.allowed.clear();
            of.copies = Copies::default();
            ended.push(of.live.clone());
            if !of.ended {
                of.live = Live::now();
            }
        }
        for waiting in state.waiting.values_mut() {
            waiting.withdrawn |= waiting.run.as_ref().is_some_and(is_its);
        }
        self.changed.notify_all();
        drop(state);
        ended.iter().for_each(Live::end);
    }

    /// Ends every yes, withdraws every open question, and refuses new ones. For when
    /// openform closes.
    pub fn close(&self) {
        let mut state = self.state();
        state.closed = true;
        // They stay, so that ending one of them again also waits for what it does.
        let mut live: Vec<_> = state.runs.values().map(|of| of.live.clone()).collect();
        live.push(state.live.clone());
        for waiting in state.waiting.values_mut() {
            waiting.withdrawn = true;
        }
        self.changed.notify_all();
        drop(state);
        live.iter().for_each(Live::end);
    }
}

impl Allowed {
    fn covers(&self, what: &What, copies: &Copies) -> bool {
        let same = match (&self.wide, &what.wide) {
            (Some(yes), Some(wanted)) => yes.covers(wanted, copies),
            // The folder is no copy any more.
            (Some(_), None) => false,
            // The gate sets no number of times.
            (None, _) => self.limits.cover(&what.action, 0),
        };
        same && self.terms == what.terms
            && self.behind == what.behind
            && self.contents == what.contents
            && what.hosts.is_empty()
            && !what.once
    }
}

/// A yes from the user. It does what was asked, and nothing more, and ends with the
/// run at the latest.
///
/// Each command starts once. Folders, hosts and devices can be used until the
/// permit is dropped, because one piece of work needs many writes and connections.
/// So ask for one piece of work at a time, and drop it afterwards.
#[must_use = "nothing has happened yet"]
pub struct Permit {
    what: What,
    live: Live,
    asking: Asking,
}

/// A yes to run the programs of one engine for one piece of work. It ends with
/// the gate, as every yes does.
#[must_use = "nothing has happened yet"]
pub struct EnginePermit {
    permit: Permit,
    engine: PathBuf,
}

impl EnginePermit {
    /// Starts a program that is inside the engine's folder, behind any links,
    /// with its caps set before it runs.
    #[allow(clippy::disallowed_methods)]
    pub fn start_capped(
        &self,
        launcher: &Launcher,
        program: &Program,
        caps: Caps,
    ) -> Result<Running, NotAllowed> {
        let name = || program.path.display().to_string();
        let real =
            std::fs::canonicalize(&program.path).map_err(|_| NotAllowed::NotCovered(name()))?;
        if !program.path.is_absolute() || !real.starts_with(&self.engine) {
            return Err(NotAllowed::NotCovered(name()));
        }
        let start = || launcher.start_capped(program, caps);
        let over = || NotAllowed::Over(name());
        let start = || self.permit.asking.0.during(start);
        Ok(self
            .permit
            .live
            .during(start)
            .flatten()
            .ok_or_else(over)??)
    }
}

/// Without what was asked, because that can hold a key.
impl fmt::Debug for Permit {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("Permit")
    }
}

impl Permit {
    fn new(mut what: What, live: Live, asking: Asking) -> Self {
        for folder in &mut what.folders {
            folder.live = live.clone();
        }
        Self { what, live, asking }
    }

    /// Starts a program, once for each time it was asked for.
    #[allow(clippy::disallowed_methods)]
    pub fn start(&mut self, launcher: &Launcher, program: &Program) -> Result<Running, NotAllowed> {
        self.once(program, || launcher.start(program))
    }

    /// Starts a program that stays when openform ends, such as the user's own
    /// program with a file of theirs. Once, like [`Permit::start`].
    pub fn hand_over(&mut self, program: &Program) -> Result<(), NotAllowed> {
        self.once(program, || openform_processes::leave_running(program))
    }

    fn once<T>(
        &mut self,
        program: &Program,
        start: impl FnOnce() -> Result<T, StartError>,
    ) -> Result<T, NotAllowed> {
        let not_covered = || NotAllowed::NotCovered(program.path.display().to_string());
        // Looked at again, because a link can change while the user thinks.
        let (command, behind) = exact(program).map_err(|_| not_covered())?;
        let Action::RunCommand { commands } = &mut self.what.action else {
            return Err(not_covered());
        };
        let at = commands
            .iter()
            .zip(&self.what.behind)
            .position(|asked| asked == (&command, &behind))
            .ok_or_else(not_covered)?;
        // The user may have thought for long.
        let same = |(file, as_asked): &(PathBuf, String)| {
            fingerprint(file).is_ok_and(|contents| contents == *as_asked)
        };
        if !self.what.contents.iter().all(same) {
            return Err(not_covered());
        }
        let run = || {
            commands.remove(at);
            self.what.behind.remove(at);
            start()
        };
        let over = || NotAllowed::Over(program.path.display().to_string());
        let run = || self.asking.0.during(run);
        Ok(self.live.during(run).flatten().ok_or_else(over)??)
    }

    /// The folders that may be written in, in the order they were asked for. They go
    /// with the permit.
    pub fn folders(&self) -> &[Folder] {
        &self.what.folders
    }

    /// Call it before each connection, and again for each host that an answer
    /// points to. When a name leads to an address in the user's own network and the
    /// question did not say so, do not connect.
    pub fn host(&self, name: &str, port: u16) -> Result<(), NotAllowed> {
        let hosts = match &self.what.action {
            Action::UseNetwork { hosts } => hosts,
            _ => &self.what.hosts,
        };
        let yes = address(name, port).is_ok_and(|address| hosts.contains(&address));
        self.covered(yes, name)
    }

    pub fn device(&self, name: &str) -> Result<(), NotAllowed> {
        let yes = matches!(&self.what.action, Action::UseDevice { devices } if devices.iter().any(|d| d == name));
        self.covered(yes, name)
    }

    pub fn program(&self, program: &ExactProgram) -> Result<(), NotAllowed> {
        let yes =
            matches!(&self.what.action, Action::Install { programs } if programs.contains(program));
        self.covered(yes, &program.name)
    }

    fn covered(&self, yes: bool, name: &str) -> Result<(), NotAllowed> {
        if !yes {
            return Err(NotAllowed::NotCovered(name.to_owned()));
        }
        let over = || NotAllowed::Over(name.to_owned());
        self.live.during(|| ()).ok_or_else(over)
    }
}
