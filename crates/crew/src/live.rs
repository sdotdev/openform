//! The crews of the real app: the agents are sessions of openform's core, and checks run
//! as programs of their own. Each start of either goes through the one gate.

use std::io::Read;
use std::path::{Path, PathBuf};
use std::sync::mpsc::{Receiver, channel};
use std::sync::{Arc, Condvar, Mutex, MutexGuard, PoisonError, Weak};
use std::thread;
use std::time::{Duration, Instant};

use openform_adapters::{Access, Provider, clean};
use openform_contracts::command::{CommandError, ErrorCode};
use openform_contracts::event::{Context, Draft, Source};
use openform_contracts::id::{AgentId, ProjectId, RunId, SessionId, TurnId};
use openform_contracts::kinds::{AccountStatus, Body, Problem, ProblemKind, ProblemReported};
use openform_contracts::project::{Checker, Notice, PassCondition};
use openform_core::{Core, ProjectStore};
use openform_gate::{Asking, Wanted};
use openform_processes::{Environment, Rest, Running};

use crate::crew::Events;
use crate::error::CrewError;
use crate::runner::{Command, Heard, Pays, Program, Programs, Seat};
use crate::runs::{Openform, Runs, refused};
use crate::{Model, Paid};

/// How long to wait until a program says whose account it uses, once it is open.
const ACCOUNT: Duration = Duration::from_secs(30);
/// The longest that a check may run. A build of a big program takes some minutes.
const CHECK: Duration = Duration::from_secs(60 * 60);
/// The most that is kept of what a check wrote, in bytes.
const WROTE: usize = 2 * 1024;

/// Puts the crews beside the core, so that the screen can ask for a run. `data` is the
/// folder that the core was made with.
pub fn join(core: &Arc<Core>, data: PathBuf, source: Source) {
    core.join(runs(core, data, source));
}

pub(crate) fn runs(core: &Arc<Core>, data: PathBuf, source: Source) -> Arc<Runs> {
    let live = Arc::new(Live {
        // The core holds the crews, so they must not hold the core.
        core: Arc::downgrade(core),
        source,
    });
    Arc::new(Runs::new(data, source, live.clone(), live))
}

pub struct Live {
    pub core: Weak<Core>,
    pub source: Source,
}

impl Live {
    fn core(&self) -> Result<Held, CommandError> {
        held(&self.core)
    }
}

/// The core, for as long as one call takes. Closing it waits for the threads of the
/// crews, so none of those may be the one that lets go of it last.
struct Held(Option<Arc<Core>>);

fn held(core: &Weak<Core>) -> Result<Held, CommandError> {
    core.upgrade()
        .map(|core| Held(Some(core)))
        .ok_or_else(closed)
}

impl std::ops::Deref for Held {
    type Target = Core;

    fn deref(&self) -> &Core {
        // It is there until the drop.
        self.0.as_deref().unwrap_or_else(|| unreachable!())
    }
}

impl Drop for Held {
    fn drop(&mut self) {
        if let Some(core) = self.0.take().and_then(Arc::into_inner) {
            let _ = thread::Builder::new().spawn(move || drop(core));
        }
    }
}

impl Openform for Live {
    fn project(&self, id: &ProjectId, act: &mut dyn FnMut(&mut ProjectStore)) -> bool {
        self.core().is_ok_and(|core| core.with_project(id, act))
    }

    fn history(&self, id: &ProjectId) -> Result<Arc<dyn Events>, CommandError> {
        Ok(self.core()?.history_for_work(id)?)
    }

    fn command(
        &self,
        condition: &PassCondition,
        folder: &Path,
        context: Context,
    ) -> Result<Arc<dyn Command>, CommandError> {
        Ok(Arc::new(Check::new(
            self.core.clone(),
            condition,
            folder,
            context,
        )?))
    }

    fn problem(&self, id: &ProjectId, problem: CrewError) {
        let message = format!("{problem} {}", problem.next_step());
        let body = Body::ProblemReported(ProblemReported {
            problem: Problem {
                kind: ProblemKind::Other,
                message,
            },
            retrying: false,
        });
        let context = Context {
            project_id: Some(id.clone()),
            ..Context::default()
        };
        let told = Draft::new(self.source, jiff::Timestamp::now(), context, body);
        // When the history cannot be used, the core tells the user of that itself.
        let _ = self
            .core()
            .and_then(|core| core.history_for_work(id))
            .map(|history| history.add(vec![told]));
    }

    fn notices(&self, id: &ProjectId, notices: Vec<Notice>) {
        if let Ok(core) = self.core() {
            core.tell(id, notices);
        }
    }
}

// Agents ----------------------------------------------------------------------

impl Programs for Live {
    fn open(&self, seat: Seat, heard: Heard) -> Result<Arc<dyn Program>, CommandError> {
        let context = seat.context;
        let (Some(project), Some(run), Some(agent)) =
            (context.project_id, context.run_id, context.agent_id)
        else {
            return Err(refused(
                ErrorCode::Internal,
                "openform does not know whose agent this is.",
                "Report it, because it is a mistake in openform.",
            ));
        };
        let account = Arc::new(Account::default());
        let (hears, listens) = (account.clone(), heard);
        let access = access(&seat.model);
        let session = self.core()?.start_seat(
            &project,
            openform_core::Seat {
                provider: seat.model.provider.clone(),
                model: seat.model.name.clone(),
                access,
                folder: Some(seat.folder),
                at_once: seat.at_once,
                run,
                task: context.task_id,
                attempt: context.attempt_id,
                agent: agent.clone(),
            },
            Arc::new(move |context, body| {
                hears.hear(body);
                listens(context.turn_id.as_ref(), body);
            }),
        )?;
        Ok(Arc::new(Session {
            core: self.core.clone(),
            project,
            session,
            agent,
            provider: seat.model.provider,
            access,
            account,
        }))
    }

    fn knows(&self, provider: &str) -> bool {
        Provider::named(provider).is_some()
    }

    fn over(&self, project: &ProjectId, run: &RunId) {
        if let Ok(core) = self.core() {
            core.end_run(project, run);
        }
    }
}

/// What the user approved, in the words of the connections. They refuse the start when
/// the user has chosen something else for this program since.
fn access(model: &Model) -> Access {
    match model.paid {
        // Whether it is a plan, only the user knows.
        Paid::Key if model.provider == Provider::OpenCode.name() => Access::AsSetUp,
        Paid::Key => Access::Key,
        Paid::Plan => Access::Account,
    }
}

/// Whose account a program uses, as it said last.
#[derive(Default)]
struct Account(Mutex<Said>, Condvar);

#[derive(Default)]
struct Said {
    status: Option<AccountStatus>,
    over: bool,
}

impl Account {
    fn hear(&self, body: &Body) {
        let mut said = self.0.lock().unwrap_or_else(PoisonError::into_inner);
        match body {
            Body::AccountChanged(account) => said.status = Some(account.status),
            Body::ConnectionClosed(_) => said.over = true,
            _ => return,
        }
        self.1.notify_all();
    }

    /// Waits for the first word, but not for ever.
    fn wait(&self, longest: Duration) -> Option<AccountStatus> {
        let said = self.0.lock().unwrap_or_else(PoisonError::into_inner);
        let silent = |said: &mut Said| said.status.is_none() && !said.over;
        let (said, _) = self
            .1
            .wait_timeout_while(said, longest, silent)
            .unwrap_or_else(PoisonError::into_inner);
        said.status
    }

    fn now(&self) -> Option<AccountStatus> {
        self.wait(Duration::ZERO)
    }
}

struct Session {
    core: Weak<Core>,
    project: ProjectId,
    session: SessionId,
    agent: AgentId,
    provider: String,
    access: Access,
    account: Arc<Account>,
}

impl Program for Session {
    fn ready(&self) -> Result<Pays, CommandError> {
        let core = held(&self.core)?;
        core.wait_for_seat(&self.project, &self.session)?;
        // The others say it before they open, or have a folder of their own for each way
        // to pay.
        let claude = self.provider == Provider::Claude.name();
        let account = if claude {
            self.account.wait(ACCOUNT)
        } else {
            self.account.now()
        };
        pays(&self.provider, self.access, account)
    }

    fn prompt(&self, text: &str) -> Result<TurnId, CommandError> {
        let core = held(&self.core)?;
        core.prompt_seat(&self.project, &self.session, text, self.agent.clone())
    }

    fn close(&self) {
        // A core that is gone has ended them all.
        if let Ok(core) = held(&self.core) {
            core.end_session(&self.project, &self.session);
        }
    }
}

/// How the next prompt would be paid for. The connections end a program that they find
/// at something else than what was approved, and this is the second look.
fn pays(
    provider: &str,
    access: Access,
    account: Option<AccountStatus>,
) -> Result<Pays, CommandError> {
    let claude = provider == Provider::Claude.name();
    match (access, account) {
        (_, Some(AccountStatus::SignedOut)) => Err(refused(
            ErrorCode::NotAllowed,
            &format!("{provider} is not signed in."),
            "Sign in to it, then restart the task.",
        )),
        (Access::AsSetUp, _) => Ok(Pays::NotKnown),
        (Access::Key, _) => Ok(Pays::Key),
        (Access::Account, Some(AccountStatus::NotNeeded)) => Ok(Pays::Key),
        (Access::Account, None | Some(AccountStatus::NotReported)) if claude => Ok(Pays::NotKnown),
        (Access::Account, _) => Ok(Pays::Plan),
    }
}

// Checks ----------------------------------------------------------------------

/// The command of one condition, in the folder that was made for it. It is asked about,
/// started and waited for in [`Command::wait`].
pub(crate) struct Check {
    core: Weak<Core>,
    title: String,
    /// As the task names it.
    name: String,
    program: openform_processes::Program,
    context: Context,
    asking: Asking,
    state: Mutex<State>,
    pub(crate) longest: Duration,
}

#[derive(Default)]
struct State {
    closed: bool,
    running: Option<Arc<Running>>,
}

impl Check {
    pub(crate) fn new(
        core: Weak<Core>,
        condition: &PassCondition,
        folder: &Path,
        context: Context,
    ) -> Result<Self, CommandError> {
        let Checker::Command { program, arguments } = &condition.checked_by else {
            return Err(refused(
                ErrorCode::Invalid,
                "No command checks this.",
                "Look at the work yourself.",
            ));
        };
        let environment = Environment::clean();
        let path = find(program, folder).ok_or_else(|| {
            refused(
                ErrorCode::NotFound,
                &format!("openform did not find {program} on this computer."),
                "Install it, or change how this is checked.",
            )
        })?;
        Ok(Self {
            core,
            title: format!("Check \"{}\"", condition.text),
            name: program.clone(),
            program: openform_processes::Program {
                path,
                args: arguments.iter().map(Into::into).collect(),
                folder: folder.into(),
                environment,
            },
            context,
            asking: Asking::default(),
            state: Mutex::default(),
            longest: CHECK,
        })
    }

    fn state(&self) -> MutexGuard<'_, State> {
        self.state.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// Whether all that decides what this does is one file in the folder of the work, as
    /// far as anybody can tell. A program from elsewhere, such as `npm test`, looks up in
    /// the project what to do, and one that is given a file does what that file says.
    fn is_one_script(&self) -> bool {
        let (path, folder) = (&self.program.path, &self.program.folder);
        let real = |path: &Path| std::fs::canonicalize(path).ok();
        let inside = match (real(path), real(folder)) {
            (Some(path), Some(folder)) => path.starts_with(folder),
            _ => false,
        };
        let names_a_file = self.program.args.iter().any(|argument| {
            let text = argument.to_string_lossy();
            let value = text.split_once('=').map(|(_, value)| value.to_owned());
            [Some(text.into_owned()), value]
                .into_iter()
                .flatten()
                .any(|name| !name.is_empty() && folder.join(name).exists())
        });
        inside && !names_a_file
    }

    /// Starts it, unless it was closed or the user says no.
    fn start(&self) -> Result<(Arc<Running>, Receiver<Vec<u8>>), CommandError> {
        let core = held(&self.core)?;
        let project = self.context.project_id.as_ref().ok_or_else(closed)?;
        let mut why = "It shows whether the work of an agent is done.".to_owned();
        let wanted = Wanted::run(&self.title, &self.program).while_wanted(&self.asking);
        let wanted = if self.is_one_script() {
            why += " A yes for the run is for this file as it is now, and not for others that it starts.";
            wanted.with_these_contents()
        } else {
            wanted.only_once()
        };
        let wanted = wanted.because(&why);
        let mut permit = core.ask(project, &self.context, wanted)?;
        // Held, so that whoever closes it sees what runs.
        let mut state = self.state();
        if state.closed {
            return Err(closed());
        }
        let started = permit.start(core.launcher(), &self.program);
        let mut running = started.map_err(|why| {
            refused(
                ErrorCode::Internal,
                &format!("{} could not be started: {why}.", self.name),
                "Try it in a terminal, or change how this is checked.",
            )
        })?;
        running.close_input();
        let wrote = listen([
            running.stdout.take().map(|out| Box::new(out) as Out),
            running.stderr.take().map(|out| Box::new(out) as Out),
        ]);
        let running = Arc::new(running);
        state.running = Some(running.clone());
        Ok((running, wrote))
    }
}

impl Command for Check {
    fn wait(&self) -> Result<(bool, String), CommandError> {
        let (running, wrote) = self.start()?;
        let (over, still) = channel::<()>();
        let (longest, watched) = (self.longest, running.clone());
        let limit = thread::Builder::new()
            .name("crew-check-limit".into())
            .spawn(move || {
                let late =
                    still.recv_timeout(longest) == Err(std::sync::mpsc::RecvTimeoutError::Timeout);
                if late {
                    watched.stop();
                }
                late
            });
        let ended = running.wait();
        drop(over);
        let late = limit.is_ok_and(|limit| limit.join().unwrap_or(false));
        if self.state().closed {
            return Err(closed());
        }
        if let Rest::Left(ids) = &ended.rest {
            let ids: Vec<_> = ids.iter().map(ToString::to_string).collect();
            return Err(refused(
                ErrorCode::Internal,
                &format!(
                    "{} started something that openform could not end. Its process number is {}.",
                    self.name,
                    ids.join(", ")
                ),
                "End it in your system's task manager.",
            ));
        }
        if late {
            return Err(refused(
                ErrorCode::Internal,
                &format!(
                    "{} took longer than {} minutes, so openform ended it.",
                    self.name,
                    self.longest.as_secs() / 60
                ),
                "Try it in a terminal, or change how this is checked.",
            ));
        }
        let wrote = last_of(&wrote);
        let how = match ended.code {
            Some(0) => format!("{} ended well.", self.name),
            Some(code) => format!("{} ended with code {code}.", self.name),
            None => format!("{} was cut off.", self.name),
        };
        let evidence = if wrote.is_empty() {
            how
        } else {
            format!("{how} The last that it wrote:\n{wrote}")
        };
        Ok((ended.code == Some(0), evidence))
    }

    fn close(&self) {
        let running = {
            let mut state = self.state();
            state.closed = true;
            state.running.clone()
        };
        // Before it started, this takes the question back, and the yes to it.
        if let Ok(core) = held(&self.core) {
            core.gate().withdraw(&self.asking);
        }
        if let Some(running) = running {
            running.stop();
        }
    }
}

type Out = Box<dyn Read + Send>;

/// Reads all that a program writes, so that it never has to wait for that, and passes on
/// the end of each.
fn listen(outs: [Option<Out>; 2]) -> Receiver<Vec<u8>> {
    let (said, last) = channel();
    for mut out in outs.into_iter().flatten() {
        let said = said.clone();
        let read = move || {
            let (mut end, mut piece) = (Vec::new(), [0; 8 * 1024]);
            while let Ok(size @ 1..) = out.read(&mut piece) {
                end.extend_from_slice(&piece[..size]);
                if end.len() > 4 * WROTE {
                    // Twice that much, because the start can be the middle of a key.
                    end.drain(..end.len() - 2 * WROTE);
                }
            }
            let _ = said.send(end);
        };
        // Without a thread it is only not known what it wrote.
        let _ = thread::Builder::new()
            .name("crew-check-reads".into())
            .spawn(read);
    }
    last
}

/// The end of what a program wrote, as plain text. Something that it left behind can
/// hold its output open, so this does not wait for long.
fn last_of(wrote: &Receiver<Vec<u8>>) -> String {
    let until = Instant::now() + Duration::from_secs(2);
    let mut all = String::new();
    while let Ok(piece) = wrote.recv_timeout(until.saturating_duration_since(Instant::now())) {
        let piece = String::from_utf8_lossy(&piece);
        let plain = piece
            .chars()
            .filter(|c| !c.is_control() || matches!(c, '\n' | '\t'));
        let piece: String = plain.collect();
        // This is kept in the history, as what an agent's commands write is.
        let mut piece = clean(piece.trim());
        let mut from = piece.len().saturating_sub(WROTE);
        while !piece.is_char_boundary(from) {
            from += 1;
        }
        piece.drain(..from);
        if !piece.is_empty() {
            all += if all.is_empty() { "" } else { "\n" };
            all += &piece;
        }
    }
    all
}

/// Where this program is. A name with a folder in it, such as "tools/check", is a file
/// of the project, and any other one is looked for where a terminal would.
fn find(program: &str, folder: &Path) -> Option<PathBuf> {
    let named = Path::new(program);
    if named.is_absolute() {
        return named.is_file().then(|| named.into());
    }
    if named.components().count() > 1 {
        let file = folder.join(named);
        // Never out of the folder that was made for this check.
        let real = std::fs::canonicalize(&file).ok()?;
        let inside = real.starts_with(std::fs::canonicalize(folder).ok()?);
        return (inside && real.is_file()).then_some(file);
    }
    let mut names = vec![program.to_owned()];
    if cfg!(windows) && named.extension().is_none() {
        names = [".exe", ".cmd", ".bat"]
            .map(|end| format!("{program}{end}"))
            .into();
    }
    let names: Vec<&str> = names.iter().map(String::as_str).collect();
    let path = std::env::var_os("PATH").unwrap_or_default();
    let home = std::env::home_dir().unwrap_or_default();
    openform_adapters::find(&path, &home, &names, &[])
}

fn closed() -> CommandError {
    refused(ErrorCode::NotAllowed, "It was closed.", "Start it again.")
}

#[cfg(test)]
mod tests {
    use std::fs;
    use std::io::Cursor;

    use super::*;

    fn out(text: &[u8]) -> Option<Out> {
        Some(Box::new(Cursor::new(text.to_vec())))
    }

    #[test]
    fn the_end_of_what_a_check_wrote_is_kept_as_plain_text() {
        assert_eq!(last_of(&listen([out(b""), None])), "");
        let red = b"\x1b[31m2 tests failed\x1b[0m\r\n\x07";
        assert_eq!(last_of(&listen([out(red), None])), "[31m2 tests failed[0m");
        let mut long = "é".repeat(1024 * 1024).into_bytes();
        long.extend_from_slice(b"the end");
        let kept = last_of(&listen([out(&long), None]));
        assert!(kept.ends_with("éthe end"));
        assert!(kept.len() <= WROTE + 8, "{}", kept.len());
        // Made up, and joined here so that no scanner takes it for a leak.
        let key = ["sk", "proj", &"a1B2".repeat(8)].join("-");
        let kept = last_of(&listen([
            out(format!("the key {key} is wrong").as_bytes()),
            None,
        ]));
        assert_eq!(kept, "the key [removed] is wrong");
        // Also where the end that is kept begins inside of it.
        let mut long = "x".repeat(8 * WROTE);
        long += &format!(" password={}", "a1B2".repeat(400));
        long += &" y".repeat(WROTE / 2 - 100);
        let kept = last_of(&listen([out(long.as_bytes()), None]));
        assert!(!kept.contains("a1B2"), "{kept}");
        let both = last_of(&listen([out(b"one"), out(b"two")]));
        assert!(both == "one\ntwo" || both == "two\none", "{both}");
    }

    /// Something that a check left behind can hold its output open.
    #[test]
    fn nobody_waits_long_for_output_that_never_ends() {
        let (reads, _held) = std::io::pipe().unwrap();
        let begun = Instant::now();
        assert_eq!(last_of(&listen([Some(Box::new(reads)), None])), "");
        assert!(begun.elapsed() < Duration::from_secs(20));
    }

    #[test]
    fn a_program_is_found_on_the_path_or_inside_the_copy() {
        let temp = tempfile::tempdir().unwrap();
        let folder = temp.path().join("copy");
        fs::create_dir_all(folder.join("tools")).unwrap();
        fs::write(folder.join("tools/check"), "").unwrap();
        fs::write(folder.join("git"), "").unwrap();
        fs::write(temp.path().join("other"), "").unwrap();
        assert!(find("git", &folder).unwrap().starts_with("/") || cfg!(windows));
        // One in the copy is not taken for the one of the computer.
        assert_ne!(find("git", &folder), Some(folder.join("git")));
        assert_eq!(
            find("tools/check", &folder),
            Some(folder.join("tools/check"))
        );
        assert_eq!(find("./git", &folder), Some(folder.join("./git")));
        assert_eq!(find("tools/missing", &folder), None);
        assert_eq!(find("tools", &folder), None);
        assert_eq!(find("../other", &folder), None);
        assert_eq!(find("tools/../../other", &folder), None);
        #[cfg(unix)]
        {
            std::os::unix::fs::symlink("../../other", folder.join("tools/link")).unwrap();
            assert_eq!(find("tools/link", &folder), None);
        }
        assert_eq!(find("no-such-program-anywhere", &folder), None);
        assert_eq!(find("", &folder), None);
    }

    #[test]
    fn only_what_the_user_chose_is_taken_for_a_plan() {
        use AccountStatus::{NotNeeded, NotReported, SignedIn, SignedOut};
        let asked = |provider: &str, paid| {
            access(&Model {
                provider: provider.into(),
                name: None,
                paid,
            })
        };
        assert_eq!(asked("codex", Paid::Key), Access::Key);
        assert_eq!(asked("codex", Paid::Plan), Access::Account);
        assert_eq!(asked("opencode", Paid::Key), Access::AsSetUp);
        assert_eq!(asked("opencode", Paid::Plan), Access::Account);
        assert_eq!(
            pays("claude", Access::Account, Some(SignedIn)),
            Ok(Pays::Plan)
        );
        for silent in [None, Some(NotReported)] {
            assert_eq!(pays("claude", Access::Account, silent), Ok(Pays::NotKnown));
        }
        assert_eq!(pays("codex", Access::Account, None), Ok(Pays::Plan));
        assert_eq!(
            pays("codex", Access::Account, Some(NotNeeded)),
            Ok(Pays::Key)
        );
        assert_eq!(pays("codex", Access::Key, Some(SignedIn)), Ok(Pays::Key));
        assert_eq!(pays("opencode", Access::AsSetUp, None), Ok(Pays::NotKnown));
        for access in [Access::Account, Access::Key, Access::AsSetUp] {
            let error = pays("codex", access, Some(SignedOut)).unwrap_err();
            assert_eq!(error.code, ErrorCode::NotAllowed);
        }
    }
}
