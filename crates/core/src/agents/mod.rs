//! The agents that are at work now. It joins `openform-adapters`, which drives the
//! programs, to the open projects and their histories.
//!
//! One gate asks for all of them. Every agent ends with its project, and with
//! openform.

mod book;
mod choices;
#[cfg(test)]
mod tests;

use std::collections::HashMap;
use std::ffi::OsString;
use std::io;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::thread::{self, JoinHandle};
use std::{env, fs};

use openform_adapters::{Access, Connection, Disk, Limits, Open, Provider, Start};
use openform_contracts::command::{CommandError, ErrorCode};
use openform_contracts::event::{Context, Source};
use openform_contracts::id::{AgentId, ApprovalId, ProjectId, RunId, SessionId, TurnId};
use openform_contracts::kinds::{ApprovalAsker, Asker, Decision};
use openform_gate::{BadAnswer, Gate};
use openform_processes::Launcher;
use serde::{Deserialize, Serialize};

use crate::error::At as _;
use crate::history::Stream;
use crate::recorder::Histories;
use crate::{files, folder, hold, registry};
use book::{Book, Books};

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
    /// The project's folder at its last start.
    #[serde(default)]
    root: Option<PathBuf>,
    /// The program's own name for the session. Absent until it opened once.
    name: Option<String>,
}

struct Live {
    project: ProjectId,
    connection: Connection,
    /// Set before openform ends it, which is then no trouble to tell the user of.
    closing: AtomicBool,
    /// Waits for the session to open.
    watch: Mutex<Option<JoinHandle<()>>>,
}

/// Where things are on this computer.
pub struct Computer {
    pub path: OsString,
    pub home: PathBuf,
    pub supervisor: PathBuf,
}

impl Computer {
    pub fn this() -> Self {
        let openform = env::current_exe().unwrap_or_default();
        Self {
            path: env::var_os("PATH").unwrap_or_default(),
            home: env::home_dir().unwrap_or_default(),
            // It is beside openform. Windows needs none.
            supervisor: openform.with_file_name("openform-supervisor"),
        }
    }
}

pub struct Agents {
    folder: PathBuf,
    path: OsString,
    home: PathBuf,
    launcher: Launcher,
    gate: Arc<Gate>,
    books: Arc<Books>,
    live: Mutex<HashMap<SessionId, Arc<Live>>>,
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
    ) -> Self {
        let books = Arc::new(Books::new(source, histories));
        Self {
            folder: app_data.join("agents"),
            path: computer.path,
            home: computer.home,
            launcher: Launcher {
                supervisor: computer.supervisor,
                notes: app_data.join("running"),
            },
            gate: Arc::new(Gate::new(books.clone())),
            books,
            live: Mutex::default(),
            source,
            swept: Arc::default(),
        }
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
    ) -> Result<SessionId, CommandError> {
        let known = known(provider)?;
        let access = choices::access(&self.choices(), known, run.is_some())?;
        let kept = Kept {
            project: place.project.clone(),
            provider: provider.into(),
            access: word(access).into(),
            model,
            run,
            agent,
            root: Some(place.root.clone()),
            name: None,
        };
        let session = SessionId::new();
        self.open(place, known, access, session.clone(), kept)?;
        Ok(session)
    }

    /// Goes on with an earlier session, unless it is open. No prompt is sent again.
    pub fn resume(&self, place: Place, session: &SessionId) -> Result<(), CommandError> {
        let old = hold(&self.live).get(session).cloned();
        if let Some(old) = old {
            if !old.connection.is_closed() {
                return Ok(());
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
        let provider = known(&kept.provider)?;
        let access = choices::access(&self.choices(), provider, kept.run.is_some())?;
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
        self.open(place, provider, access, session.clone(), kept)
    }

    fn open(
        &self,
        place: Place,
        provider: Provider,
        access: Access,
        session: SessionId,
        kept: Kept,
    ) -> Result<(), CommandError> {
        let found = provider.installed(&self.path, &self.home)?;
        let folder = place.root.to_str().ok_or_else(|| {
            error(
                ErrorCode::Invalid,
                "The name of this project's folder has letters that an agent program cannot be told.",
                "Rename the folder, then try again.",
            )
        })?;
        let own = self.folder.join(provider.name());
        let note = self.note(&session);
        save(&note, &kept)?;
        let context = Context {
            project_id: Some(place.project.clone()),
            run_id: kept.run.clone(),
            agent_id: kept.agent.clone(),
            session_id: Some(session.clone()),
            ..Context::default()
        };
        let mut live = hold(&self.live);
        if live.contains_key(&session) {
            // Someone else was just as quick.
            return Ok(());
        }
        // Before the start, because the gate asks at once.
        let book = Book {
            project: place.history,
            app: place.app,
        };
        let record = self.books.open(&session, book);
        let start = Start {
            provider,
            gate: self.gate.clone(),
            launcher: self.launcher.clone(),
            program: provider.program(
                found.path,
                vec![],
                place.root.clone(),
                (&own, access),
                found.environment,
            ),
            own,
            open: Open {
                folder: folder.into(),
                model: kept.model.clone(),
                access,
                resume: kept.name.clone(),
            },
            context: context.clone(),
            source: self.source,
            record: record.clone(),
            files: Arc::new(Disk),
            limits: Limits::default(),
        };
        let connection = Connection::open(start).inspect_err(|_| self.books.close(&session))?;
        let agent = Arc::new(Live {
            project: place.project,
            connection,
            closing: AtomicBool::new(false),
            watch: Mutex::default(),
        });
        live.insert(session.clone(), agent.clone());
        drop(live);

        let watched = agent.clone();
        let watch = thread::Builder::new()
            .name("session".into())
            .spawn(move || {
                let told = match watched.connection.session() {
                    Ok(name) => {
                        let name = Some(name.to_owned());
                        save(&note, &Kept { name, ..kept }).err().map(|why| {
                            format!(
                                "openform cannot go on with this session after a restart. {}",
                                why.message
                            )
                        })
                    }
                    Err(_) if watched.closing.load(Ordering::Acquire) => None,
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

    /// Sends it, unless the session is not open now. Then nothing was sent.
    pub fn prompt(
        &self,
        project: &ProjectId,
        session: &SessionId,
        text: &str,
    ) -> Result<TurnId, CommandError> {
        let live = self.live(project, session).ok_or_else(closed)?;
        if live.connection.is_closed() {
            return Err(closed());
        }
        if !live.connection.is_ready() {
            // It would wait for the user's answer, for as long as that takes.
            return Err(error(
                ErrorCode::Invalid,
                "The agent is not ready yet. Your request was not sent.",
                "If openform asks whether it may start, answer that first. Then send your request again.",
            ));
        }
        live.connection.prompt(text, Asker::User)
    }

    /// The project of an open question. None when it is of no project.
    pub fn asked_in(&self, approval: &ApprovalId) -> Result<Option<ProjectId>, CommandError> {
        let (session, _) = self.books.asked(approval).ok_or_else(answered)?;
        let Some(session) = session else {
            return Ok(None);
        };
        let live = hold(&self.live);
        let live = live.get(&session).ok_or_else(answered)?;
        Ok(Some(live.project.clone()))
    }

    pub fn answer(&self, approval: &ApprovalId, decision: Decision) -> Result<(), CommandError> {
        let (session, by) = self.books.asked(approval).ok_or_else(answered)?;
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
            Some(live) => live.connection.stop(),
            None => Ok(()),
        }
    }

    /// To set once nothing is left of an earlier openform.
    pub fn swept(&self) -> &Arc<AtomicBool> {
        &self.swept
    }

    /// Whether a program may still write in the project's folder.
    pub fn at_work(&self, project: &ProjectId) -> bool {
        !self.swept.load(Ordering::Acquire) || self.is_live(project)
    }

    /// The same for the programs of this openform alone.
    pub fn is_live(&self, project: &ProjectId) -> bool {
        let is_open = |live: &Arc<Live>| live.project == *project && !live.connection.is_closed();
        hold(&self.live).values().any(is_open)
    }

    /// Ends every agent of one project, and returns when nothing of them is left.
    pub fn close_project(&self, project: &ProjectId) {
        let all = hold(&self.live)
            .iter()
            .filter(|(_, live)| live.project == *project)
            .map(|(session, live)| (session.clone(), live.clone()))
            .collect();
        self.end(all);
    }

    /// Ends them all, and starts none after this.
    pub fn close(&self) {
        self.gate.close();
        let all = hold(&self.live)
            .iter()
            .map(|(session, live)| (session.clone(), live.clone()))
            .collect();
        self.end(all);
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

    fn note(&self, session: &SessionId) -> PathBuf {
        let name = format!("{}.json", session.as_str());
        self.folder.join("sessions").join(name)
    }
}

fn save(note: &Path, kept: &Kept) -> Result<(), CommandError> {
    let write = || -> io::Result<()> {
        let text = folder::json(kept).map_err(io::Error::other)?;
        files::make_folder(note.parent().unwrap_or(note))?;
        let draft = note.with_extension("new");
        files::write(&draft, &text)?;
        files::replace(&draft, note)
    };
    Ok(write().at(note)?)
}

fn known(provider: &str) -> Result<Provider, CommandError> {
    Provider::named(provider).ok_or_else(|| {
        error(
            ErrorCode::NotSupported,
            "This version of openform does not know that agent program.",
            "Choose one from the list.",
        )
    })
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
