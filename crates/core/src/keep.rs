//! Keeps an open project in Git as well: when a commit is made, of what, and what it
//! says. See decision 0039.
//!
//! One thread does all of it, so nobody who uses the project waits for more than they
//! want to.

mod list;
#[cfg(test)]
#[allow(clippy::disallowed_methods)]
mod tests;
mod words;

use std::cell::{OnceCell, RefCell};
use std::convert::Infallible;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Condvar, Mutex, PoisonError, Weak};
use std::time::{Duration, Instant};

use openform_contracts::command::{CommandError, ErrorCode};
use openform_contracts::git::{GitCommit, GitKept, GitLeftOut, GitNow, GitTrouble};
use openform_contracts::id::CommandId;
use openform_contracts::project::Notice;

use crate::copies::{self, Names};
use crate::error::ProjectError;
use crate::git::{GitError, How, Repository};
use crate::hold;
use crate::leave_out::{LeftOut, Why};
use crate::registry::Registry;

/// How long nothing changes before a commit is made.
const QUIET: Duration = Duration::from_secs(10 * 60);
/// When something was in the way that passes by itself.
const AGAIN: Duration = Duration::from_secs(60);
/// The longest between two tries, when it stays in the way.
const SELDOM: Duration = Duration::from_secs(60 * 60);
/// Far more than anyone types.
const MOST_WORDS: usize = 10_000;
/// How long closing, or the start of an agent, waits for a commit. What is not done by
/// then is given up, and the next one has it as well.
pub const PATIENCE: Duration = Duration::from_secs(2);
/// Somebody who pressed for one waits for it.
pub const LONG: Duration = Duration::from_secs(55);

/// Counts the saves of a project, so that a commit never holds half of one. It is odd
/// while files are put in place.
#[derive(Debug, Clone, Default)]
pub struct Saves(Arc<AtomicU64>);

pub struct Saving(Saves);

impl Saves {
    pub fn begin(&self) -> Saving {
        self.0.fetch_add(1, Ordering::AcqRel);
        Saving(self.clone())
    }

    /// Another number means that something was saved.
    pub fn count(&self) -> u64 {
        self.0.load(Ordering::Acquire)
    }
}

impl Drop for Saving {
    fn drop(&mut self) {
        self.0.0.fetch_add(1, Ordering::AcqRel);
    }
}

pub struct Keeper(Arc<Shared>);

/// For whoever waits without holding the project.
#[derive(Clone)]
pub struct Ask(Arc<Shared>);

/// Does nothing once the project is closed.
pub struct Heedful(Weak<Shared>);

impl Heedful {
    pub fn soon(&self) {
        if let Some(keeper) = self.0.upgrade() {
            keeper.soon();
        }
    }
}

struct Shared {
    root: PathBuf,
    /// Where it is written that the user pressed. What stands in the project itself can
    /// have been written by anyone.
    registry: Registry,
    saves: Saves,
    state: Mutex<State>,
    heard: Condvar,
    /// The project is closed, or somebody else changes it from here on, so what is being
    /// written must not count any more.
    over: AtomicBool,
    quiet: Duration,
}

#[derive(Default)]
struct State {
    project: String,
    /// How many were asked for, and how many of these are done.
    asked: u64,
    done: u64,
    /// The words of the user, when the next one is theirs.
    words: Option<Press>,
    /// The one that is being made is the user's.
    is_pressed: bool,
    due: Option<Instant>,
    closed: bool,
    left_out: Vec<LeftOut>,
    /// How many tries in a row found something in the way that passes by itself.
    in_the_way: u32,
    /// One was given up because it took too long. Until then nobody waits for another.
    is_slow_until: Option<Instant>,
    /// Of the last one.
    trouble: Option<Trouble>,
    /// What the user has not been told yet.
    untold: Option<Notice>,
}

#[derive(Debug, Clone, PartialEq)]
struct Press {
    words: String,
    /// The branch that they were shown.
    branch: Option<String>,
}

#[derive(Debug, Clone, PartialEq)]
struct Trouble {
    code: ErrorCode,
    message: String,
    next_step: String,
    /// It passes by itself.
    passes: bool,
}

impl Keeper {
    /// Begins to keep a project that is open for changes. What closing did not reach, and
    /// what changed while it was closed, goes in first.
    pub fn new(root: &Path, registry: Registry, project: &str, saves: Saves) -> Self {
        Self::with(root, registry, project, saves, QUIET)
    }

    fn with(root: &Path, registry: Registry, project: &str, saves: Saves, quiet: Duration) -> Self {
        let state = State {
            project: project.into(),
            asked: 1,
            ..State::default()
        };
        let shared = Arc::new(Shared {
            root: root.to_owned(),
            registry,
            saves,
            state: Mutex::new(state),
            heard: Condvar::new(),
            over: AtomicBool::new(false),
            quiet,
        });
        let works = shared.clone();
        let thread = std::thread::Builder::new().name("git".into());
        if let Err(why) = thread.spawn(move || works.work()) {
            let mut state = hold(&shared.state);
            state.closed = true;
            state.fail(Trouble::from(GitError::Disk {
                file: "Git".into(),
                why,
            }));
        }
        Self(shared)
    }

    pub fn asker(&self) -> Ask {
        Ask(self.0.clone())
    }

    /// Something in the project is different now.
    pub fn changed(&self, project: &str) {
        let mut state = hold(&self.0.state);
        project.clone_into(&mut state.project);
        state.due = Some(Instant::now() + self.0.quiet);
        self.0.heard.notify_all();
    }

    pub fn heedful(&self) -> Heedful {
        Heedful(Arc::downgrade(&self.0))
    }

    /// See [`Ask::now`].
    pub fn now(&self, patience: Duration) {
        self.asker().now(patience);
    }

    pub fn soon(&self) {
        self.0.soon();
    }

    /// Whether a commit comes when nothing more changes.
    #[cfg(test)]
    pub fn is_due(&self) -> bool {
        hold(&self.0.state).due.is_some()
    }

    pub fn untold(&self) -> Option<Notice> {
        hold(&self.0.state).untold.take()
    }
}

impl Drop for Keeper {
    fn drop(&mut self) {
        // Together, or the thread could begin one between the two.
        let mut state = hold(&self.0.state);
        state.closed = true;
        self.0.over.store(true, Ordering::Release);
        drop(state);
        self.0.heard.notify_all();
    }
}

impl Ask {
    /// Nobody who waits goes on while this is held.
    #[cfg(test)]
    pub fn stand_still(&self) -> impl Sized + '_ {
        hold(&self.0.state)
    }

    /// Makes a commit if the user wants them by themselves, and waits a moment for it.
    /// What is not done by then does not count.
    pub fn now(&self, patience: Duration) {
        let state = hold(&self.0.state);
        if state
            .is_slow_until
            .is_none_or(|until| until <= Instant::now())
        {
            drop(state);
            let _ = self.ask(None, patience);
        } else if !state.is_pressed {
            // Whoever asked goes on, and what is being made would hold a part of that.
            self.0.over.store(true, Ordering::Release);
        }
    }

    /// Makes a commit now, with the user's own words.
    pub fn save_state(&self, words: &str, branch: Option<&str>) -> Result<GitNow, CommandError> {
        let words = words.trim();
        if words.is_empty() {
            return Err(ProjectError::Invalid("a saved state needs a few words".into()).into());
        }
        if words.len() > MOST_WORDS {
            return Err(ProjectError::Invalid(
                "that is too long for a saved state. A few words are enough".into(),
            )
            .into());
        }
        let press = Press {
            words: words.into(),
            branch: branch.map(Into::into),
        };
        self.ask(Some(press), LONG)?;
        self.read()
    }

    /// Makes the repository, or says whether openform adds to it by itself.
    pub fn keep(&self, on: bool, name: Option<&str>) -> Result<GitNow, CommandError> {
        let mut repository = match Repository::find(&self.0.root)? {
            Some(found) if found.is_ours() => found,
            Some(_) => {
                return Err(GitError::Theirs.into());
            }
            None if on => Repository::make(&self.0.root)?,
            None => return self.read(),
        };
        let name = name.unwrap_or(repository.name()).to_owned();
        // The same one again while it is good, so that a commit that has begun is not
        // taken for one in a stranger's repository.
        let mark = match repository.mark() {
            Some(mark) if self.0.is_kept(&repository) => mark.to_owned(),
            _ => CommandId::new().to_string(),
        };
        repository.set(on, &name, &mark)?;
        let mark = on.then_some(&*mark);
        self.0.registry.keep_in_git(&self.0.root, mark)?;
        // Off, it makes none. But one that has begun is done before this returns.
        self.ask(None, LONG)?;
        self.read()
    }

    pub fn read(&self) -> Result<GitNow, CommandError> {
        let mut newest = None;
        let kept = match Repository::find(&self.0.root) {
            Ok(None) => GitKept::No,
            Err(why) => GitKept::Cannot {
                trouble: Trouble::from(why).told(),
            },
            Ok(Some(found)) => match found.newest() {
                Err(why) => GitKept::Cannot {
                    trouble: Trouble::from(why).told(),
                },
                Ok(at) => {
                    newest = at.map(|at| GitCommit {
                        id: at.id,
                        subject: at.subject,
                        at: jiff::Timestamp::from_second(at.seconds).unwrap_or_default(),
                    });
                    match found.is_ours() {
                        true => GitKept::ByOpenform {
                            on: found.is_on() && self.0.is_kept(&found),
                            name: found.name().into(),
                        },
                        false => GitKept::WhenAsked {
                            branch: found.short_branch()?,
                            above: found.above().map(|above| above.display().to_string()),
                        },
                    }
                }
            },
        };
        let state = hold(&self.0.state);
        let left_out = state.left_out.iter().map(|one| GitLeftOut {
            path: one.path.clone(),
            why: one.why.in_words().into(),
        });
        Ok(GitNow {
            kept,
            newest,
            left_out: left_out.collect(),
            trouble: state.trouble.as_ref().map(Trouble::told),
        })
    }

    fn ask(&self, words: Option<Press>, patience: Duration) -> Result<(), CommandError> {
        let until = Instant::now() + patience;
        let is_press = words.is_some();
        let mut state = hold(&self.0.state);
        if is_press && state.words.is_some() {
            // Two at once would leave the words of one behind.
            return Err(Trouble::from(GitError::Busy).into());
        }
        state.asked += 1;
        let mine = state.asked;
        if is_press {
            state.words = words;
        }
        self.0.heard.notify_all();
        while state.done < mine && !state.closed {
            let left = until.saturating_duration_since(Instant::now());
            if left.is_zero() {
                // Whoever asked goes on, and changes things. What the user pressed for
                // is not given up because somebody else has no time.
                if is_press {
                    state.words = None;
                }
                state.is_slow_until = Some(Instant::now() + AGAIN);
                if is_press || !state.is_pressed {
                    self.0.over.store(true, Ordering::Release);
                }
                return Err(Trouble::from(GitError::Slow).into());
            }
            let waited = self.0.heard.wait_timeout(state, left);
            state = waited.unwrap_or_else(PoisonError::into_inner).0;
        }
        match &state.trouble {
            Some(trouble) => Err(trouble.clone().into()),
            None if state.done < mine => Err(Trouble::from(GitError::Slow).into()),
            None => Ok(()),
        }
    }
}

impl Shared {
    /// Makes one without anybody waiting for it.
    fn soon(&self) {
        hold(&self.state).asked += 1;
        self.heard.notify_all();
    }

    fn work(&self) {
        let mut state = hold(&self.state);
        loop {
            let now = Instant::now();
            let is_due = state.due.is_some_and(|due| due <= now);
            if state.closed {
                return;
            }
            if state.asked == state.done && !is_due {
                let left = state.due.map(|due| due - now);
                state = match left {
                    Some(left) => {
                        let waited = self.heard.wait_timeout(state, left);
                        waited.unwrap_or_else(PoisonError::into_inner).0
                    }
                    None => self
                        .heard
                        .wait(state)
                        .unwrap_or_else(PoisonError::into_inner),
                };
                continue;
            }
            let (asked, words) = (state.asked, state.words.take());
            let project = state.project.clone();
            let shown = state.left_out.clone();
            state.is_pressed = words.is_some();
            state.due = None;
            self.over.store(false, Ordering::Release);
            drop(state);
            let made = self.make(&project, words.as_ref(), &shown);
            state = hold(&self.state);
            state.done = asked;
            state.is_pressed = false;
            if made.is_ok() {
                state.in_the_way = 0;
                state.is_slow_until = None;
            }
            match made {
                Ok(None) => state.trouble = None,
                Ok(Some(left_out)) => {
                    state.left_out = left_out;
                    state.trouble = None;
                }
                Err(why) => {
                    let trouble = Trouble::from(why);
                    if trouble.passes && words.is_none() {
                        // Each try can read a large file again.
                        let wait = AGAIN * 2u32.pow(state.in_the_way.min(10));
                        state.in_the_way += 1;
                        let next = Instant::now() + wait.min(SELDOM);
                        state.due.get_or_insert(next);
                    }
                    match words {
                        // Whoever pressed is told right away.
                        Some(_) => state.trouble = Some(trouble),
                        None => state.fail(trouble),
                    }
                }
            }
            self.heard.notify_all();
        }
    }

    fn is_kept(&self, repository: &Repository) -> bool {
        self.registry.is_kept_in_git(&self.root, repository.mark())
    }

    /// Makes one commit. Gives what was left out, or nothing when the user wants none.
    /// `shown` is what the user could see as left out until now.
    fn make(
        &self,
        project: &str,
        press: Option<&Press>,
        shown: &[LeftOut],
    ) -> Result<Option<Vec<LeftOut>>, GitError> {
        let found = Repository::find(&self.root);
        let repository = match found {
            Ok(Some(found)) if press.is_some() => found,
            Ok(Some(found)) if found.is_on() => {
                if !self.is_kept(&found) {
                    // Said once. After that the screen says that it is stopped.
                    let mark = || {
                        let now = Repository::find(&self.root).ok()??;
                        now.mark().map(str::to_owned)
                    };
                    let is_new = self.registry.leaves_git(&self.root, mark);
                    let is_new = is_new.unwrap_or(true);
                    return if is_new {
                        Err(GitError::Elsewhere)
                    } else {
                        Ok(None)
                    };
                }
                found
            }
            Err(why) if press.is_some() => return Err(why),
            Ok(None) if press.is_some() => return Err(GitError::None),
            // Whatever is there is not openform's to look after.
            _ => return Ok(None),
        };
        let mut tries = 0;
        loop {
            let before = self.saves.count();
            let is_still = || {
                before.is_multiple_of(2)
                    && self.saves.count() == before
                    && !self.over.load(Ordering::Acquire)
            };
            // Before anything was committed nothing was ignored.
            let ignored = match repository.newest()? {
                Some(_) => Some(repository.ignored()?),
                None => None,
            };
            // Whoever presses agrees to what they were told of, and to no more. An agent
            // could have changed the rules since.
            let agreed: &[LeftOut] = if press.is_some() { shown } else { &[] };
            let bad = |why: ProjectError| GitError::List(why.to_string());
            let list = list::list(&self.root, ignored.as_deref(), agreed).map_err(bad)?;
            let left_out = RefCell::new(list.left_out);
            let leave = |path: &str, why| {
                let path = path.to_owned();
                left_out.borrow_mut().push(LeftOut { path, why });
            };
            let shows_more = |path: &str| {
                let one = |l: &LeftOut| l.path == path && l.why == Why::ShowsMore;
                let may = agreed.iter().any(one);
                if !may {
                    leave(path, Why::ShowsMore);
                }
                may
            };
            // Read when the first copy is met, because there can be thousands of records.
            let names = OnceCell::new();
            let how = How {
                name: repository.name(),
                at: jiff::Timestamp::now(),
                message: &|changes| match press {
                    Some(press) => press.words.clone(),
                    None => words::message(project, changes),
                },
                branch: press.and_then(|press| press.branch.as_deref()),
                may_go_in: &|path, start, is_there| {
                    // openform's own copy of a file goes by a number. What counts is
                    // what the file is called.
                    if let Some(sha256) = copies::is_copy(path) {
                        let names = names.get_or_init(|| Names::of(&self.root));
                        let why = |name: &str| Ok(list.rules.why_not(name, start));
                        let Ok(why) = names.left_out::<Infallible>(path, sha256, why);
                        if why.iter().any(|one| one.why == Why::Unsure) {
                            // A commit has it already, so holding it back hides nothing.
                            if is_there {
                                return true;
                            }
                            for record in names.unread() {
                                leave(record, Why::Unread);
                            }
                        }
                        let may = why.is_empty();
                        left_out.borrow_mut().extend(why);
                        return may;
                    }
                    let is_secret = list::is_secret(path, start);
                    if is_secret {
                        leave(path, Why::LooksSecret);
                    }
                    !is_secret
                },
                shows_more: ignored.is_some().then_some(&shows_more),
                is_still: &is_still,
            };
            tries += 1;
            match repository.commit(&list.files, &how) {
                Err(GitError::Moved | GitError::Changed(_))
                    if tries < 3 && !self.over.load(Ordering::Acquire) => {}
                Err(why) => return Err(why),
                Ok(_) => return Ok(Some(list::tidy(left_out.into_inner()))),
            }
        }
    }
}

impl State {
    /// Says it once, and not at all when it passes by itself.
    fn fail(&mut self, trouble: Trouble) {
        if !trouble.passes && self.trouble.as_ref() != Some(&trouble) {
            self.untold = Some(Notice::NotInGit {
                why: trouble.message.clone(),
                next_step: trouble.next_step.clone(),
            });
        }
        self.trouble = Some(trouble);
    }
}

impl Trouble {
    fn told(&self) -> GitTrouble {
        GitTrouble {
            message: self.message.clone(),
            next_step: self.next_step.clone(),
        }
    }
}

impl From<GitError> for Trouble {
    fn from(why: GitError) -> Self {
        Self {
            code: why.code(),
            message: why.to_string(),
            next_step: why.next_step().into(),
            passes: matches!(
                why,
                GitError::Busy | GitError::Changed(_) | GitError::Moved | GitError::Slow
            ),
        }
    }
}

impl From<Trouble> for CommandError {
    fn from(why: Trouble) -> Self {
        Self {
            code: why.code,
            message: why.message,
            next_step: why.next_step,
            conflicts: vec![],
        }
    }
}

impl From<GitError> for CommandError {
    fn from(why: GitError) -> Self {
        Trouble::from(why).into()
    }
}
