//! Where the agents' work and the gate's questions are written down.

use std::collections::HashMap;
use std::sync::{Arc, Mutex};

use openform_adapters::Record;
use openform_contracts::command::CommandError;
use openform_contracts::event::{Context, Draft, Source};
use openform_contracts::id::{ApprovalId, ProjectId, SessionId};
use openform_contracts::kinds::{
    ApprovalAsker, Body, ConnectionChanged, Problem, ProblemKind, ProblemReported,
};
use openform_contracts::stream::PreviewOf;

use super::models::Models;
use super::usage::Usages;
use crate::history::{HistoryError, Stream, Text, said};
use crate::hold;
use crate::recorder::Histories;

/// Hears every event of one session, after the history has it. It is called on the
/// session's own thread, so it must return at once, and never prompt or end the
/// session itself. Pieces of a reply on their way are not among them.
///
/// The context names the turn. The end of an earlier turn can come after the next
/// one was asked for, so whoever waits for an end compares the turns.
pub type Heard = Arc<dyn Fn(&Context, &Body) + Send + Sync>;

/// The histories that one session writes to.
#[derive(Clone)]
pub struct Book {
    pub project: Arc<Stream>,
    pub app: Arc<Stream>,
    pub heard: Option<Heard>,
}

impl Book {
    fn tell(&self, draft: &Draft) {
        if let Some(heard) = &self.heard {
            heard(&draft.context, &draft.body);
        }
    }
}

/// All of them, and who asked each open question.
pub struct Books {
    all: Mutex<HashMap<SessionId, Book>>,
    /// For what openform does in a project without an agent, such as a check.
    projects: Mutex<HashMap<ProjectId, Arc<Stream>>>,
    asked: Asked,
    histories: Arc<Histories>,
    source: Source,
    pub usage: Usages,
    pub models: Models,
}

type Asked = Arc<Mutex<HashMap<ApprovalId, Question>>>;

/// Who asked, and about what.
#[derive(Debug, Clone)]
pub struct Question {
    /// Absent when it is about no agent.
    pub session: Option<SessionId>,
    /// Absent when it is about no project either.
    pub project: Option<ProjectId>,
    pub by: ApprovalAsker,
}

impl Books {
    pub fn new(source: Source, histories: Arc<Histories>, models: Models) -> Self {
        Self {
            all: Mutex::default(),
            asked: Arc::default(),
            histories,
            source,
            projects: Mutex::default(),
            usage: Usages::default(),
            models,
        }
    }

    pub fn open(&self, session: &SessionId, book: Book) -> Arc<Pen> {
        hold(&self.all).insert(session.clone(), book.clone());
        Arc::new(Pen {
            book,
            asked: self.asked.clone(),
            source: self.source,
            usage: self.usage.clone(),
            models: self.models.clone(),
        })
    }

    pub fn close(&self, session: &SessionId) {
        hold(&self.all).remove(session);
        hold(&self.asked).retain(|_, of| of.session.as_ref() != Some(session));
    }

    /// From now on, questions about this project can be recorded without an agent.
    pub fn open_project(&self, project: &ProjectId, history: Arc<Stream>) {
        hold(&self.projects).insert(project.clone(), history);
    }

    pub fn close_project(&self, project: &ProjectId) {
        hold(&self.projects).remove(project);
    }

    /// Who asked it, while it is open.
    pub fn asked(&self, approval: &ApprovalId) -> Option<Question> {
        hold(&self.asked).get(approval).cloned()
    }
}

impl openform_gate::History for Books {
    fn save(&self, context: &Context, events: Vec<Body>) -> Result<(), String> {
        let mut listening = None;
        let stream = match (&context.session_id, &context.project_id) {
            (Some(session), _) => {
                let book = hold(&self.all).get(session).cloned();
                let book = book.ok_or("its session is closed")?;
                listening.insert(book).project.clone()
            }
            // What openform does for all projects, such as fetching an engine.
            (None, None) => self.histories.app().map_err(|why| why.to_string())?,
            (None, Some(project)) => {
                let history = hold(&self.projects).get(project).cloned();
                history.ok_or("its project is closed")?
            }
        };
        let drafts: Vec<_> = events
            .into_iter()
            .map(|body| Draft::new(self.source, jiff::Timestamp::now(), context.clone(), body))
            .collect();
        noted(&self.asked, &drafts, |drafts| stream.add_as_core(drafts))
            .map_err(|why| why.to_string())?;
        if let Some(book) = listening {
            drafts.iter().for_each(|draft| book.tell(draft));
        }
        Ok(())
    }
}

/// Writes for one session.
pub struct Pen {
    book: Book,
    asked: Asked,
    source: Source,
    usage: Usages,
    models: Models,
}

impl Pen {
    /// Tells the user of something that went wrong with the session.
    pub fn trouble(&self, context: &Context, message: String) {
        let problem = Problem {
            kind: ProblemKind::Other,
            message,
        };
        let body = Body::ProblemReported(ProblemReported {
            problem,
            retrying: false,
        });
        let draft = Draft::new(self.source, jiff::Timestamp::now(), context.clone(), body);
        // When the history cannot be used, the user is told that already.
        if self.book.project.add(vec![draft.clone()]).is_ok() {
            self.book.tell(&draft);
        }
    }
}

impl Record for Pen {
    fn said(&self, sessions: &[SessionId]) -> Option<String> {
        // Without it the agent only knows less, and the history says why itself.
        said(&self.book.project, sessions).ok().flatten()
    }

    fn add(&self, mut events: Vec<Draft>) -> Result<(), CommandError> {
        // The screen reads the connections again when a program's numbers or models changed.
        let news: Vec<_> = events
            .iter()
            .filter_map(|event| {
                let provider = match &event.body {
                    Body::UsageReported(report) if self.usage.note(report) => &report.provider,
                    Body::ModelsListed(report) if self.models.note(report) => &report.provider,
                    _ => return None,
                };
                let provider = provider.clone();
                let body = Body::ConnectionChanged(ConnectionChanged { provider });
                let now = jiff::Timestamp::now();
                Some(Draft::new(self.source, now, Context::default(), body))
            })
            .collect();
        events.extend(news);
        let mut events = events.into_iter().peekable();
        while let Some(first) = events.next() {
            let of_app = first.body.is_app_only();
            let mut together = vec![first];
            while let Some(next) = events.next_if(|e| e.body.is_app_only() == of_app) {
                together.push(next);
            }
            let Book { project, app, .. } = &self.book;
            let stream = if of_app { app } else { project };
            noted(&self.asked, &together, |events| stream.add(events))?;
            together.iter().for_each(|draft| self.book.tell(draft));
        }
        Ok(())
    }

    fn text(
        &self,
        source: Source,
        context: &Context,
        of: PreviewOf,
        block: &str,
        text: &str,
    ) -> Result<(), CommandError> {
        let text = Text {
            source,
            context: context.clone(),
            of,
            block: block.into(),
            text: text.into(),
        };
        match self.book.project.text(text) {
            // What a program still had to say after its turn changes nothing.
            Ok(()) | Err(HistoryError::TurnEnded) => Ok(()),
            Err(why) => Err(why.into()),
        }
    }
}

/// Saves the events, and keeps in mind which questions they open and close.
fn noted<T>(
    asked: &Asked,
    events: &[Draft],
    save: impl FnOnce(Vec<Draft>) -> Result<T, HistoryError>,
) -> Result<(), HistoryError> {
    // Before they are saved, because the screen hears of them then, and the answer
    // can be quick.
    for event in events {
        if let Body::ApprovalRequested(new) = &event.body {
            let who = Question {
                session: event.context.session_id.clone(),
                project: event.context.project_id.clone(),
                by: new.asked_by,
            };
            hold(asked).insert(new.approval_id.clone(), who);
        }
    }
    let saved = save(events.to_vec()).map(drop);
    // Nobody waits for one that was not saved, nor for one that is over.
    for event in events {
        match &event.body {
            Body::ApprovalRequested(new) if saved.is_err() => {
                hold(asked).remove(&new.approval_id);
            }
            Body::ApprovalClosed(closed) => {
                hold(asked).remove(&closed.approval_id);
            }
            _ => {}
        }
    }
    saved
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod tests {
    use openform_contracts::kinds::{ApprovalDetails, ApprovalRequested};

    use super::*;

    #[test]
    fn nobody_waits_for_a_question_that_was_not_saved() {
        let id = ApprovalId::new();
        let body = Body::ApprovalRequested(ApprovalRequested {
            approval_id: id.clone(),
            asked_by: ApprovalAsker::Openform,
            call: None,
            title: "Start".into(),
            details: ApprovalDetails::default(),
            choices: vec![],
            for_run: None,
        });
        let asks = [Draft::new(
            Source::Test,
            jiff::Timestamp::now(),
            Context::default(),
            body,
        )];
        let asked = Asked::default();
        noted(&asked, &asks, |_| Ok(())).unwrap();
        assert!(hold(&asked).contains_key(&id));
        let failed = |_| Err::<(), _>(HistoryError::ReadOnly);
        noted(&asked, &asks, failed).unwrap_err();
        assert!(hold(&asked).is_empty());
    }
}
