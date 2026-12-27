//! The gate itself: questions, answers, and what a yes lets openform do.

use std::collections::HashMap;
use std::sync::{Arc, Condvar, Mutex, MutexGuard, PoisonError};

use openform_contracts::event::Context;
use openform_contracts::id::{ApprovalId, ProjectId, RunId};
use openform_contracts::kinds::{
    Action, ApprovalAsker, ApprovalClosed, ApprovalOutcome, ApprovalRequested, Body, Decision,
    ExactProgram, RunLimits,
};
use openform_contracts::stream::EVENT_LIMIT_BYTES;
use openform_processes::{Launcher, Program, Running, StartError};

use crate::folder::Folder;
use crate::wanted::{Behind, Wanted, What, exact, host};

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
}

#[derive(Default)]
struct State {
    waiting: HashMap<ApprovalId, Waiting>,
    allowed: HashMap<Run, Vec<Allowed>>,
    closed: bool,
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
}

impl Gate {
    pub fn new(history: Arc<dyn History>) -> Self {
        Self {
            history,
            state: Mutex::default(),
            changed: Condvar::new(),
        }
    }

    fn state(&self) -> MutexGuard<'_, State> {
        self.state.lock().unwrap_or_else(PoisonError::into_inner)
    }

    fn save(&self, context: &Context, events: Vec<Body>) -> Result<(), Refused> {
        self.history
            .save(context, events)
            .map_err(Refused::NotRecorded)
    }

    /// Asks the user, unless an earlier yes covers it, and waits for as long as
    /// it takes. Call it from a thread that may wait.
    pub fn ask(&self, context: &Context, wanted: Wanted) -> Result<Permit, Refused> {
        let run = context
            .run_id
            .clone()
            .map(|run| (context.project_id.clone(), run));
        let approval_id = ApprovalId::new();
        let mut request = ApprovalRequested {
            approval_id: approval_id.clone(),
            asked_by: ApprovalAsker::Openform,
            call: None,
            title: wanted.title.clone(),
            details: wanted.details(),
            choices: vec![Decision::AllowOnce],
            for_run: None,
        };
        let what = match wanted.what {
            Ok(what) => what,
            Err(why) => return Err(self.refuse(context, request, why)),
        };
        // Limits for a run cannot name the hosts of an install.
        if run.is_some() && what.hosts.is_empty() {
            request.choices.push(Decision::AllowForRun);
            request.for_run = Some(RunLimits {
                allows: what.action.clone(),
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
            })
        };
        let covered = {
            let mut state = self.state();
            if state.closed {
                return Err(Refused::Withdrawn);
            }
            let covered = run
                .as_ref()
                .and_then(|run| state.allowed.get(run))
                .is_some_and(|all| all.iter().any(|yes| yes.covers(&what)));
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
            covered
        };
        if covered {
            // The history still shows every use of an earlier yes.
            let events = vec![
                Body::ApprovalRequested(request),
                closed(ApprovalOutcome::Allowed, Some(Decision::AllowForRun)),
            ];
            self.save(context, events)?;
            return Ok(Permit { what });
        }

        let limits = request.for_run.clone();
        if let Err(refused) = self.save(context, vec![Body::ApprovalRequested(request)]) {
            self.state().waiting.remove(&approval_id);
            return Err(refused);
        }
        let decision = self.wait(&approval_id);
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
            .is_none_or(|waiting| waiting.withdrawn);
        saved?;
        match outcome {
            ApprovalOutcome::Refused => return Err(Refused::ByTheUser),
            // The run may also have ended while the answer was being saved.
            _ if gone => return Err(Refused::Withdrawn),
            _ => {}
        }
        if let (Some(Decision::AllowForRun), Some(run), Some(limits)) = (decision, run, limits) {
            state.allowed.entry(run).or_default().push(Allowed {
                limits,
                terms: what.terms.clone(),
                behind: what.behind.clone(),
            });
        }
        Ok(Permit { what })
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
            }),
        ];
        match self.save(context, events) {
            Ok(()) => Refused::Unclear(why),
            Err(not_recorded) => not_recorded,
        }
    }

    fn wait(&self, id: &ApprovalId) -> Option<Decision> {
        let mut state = self.state();
        loop {
            match state.waiting.get(id) {
                Some(waiting) if waiting.withdrawn => return None,
                Some(Waiting {
                    answer: Some(answer),
                    ..
                }) => return Some(*answer),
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

    /// Forgets every yes for this run, and withdraws its open questions.
    pub fn end_run(&self, project: Option<&ProjectId>, run: &RunId) {
        let run = (project.cloned(), run.clone());
        let mut state = self.state();
        state.allowed.remove(&run);
        for waiting in state.waiting.values_mut() {
            waiting.withdrawn |= waiting.run.as_ref() == Some(&run);
        }
        self.changed.notify_all();
    }

    /// Withdraws every open question, and refuses new ones. For when openform
    /// closes.
    pub fn close(&self) {
        let mut state = self.state();
        state.closed = true;
        state.allowed.clear();
        for waiting in state.waiting.values_mut() {
            waiting.withdrawn = true;
        }
        self.changed.notify_all();
    }
}

impl Allowed {
    fn covers(&self, what: &What) -> bool {
        // The gate sets no number of times.
        self.limits.cover(&what.action, 0)
            && self.terms == what.terms
            && self.behind == what.behind
            && what.hosts.is_empty()
    }
}

/// A yes from the user. It does what was asked, and nothing more.
#[derive(Debug)]
#[must_use = "nothing has happened yet"]
pub struct Permit {
    what: What,
}

impl Permit {
    /// Starts a program, once for each time it was asked for.
    #[allow(clippy::disallowed_methods)]
    pub fn start(&mut self, launcher: &Launcher, program: &Program) -> Result<Running, NotAllowed> {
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
        commands.remove(at);
        self.what.behind.remove(at);
        Ok(launcher.start(program)?)
    }

    /// The folders that may be written in, in the order they were asked for.
    pub fn folders(&self) -> &[Arc<Folder>] {
        &self.what.folders
    }

    /// Call it before each connection, and again for each host that an answer
    /// points to.
    pub fn host(&self, name: &str) -> Result<(), NotAllowed> {
        let hosts = match &self.what.action {
            Action::UseNetwork { hosts } => hosts,
            _ => &self.what.hosts,
        };
        covered(host(name).is_ok_and(|name| hosts.contains(&name)), name)
    }

    pub fn device(&self, name: &str) -> Result<(), NotAllowed> {
        let yes = matches!(&self.what.action, Action::UseDevice { devices } if devices.iter().any(|d| d == name));
        covered(yes, name)
    }

    pub fn program(&self, program: &ExactProgram) -> Result<(), NotAllowed> {
        let yes =
            matches!(&self.what.action, Action::Install { programs } if programs.contains(program));
        covered(yes, &program.name)
    }
}

fn covered(yes: bool, name: &str) -> Result<(), NotAllowed> {
    yes.then_some(())
        .ok_or_else(|| NotAllowed::NotCovered(name.to_owned()))
}
