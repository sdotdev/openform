//! The bookkeeping of a turn, the same for every program: which tools run, which
//! questions are open, and how each of them ends.
//!
//! An agent's own word is only one part of the evidence. Whatever it says, every
//! tool ends and every question closes before the turn ends, and the turn ends
//! once.

use std::collections::{BTreeMap, BTreeSet};
use std::path::PathBuf;

use crate::ordinary::{Check, Why};
use openform_contracts::command::{CommandError, ErrorCode};
use openform_contracts::event::{ProviderKey, ProviderKeyParts};
use openform_contracts::id::ApprovalId;
use openform_contracts::kinds::{
    ApprovalAsker, ApprovalClosed, ApprovalDetails, ApprovalOutcome, ApprovalRequested, Body,
    Decision, FileChange, IgnoredReason, PlanStep, PlanUpdated, Problem, ProblemKind,
    ProblemReported, ProviderIgnored, ProviderUnknown, StepState, ToolEnded, ToolKind, ToolOutcome,
    ToolRenamed, ToolStarted, TurnEnded, TurnOutcome,
};
use openform_contracts::show::Show;
use openform_contracts::stream::PreviewOf;
use serde_json::Value as Json;

use crate::Output;
use crate::limits;

/// A program that sends rubbish could fill the history with complaints.
const DIFFERENT_PROBLEMS: usize = 50;

/// A tool as the program first tells of it.
pub struct NewTool {
    pub call: String,
    pub kind: ToolKind,
    pub label: String,
    /// The program was told to ask before it uses this one.
    pub must_ask: bool,
    /// The helper that took this step.
    pub agent: Option<String>,
}

/// How a program says that a tool ended.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Said {
    Completed,
    /// It did not run, because somebody or something said no.
    Declined,
    /// It went wrong. `ran` when there is proof that it had begun.
    Failed {
        ran: bool,
    },
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum About {
    /// Whether the tool may be used at all.
    Use,
    /// The network, while the tool runs. A no leaves the tool as it was, and a yes
    /// does not allow a tool that nobody has said yes to.
    Network,
    /// Trying once more with wider access, after the first try went wrong.
    Retry,
}

/// A question from the program.
pub struct Question {
    pub call: String,
    pub title: String,
    pub details: ApprovalDetails,
    pub about: About,
    /// Whether openform may say yes to it once by itself (record 0055).
    pub check: Check,
    /// Files that are not there yet and that a yes lets the agent make.
    pub makes: Vec<PathBuf>,
    /// The message to send for each choice that is offered.
    pub answers: Vec<(Decision, Json)>,
    /// The message that says nobody will answer. It must never allow anything.
    pub withdraw: Json,
}

struct Open {
    id: ApprovalId,
    question: Question,
    /// Its answer says whether the tool may run at all.
    decides: bool,
    /// The question, while the small model looks and nobody is shown it.
    held: Option<Body>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Asked {
    No,
    Waiting,
    Allowed,
    Refused,
    Withdrawn,
}

struct Tool {
    call: String,
    kind: ToolKind,
    label: String,
    must_ask: bool,
    /// About the last question that decides, because a tool can ask again.
    asked: Asked,
    /// It was allowed at least once, so it may have run in part.
    begun: bool,
    /// Only after the question was shown did the program say what it is for, so
    /// a yes does not cover that.
    uncovered: bool,
    /// It asked to try again with wider access and got no yes, so it cannot end
    /// well.
    no_retry: bool,
    /// The program says that it works on it.
    working: bool,
    /// What openform's own `show` was asked for.
    show: Option<Show>,
}

/// How much of the old text of changed files was taken out.
fn hidden(details: &ApprovalDetails) -> usize {
    let diffs = details
        .files
        .iter()
        .flatten()
        .filter_map(|f| f.diff.as_ref());
    diffs
        .map(|diff| diff.matches(limits::REMOVED).count())
        .sum()
}

pub struct Turn {
    provider: &'static str,
    /// The program decides by itself what it may do, so a tool may run without
    /// having asked openform. Record 0060.
    own_checks: bool,
    /// The program's own names for the session and the turn, where it has both.
    names: Option<(String, String)>,
    running: bool,
    stopping: bool,
    /// The last turn ended by Stop, so nothing should move any more.
    stopped: bool,
    /// Something ran while or after the turn was stopped.
    busy: bool,
    tools: Vec<Tool>,
    questions: Vec<Open>,
    /// Tools that ended in this turn, or in the last one when none runs.
    /// A name can be used again, so each has the number of its uses.
    finished: BTreeMap<String, u64>,
    before: BTreeMap<String, u64>,
    /// Kinds of tools that the user allowed for the whole session. The program
    /// remembers that itself, and does not ask for them any more.
    remembered: Vec<ToolKind>,
    /// What the agent made in this session, which it may take away again.
    pub(crate) made: BTreeSet<PathBuf>,
    /// What the last piece of text belonged to, and the number of its block.
    block: Option<(PreviewOf, String)>,
    blocks: u32,
    ignored: Vec<(String, IgnoredReason)>,
    unknown: BTreeSet<String>,
    problems: BTreeSet<String>,
    /// The program began a turn by itself, and was told to stop it.
    unwanted: bool,
    /// Tools of earlier turns that may still be at work. Their programs let them go on
    /// after a Stop.
    left: BTreeSet<String>,
    out: Vec<Output>,
}

impl Turn {
    pub(crate) fn new(provider: &'static str) -> Self {
        Self {
            provider,
            own_checks: false,
            names: None,
            running: false,
            stopping: false,
            stopped: false,
            busy: false,
            tools: vec![],
            questions: vec![],
            finished: BTreeMap::new(),
            before: BTreeMap::new(),
            made: BTreeSet::new(),
            remembered: vec![],
            block: None,
            blocks: 0,
            ignored: vec![],
            unknown: BTreeSet::new(),
            problems: BTreeSet::new(),
            unwanted: false,
            left: BTreeSet::new(),
            out: vec![],
        }
    }

    /// What is to be done, oldest first.
    pub fn take(&mut self) -> Vec<Output> {
        std::mem::take(&mut self.out)
    }

    pub(crate) fn push(&mut self, output: Output) {
        self.out.push(output);
    }

    /// The agent's list of steps, as Codex and the agents of ACP send it:
    /// each step with its words and "pending", "in progress" or "completed".
    pub(crate) fn plan(&mut self, steps: &serde_json::Value, words: &str) {
        let steps: Vec<_> = steps
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(|step| {
                let state = match step["status"].as_str().unwrap_or_default() {
                    "completed" => StepState::Done,
                    "inProgress" | "in_progress" => StepState::Now,
                    _ => StepState::Later,
                };
                let text = limits::label(step[words].as_str()?);
                Some(PlanStep { text, state })
            })
            .take(20)
            .collect();
        if self.running && !steps.is_empty() {
            self.event(Body::PlanUpdated(PlanUpdated { steps }));
        }
    }

    pub(crate) fn event(&mut self, body: Body) {
        self.out.push(Output::Event(body, None));
    }

    pub fn is_running(&self) -> bool {
        self.running
    }

    pub fn is_stopping(&self) -> bool {
        self.stopping
    }

    /// Whether the user is being asked something.
    pub fn is_asking(&self) -> bool {
        !self.questions.is_empty()
    }

    /// This tool goes on, although its turn ends or it is said to have ended.
    pub(crate) fn goes_on(&mut self, call: &str) {
        self.left.insert(call.into());
    }

    pub(crate) fn is_over(&mut self, call: &str) {
        self.left.remove(call);
    }

    /// Whether something of an earlier turn may still run.
    pub fn has_left(&self) -> bool {
        !self.left.is_empty()
    }

    /// Whether the program still has to stop a turn that it began by itself.
    pub fn is_unwanted(&self) -> bool {
        self.unwanted
    }

    pub(crate) fn unwanted(&mut self, unwanted: bool) {
        self.unwanted = unwanted;
    }

    /// Whether a tool may be at work, whatever the program says. After a Stop
    /// only the end of the program proves that it is not.
    pub fn is_busy(&self) -> bool {
        self.busy
    }

    pub(crate) fn begin(&mut self) {
        self.names = None;
        self.running = true;
        self.stopping = false;
        self.stopped = false;
        self.busy = false;
        self.before = std::mem::take(&mut self.finished);
        self.block = None;
        self.blocks = 0;
    }

    /// The program's own names, once they are known.
    pub(crate) fn named(&mut self, session: &str, turn: &str) {
        self.names = Some((session.into(), turn.into()));
    }

    fn key(&self, kind: &str, item: &str) -> Option<ProviderKey> {
        let (session, turn) = self.names.as_ref()?;
        ProviderKey::new(ProviderKeyParts {
            provider: self.provider,
            session,
            turn: Some(turn),
            kind,
            item: Some(item),
            position: self.finished.get(item).copied().unwrap_or(0),
        })
    }

    /// Notes a message that is passed over, once for each name and reason.
    pub(crate) fn ignore(&mut self, name: &str, reason: IgnoredReason) {
        let this = (name.to_owned(), reason);
        if self.ignored.len() < DIFFERENT_PROBLEMS && !self.ignored.contains(&this) {
            self.ignored.push(this);
            self.event(Body::ProviderIgnored(ProviderIgnored {
                provider: self.provider.into(),
                name: name.into(),
                reason,
            }));
        }
    }

    /// Shows a message that openform does not know, once for each name.
    pub(crate) fn own_checks(&mut self, yes: bool) {
        self.own_checks = yes;
    }

    pub(crate) fn unknown(&mut self, name: &str, details: Json) {
        let name = limits::label(&limits::clean(name));
        if self.unknown.len() < DIFFERENT_PROBLEMS && self.unknown.insert(name.clone()) {
            self.event(Body::ProviderUnknown(ProviderUnknown {
                provider: self.provider.into(),
                name,
                details: limits::unknown(details),
            }));
        }
    }

    /// Tells the user of trouble that does not end the turn, once for each.
    pub(crate) fn problem(&mut self, kind: ProblemKind, message: &str, retrying: bool) {
        let message = limits::words(&limits::clean(message));
        if self.problems.len() < DIFFERENT_PROBLEMS && self.problems.insert(message.clone()) {
            let problem = Problem { kind, message };
            self.event(Body::ProblemReported(ProblemReported { problem, retrying }));
        }
    }

    /// Tells the user of something each time that it happens.
    pub(crate) fn tell(&mut self, kind: ProblemKind, message: &str) {
        let message = limits::words(&limits::clean(message));
        let problem = Problem { kind, message };
        let retrying = false;
        self.event(Body::ProblemReported(ProblemReported { problem, retrying }));
    }

    /// `name` is the program's own name for the message it belongs to, if any.
    pub(crate) fn text(&mut self, of: PreviewOf, name: &str, text: &str) {
        if text.is_empty() {
            return;
        }
        if self
            .block
            .as_ref()
            .is_none_or(|b| (b.0, &*b.1) != (of, name))
        {
            self.block = Some((of, name.into()));
            self.blocks += 1;
        }
        self.out.push(Output::Text {
            of,
            block: self.blocks.to_string(),
            text: text.into(),
        });
    }

    fn find(&mut self, call: &str) -> Option<&mut Tool> {
        self.tools.iter_mut().find(|t| t.call == call)
    }

    /// The user said yes to it, so it may be at work.
    pub(crate) fn is_allowed(&self, call: &str) -> bool {
        let mut tools = self.tools.iter();
        tools.any(|t| t.call == call && t.asked == Asked::Allowed)
    }

    pub(crate) fn label(&self, call: &str) -> String {
        let tool = self.tools.iter().find(|t| t.call == call);
        tool.map_or(String::new(), |t| t.label.clone())
    }

    pub(crate) fn has_open(&self, call: &str) -> bool {
        self.tools.iter().any(|t| t.call == call)
    }

    /// Whether a tool comes up while no turn runs, and is none of the last one. Right
    /// after a Stop it still is, as nothing shows whose it is.
    pub(crate) fn is_new_outside(&self, call: &str) -> bool {
        let known = self.finished.contains_key(call) || self.before.contains_key(call);
        !self.running && !self.stopped && !known
    }

    /// Whether this tool belongs to the past, in which case it is noted and must
    /// be passed over. `new` when the message says that the tool starts.
    pub(crate) fn is_late(&mut self, name: &str, call: &str, new: bool) -> bool {
        let reason = if !self.running {
            IgnoredReason::OtherTurn
        } else if self.has_open(call) {
            return false;
        } else if !new && self.finished.contains_key(call) {
            IgnoredReason::AlreadyFinished
        } else if !new && self.before.contains_key(call) {
            IgnoredReason::OtherTurn
        } else {
            return false;
        };
        self.ignore(name, reason);
        true
    }

    /// Something of a turn that ended still moves. After a Stop that means that
    /// the program did not really stop.
    pub(crate) fn still_moves(&mut self) {
        if self.stopped && !self.running {
            self.stopped = false;
            self.out.push(Output::StillBusy);
        }
    }

    pub(crate) fn tool_started(&mut self, tool: NewTool) {
        // What is said after a tool is a new stretch of text.
        self.block = None;
        let label = limits::label(&tool.label);
        let key = self.key("tool.started", &tool.call);
        let body = Body::ToolStarted(ToolStarted {
            call: tool.call.clone(),
            tool: tool.kind,
            label: label.clone(),
            part_id: None,
            agent: tool.agent.as_deref().map(limits::label),
        });
        self.out.push(Output::Event(body, key));
        self.tools.push(Tool {
            call: tool.call,
            kind: tool.kind,
            label,
            must_ask: tool.must_ask,
            asked: Asked::No,
            begun: false,
            uncovered: false,
            no_retry: false,
            working: false,
            show: None,
        });
    }

    pub(crate) fn tool_renamed(&mut self, call: &str, label: &str) {
        let label = limits::label(label);
        let Some(tool) = self.find(call).filter(|t| t.label != label) else {
            return;
        };
        tool.label.clone_from(&label);
        self.event(Body::ToolRenamed(ToolRenamed {
            call: call.into(),
            label,
        }));
    }

    /// What it turns out to be.
    pub(crate) fn tool_is(&mut self, call: &str, kind: ToolKind, must_ask: bool) {
        if let Some(tool) = self.find(call) {
            tool.kind = kind;
            tool.must_ask = must_ask;
        }
    }

    /// The program now says something else about a tool than what the user was
    /// shown. Gives true when that ended the turn.
    pub(crate) fn changed(&mut self, call: &str) -> bool {
        match self.find(call).map(|t| t.asked) {
            Some(Asked::Waiting) => {
                self.replaced(call);
                if let Some(tool) = self.find(call) {
                    tool.asked = Asked::Refused;
                }
                let message = "The agent changed what it wants to do while it was asking, so openform refused it.";
                self.problem(ProblemKind::Protocol, message, false);
                false
            }
            Some(Asked::Allowed) => {
                self.breach(
                    call,
                    "did something else than what it had asked for",
                    "The answer was for what it showed before.",
                );
                true
            }
            _ => false,
        }
    }

    /// The program says more about a tool than the user was shown. Then it has to
    /// ask for that as well.
    pub(crate) fn uncovered(&mut self, call: &str) {
        if let Some(tool) = self.find(call) {
            match tool.asked {
                Asked::Waiting => tool.uncovered = true,
                Asked::Allowed => tool.asked = Asked::No,
                _ => {}
            }
        }
    }

    /// Withdraws what is being asked about a tool, because another question takes
    /// its place.
    pub(crate) fn replaced(&mut self, call: &str) {
        for reply in self.close_questions(Some(call)) {
            self.push(Output::Send(reply));
        }
    }

    /// Shows an open question again, because the program told more about it. The
    /// program is not answered, so it still waits. Gives false when none is open.
    pub(crate) fn show_again(
        &mut self,
        call: &str,
        title: String,
        details: ApprovalDetails,
    ) -> bool {
        let at = self
            .questions
            .iter()
            .position(|q| q.question.call == call && q.question.about == About::Use);
        let Some(at) = at else {
            return false;
        };
        let Open {
            id, question, held, ..
        } = self.questions.remove(at);
        self.show_held(held);
        self.closed(id, ApprovalOutcome::Withdrawn, None, false);
        self.asked(Question {
            title,
            details,
            check: Check::Ask(Why::Unsure),
            ..question
        });
        true
    }

    pub(crate) fn tool_works(&mut self, call: &str) {
        if let Some(tool) = self.find(call) {
            tool.working = true;
        }
    }

    /// Output is proof that a tool runs.
    pub(crate) fn tool_output(&mut self, call: &str, text: &str) {
        if text.is_empty() || !self.has_open(call) || self.ran(call) {
            return;
        }
        self.out.push(Output::Text {
            of: PreviewOf::ToolOutput,
            block: call.into(),
            text: text.into(),
        });
    }

    /// A tool ran for certain. Gives true when it had no right to, and then the
    /// turn is over.
    fn ran(&mut self, call: &str) -> bool {
        let remembered = self.remembered.clone();
        let (stopping, own_checks) = (self.stopping, self.own_checks);
        let Some(tool) = self.find(call) else {
            return false;
        };
        let free = (own_checks && !tool.begun) || !tool.must_ask || remembered.contains(&tool.kind);
        match tool.asked {
            Asked::Allowed => {}
            Asked::No if free => {}
            // The program is ended after this Stop in any case.
            Asked::Withdrawn | Asked::No if stopping => self.busy = true,
            Asked::No => {
                self.unasked(call);
                return true;
            }
            // Withdrawn without a Stop: the program closed its own question.
            Asked::Waiting | Asked::Refused | Asked::Withdrawn => {
                self.overstepped(call);
                return true;
            }
        }
        if stopping {
            self.busy = true;
        }
        false
    }

    /// Keeps what `show` was asked for until the tool ends.
    pub(crate) fn tool_shows(&mut self, call: &str, input: &Json) {
        // What does not fit the shape is not shown. The tool server says why.
        if let Some(tool) = self.find(call) {
            let asked = serde_json::from_value::<Show>(input.clone()).ok();
            tool.show = asked.filter(Show::in_range);
        }
    }

    pub(crate) fn tool_ended(
        &mut self,
        call: &str,
        said: Said,
        files: Option<Vec<FileChange>>,
        summary: Option<String>,
    ) {
        if matches!(said, Said::Completed | Said::Failed { ran: true }) && self.ran(call) {
            return;
        }
        // The first try went wrong, so this was another one. "Failed" can still be
        // about the first.
        let retried = self.find(call).is_some_and(|t| t.no_retry);
        if said == Said::Completed && retried && !self.stopping {
            return self.overstepped(call);
        }
        let Some(tool) = self.find(call) else {
            return;
        };
        let outcome = match (tool.asked, said) {
            (Asked::Refused, _) => ToolOutcome::Refused,
            (Asked::Waiting | Asked::Withdrawn, _) => ToolOutcome::Withdrawn,
            // After Stop some programs call a cut-off tool "completed", and
            // others "failed". Nobody knows how far it got.
            _ if self.stopping => ToolOutcome::Stopped,
            (_, Said::Completed) => ToolOutcome::Completed,
            // Nobody was asked, so it was the program itself that said no.
            (_, Said::Declined | Said::Failed { .. }) => ToolOutcome::Failed,
        };
        self.close_questions(Some(call));
        self.end_tool(call, outcome, files, summary);
    }

    fn end_tool(
        &mut self,
        call: &str,
        outcome: ToolOutcome,
        files: Option<Vec<FileChange>>,
        summary: Option<String>,
    ) {
        let show = self.find(call).and_then(|t| t.show.take());
        let show = show.filter(|_| outcome == ToolOutcome::Completed);
        self.tools.retain(|t| t.call != call);
        let key = self.key("tool.ended", call);
        *self.finished.entry(call.into()).or_default() += 1;
        let body = Body::ToolEnded(ToolEnded {
            call: call.into(),
            outcome,
            summary: summary.map(|s| limits::words(&s)),
            files: files.and_then(limits::files),
            interrupted: false,
            show,
        });
        self.out.push(Output::Event(body, key));
    }

    /// Says no to a question that nobody could answer well, and tells the user.
    /// `call` is the tool, if the question names one.
    pub(crate) fn refuse(&mut self, call: Option<&str>, no: Json, why: &str) {
        self.push(Output::Send(no));
        if let Some(tool) = call.and_then(|call| self.find(call)) {
            tool.asked = Asked::Refused;
        }
        let message = format!("The agent asked something that {why}. openform refused it.");
        self.problem(ProblemKind::Protocol, &message, false);
    }

    /// The program asks before it uses a tool. After Stop the question is turned
    /// down at once, and nobody is shown it.
    pub(crate) fn asked(&mut self, mut question: Question) {
        if self.stopping {
            return self.push(Output::Send(question.withdraw));
        }
        let same = |q: &&Open| q.question.withdraw["id"] == question.withdraw["id"];
        if let Some(open) = self.questions.iter().find(same) {
            // A yes to one would be a yes to the other.
            let call = open.question.call.clone();
            return self.end_agent(
                &call,
                "The agent asked two questions under one number, so an answer could have allowed the wrong one.",
            );
        }
        let Some(mut details) = limits::details(question.details.clone()) else {
            let why = "is too long to show whole, so nobody could check it";
            return self.refuse(Some(&question.call), question.withdraw, why);
        };
        // A key in the old text is hidden from the record, so it cannot be got back.
        if question.check == Check::Yes && hidden(&details) > hidden(&question.details) {
            question.check = Check::Ask(Why::Overwrites);
            crate::ordinary::explain(
                &mut details,
                question.details.summary.clone().unwrap_or_default(),
                &question.check,
            );
        }
        let id = ApprovalId::new();
        let asked = Body::ApprovalRequested(ApprovalRequested {
            approval_id: id.clone(),
            asked_by: ApprovalAsker::Agent,
            call: Some(question.call.clone()),
            title: limits::label(&question.title),
            details,
            choices: question.answers.iter().map(|(d, _)| *d).collect(),
            for_run: None,
        });
        let mut decides = true;
        if question.about == About::Use {
            // From here on this one says whether the tool may be used.
            let others = self.questions.iter_mut();
            for other in others.filter(|q| q.question.call == question.call) {
                other.decides &= other.question.about != About::Network;
            }
        }
        if let Some(tool) = self.find(&question.call) {
            decides = match question.about {
                About::Use => true,
                About::Network => tool.asked == Asked::No,
                About::Retry => tool.asked != Asked::Allowed,
            };
            tool.no_retry |= question.about == About::Retry;
            if decides {
                tool.asked = Asked::Waiting;
                tool.uncovered = false;
            }
        }
        // Never a wider yes: the network and a way out of a sandbox are the user's.
        let may_go = decides
            && question.about == About::Use
            && question
                .answers
                .iter()
                .any(|(d, _)| *d == Decision::AllowOnce);
        let goes = may_go && question.check == Check::Yes;
        let held = if may_go && question.check == Check::Judge {
            self.out.push(Output::Judge {
                approval: id.clone(),
                title: question.title.clone(),
                details: Box::new(question.details.clone()),
            });
            Some(asked)
        } else {
            self.event(asked);
            None
        };
        self.questions.push(Open {
            id: id.clone(),
            question,
            decides,
            held,
        });
        // Both are recorded, and then the program is told, as with a press.
        if goes {
            // It was just put there, so it is found.
            let _ = self.settle(&id, Decision::AllowOnce, true);
        }
    }

    /// The small model has looked at a question that was held back.
    pub fn judged(&mut self, approval: &ApprovalId, yes: bool) -> Vec<Output> {
        let open = self.questions.iter_mut().find(|q| q.id == *approval);
        // Else it was withdrawn meanwhile.
        if let Some(mut asked) = open.and_then(|q| q.held.take()) {
            if yes && let Body::ApprovalRequested(new) = &mut asked {
                // Nothing speaks against it, so the record says nothing of the kind.
                new.details.why_asked = None;
            }
            self.event(asked);
            if yes {
                let _ = self.settle(approval, Decision::AllowOnce, true);
            }
        }
        self.take()
    }

    fn show_held(&mut self, held: Option<Body>) {
        if let Some(asked) = held {
            self.event(asked);
        }
    }

    /// Answers a question. The answer is an event before it is sent, so that a
    /// crash in between cannot hide what was allowed.
    pub fn answer(
        &mut self,
        approval: &ApprovalId,
        decision: Decision,
    ) -> Result<Vec<Output>, CommandError> {
        self.settle(approval, decision, false)?;
        Ok(self.take())
    }

    fn settle(
        &mut self,
        approval: &ApprovalId,
        decision: Decision,
        by_rule: bool,
    ) -> Result<(), CommandError> {
        let at = self.questions.iter().position(|q| q.id == *approval);
        let Some(at) = at else {
            return Err(error(
                ErrorCode::NotFound,
                "That question is no longer open.",
                "Nothing was allowed. If the agent still needs it, it will ask again.",
            ));
        };
        let answers = &self.questions[at].question.answers;
        let Some((_, reply)) = answers.iter().find(|(d, _)| *d == decision) else {
            return Err(error(
                ErrorCode::Invalid,
                "The agent does not offer that choice.",
                "Pick one of the choices that it offers.",
            ));
        };
        let reply = reply.clone();
        // Nobody was shown it yet, so nobody can have pressed.
        if !by_rule && self.questions[at].held.is_some() {
            return Err(error(
                ErrorCode::NotFound,
                "That question is no longer open.",
                "Nothing was allowed. If the agent still needs it, it will ask again.",
            ));
        }
        if decision != Decision::Refuse {
            let makes = &self.questions[at].question.makes;
            self.made.extend(makes.iter().cloned());
        }
        let Open {
            question, decides, ..
        } = self.questions.remove(at);
        let (asked, outcome) = match decision {
            Decision::Refuse => (Asked::Refused, ApprovalOutcome::Refused),
            _ => (Asked::Allowed, ApprovalOutcome::Allowed),
        };
        if let Some(tool) = self.find(&question.call) {
            tool.begun |= asked == Asked::Allowed;
            if question.about == About::Retry {
                tool.no_retry = asked != Asked::Allowed;
            }
            if decides {
                tool.asked = asked;
            }
            if tool.asked == Asked::Allowed && tool.uncovered {
                tool.asked = Asked::No;
            }
            let kind = tool.kind;
            if decision == Decision::AllowForSession {
                self.remembered.push(kind);
            }
        }
        self.closed(approval.clone(), outcome, Some(decision), by_rule);
        self.push(Output::Send(reply));
        Ok(())
    }

    fn closed(
        &mut self,
        id: ApprovalId,
        outcome: ApprovalOutcome,
        decision: Option<Decision>,
        by_rule: bool,
    ) {
        self.event(Body::ApprovalClosed(ApprovalClosed {
            approval_id: id,
            asked_by: ApprovalAsker::Agent,
            outcome,
            decision,
            interrupted: false,
            by_rule,
        }));
    }

    /// Withdraws the questions about one tool, or all of them, and gives what to
    /// tell the program.
    fn close_questions(&mut self, call: Option<&str>) -> Vec<Json> {
        self.close_those(|question| call.is_none_or(|call| question.call == call))
    }

    fn close_those(&mut self, these: impl Fn(&Question) -> bool) -> Vec<Json> {
        let all = std::mem::take(&mut self.questions);
        let (close, keep) = all.into_iter().partition(|q| these(&q.question));
        self.questions = keep;
        let mut replies = vec![];
        for Open {
            id,
            question,
            decides,
            held,
        } in close
        {
            if let Some(tool) = self.find(&question.call).filter(|_| decides) {
                tool.asked = Asked::Withdrawn;
            }
            self.show_held(held);
            self.closed(id, ApprovalOutcome::Withdrawn, None, false);
            replies.push(question.withdraw);
        }
        replies
    }

    /// The program closed a question itself, because it moved on.
    pub(crate) fn withdrawn(&mut self, is: impl Fn(&Json) -> bool) {
        self.close_those(|question| is(&question.withdraw));
    }

    /// Begins a Stop: withdraws every question, and gives what to tell the
    /// program about them.
    pub(crate) fn stop(&mut self) -> Vec<Json> {
        self.stopping = true;
        let works = self.tools.iter().any(|t| t.begun || t.asked == Asked::No);
        self.busy = works || self.has_left();
        self.close_questions(None)
    }

    /// Ends the turn, whatever is still open. Gives what to tell the program
    /// about questions that nobody answered.
    pub(crate) fn end(&mut self, outcome: TurnOutcome, problem: Option<Problem>) -> Vec<Json> {
        if !self.running {
            return vec![];
        }
        // However it ends, it may leave out that a tool ran unasked.
        if let Some(call) = self.suspect().map(str::to_owned) {
            self.unasked(&call);
            return vec![];
        }
        self.finish(outcome, problem)
    }

    fn finish(&mut self, outcome: TurnOutcome, problem: Option<Problem>) -> Vec<Json> {
        if !self.running {
            return vec![];
        }
        // Whatever the program calls it, the user pressed Stop.
        let stopped = self.stopping;
        let outcome = if stopped {
            TurnOutcome::Stopped
        } else {
            outcome
        };
        let replies = self.close_questions(None);
        for tool in std::mem::take(&mut self.tools) {
            if tool.asked == Asked::Allowed {
                self.left.insert(tool.call.clone());
            }
            let outcome = match (tool.asked, outcome) {
                (Asked::Refused, _) => ToolOutcome::Refused,
                (Asked::Waiting | Asked::Withdrawn, _) => ToolOutcome::Withdrawn,
                (_, TurnOutcome::Stopped) => ToolOutcome::Stopped,
                _ => ToolOutcome::Failed,
            };
            self.end_tool(&tool.call, outcome, None, None);
        }
        self.running = false;
        self.stopping = false;
        self.stopped = outcome == TurnOutcome::Stopped;
        self.event(Body::TurnEnded(TurnEnded {
            outcome,
            // What a program says about being stopped is no news.
            problem: problem.filter(|_| !stopped).map(|p| Problem {
                kind: p.kind,
                message: limits::words(&p.message),
            }),
            interrupted: false,
        }));
        replies
    }

    /// The program is gone, so nothing in the turn can go on.
    pub fn gone(&mut self, problem: Option<Problem>) -> Vec<Output> {
        // There is nobody left to tell.
        let _ = self.finish(TurnOutcome::Failed, problem);
        self.stopped = false;
        self.take()
    }

    /// A tool that says it works, had to ask first and did not. Many programs say
    /// so just before they ask, so it only counts when no question follows.
    ///
    /// Nothing while any question is open, because a program may ask one by one.
    pub fn suspect(&self) -> Option<&str> {
        if self.stopping || !self.questions.is_empty() {
            return None;
        }
        self.tools
            .iter()
            .find(|t| {
                t.working
                    && (!self.own_checks || t.begun)
                    && t.must_ask
                    && t.asked == Asked::No
                    && !self.remembered.contains(&t.kind)
            })
            .map(|t| t.call.as_str())
    }

    /// A tool ran, or runs, without having asked.
    pub fn unasked(&mut self, call: &str) {
        self.breach(
            call,
            "did this without asking first",
            "An agent has to ask before it acts.",
        );
    }

    fn overstepped(&mut self, call: &str) {
        self.breach(
            call,
            "did this although nobody had allowed it",
            "It asked, and did not wait for a yes.",
        );
    }

    /// The program works although openform sent it no prompt. The user would pay for
    /// it and see nothing.
    pub(crate) fn unasked_turn(&mut self) {
        let problem = Problem {
            kind: ProblemKind::Other,
            message: "The agent began to work by itself, without a prompt from you. That uses your plan or your key, so openform has ended it. Check what it changed before you go on.".into(),
        };
        self.push(Output::EndProgram(problem.clone()));
        let _ = self.finish(TurnOutcome::Failed, Some(problem));
    }

    /// Something that belongs to no turn. After a Stop it means that the program did
    /// not really stop, and that is dealt with.
    pub(crate) fn outside(&mut self) {
        if self.stopped {
            self.still_moves();
        } else {
            self.unasked_turn();
        }
    }

    fn breach(&mut self, call: &str, what: &str, why: &str) {
        let label = self.label(call);
        self.end_agent(call, &format!("The agent {what}: {label}\n{why}"));
    }

    /// The program can no longer be believed. `call` is the tool that shows it.
    fn end_agent(&mut self, call: &str, why: &str) {
        let problem = Problem {
            kind: ProblemKind::Other,
            message: limits::words(&format!(
                "{why} openform has ended the agent. Check what it changed before you go on, and check the permission settings of its program."
            )),
        };
        self.push(Output::EndProgram(problem.clone()));
        self.close_questions(None);
        self.end_tool(call, ToolOutcome::Failed, None, None);
        let _ = self.finish(TurnOutcome::Failed, Some(problem));
    }
}

pub(crate) fn error(code: ErrorCode, message: &str, next_step: &str) -> CommandError {
    CommandError {
        code,
        message: message.into(),
        next_step: next_step.into(),
        conflicts: vec![],
    }
}
