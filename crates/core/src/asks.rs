//! How a question of openform's tool server reaches openform's window, and the
//! answer comes back (record 0035). The server is a child of the agent program,
//! so the two have no channel of their own.
//!
//! Each open session has a folder that only this user can open, with a long
//! random name that only its own server is told. The server puts its question
//! there. The window asks the core for the next one, answers it with openform's
//! own checks (record 0040) and the core puts the answer beside it. No port is
//! opened, and a question starts, changes and saves nothing.
//!
//! Each session also has a key of 32 random bytes, which only its server is
//! told, in its environment. Question and answer are sealed with it
//! (ChaCha20-Poly1305), so another session, or anything else that can list the
//! folders, can neither read them nor make one up. Which project is asked about
//! is known to openform, never taken from the question. An agent that reads
//! another server's environment gets past this.
//!
//! The window has one question at a time, the oldest first, and each session can
//! have one waiting.

use std::collections::{BTreeMap, HashSet, VecDeque};
use std::fs::File;
use std::io::{self, Read as _, Write as _};
use std::path::{Path, PathBuf};
use std::sync::{Mutex, MutexGuard, PoisonError};
use std::thread::sleep;
use std::time::{Duration, Instant};

use cap_fs_ext::{FollowSymlinks, OpenOptionsFollowExt as _};
use cap_std::ambient_authority;
use cap_std::fs::{Dir, OpenOptions};
use chacha20poly1305::aead::{Aead as _, Payload};
use chacha20poly1305::{ChaCha20Poly1305, KeyInit as _};
use openform_contracts::artifact::ArtifactVersion;
use openform_contracts::id::ArtifactId;
use openform_contracts::id::ProjectId;
use openform_contracts::project::Project;
use serde_json::{Value, json};
use sha2::{Digest as _, Sha256};

use crate::look;
use crate::older::Older;

/// A question with the code of a part in it is well below this.
const MOST_QUESTION: u64 = 64 * 1024;
/// An answer can hold a picture.
const MOST_ANSWER: u64 = 8 * 1024 * 1024;
/// What sealing adds: the number used once, and the tag.
const SEAL: u64 = 12 + 16;
/// How many files that could not be read an answer names.
const MOST_UNREAD: usize = 50;
const BETWEEN: Duration = Duration::from_millis(100);
/// After this the window is taken to have lost the question, as when its page
/// was loaded again.
const LOST: Duration = Duration::from_secs(300);

const QUESTION: &str = "question";
const ANSWER: &str = "answer";
/// Put in a folder before it is removed, which Windows may refuse for a moment.
const CLOSED: &str = "closed";

/// Why a question got no answer.
#[derive(Debug, PartialEq, Eq)]
pub enum Unanswered {
    /// Nobody took it: openform's window is closed.
    Closed,
    /// It was taken, and no answer came in time.
    TooLong,
    TooBig,
    /// The session has a question that nobody has taken yet.
    Busy,
    Failed,
}

/// The key of one session, as letters for its server's environment.
pub type Key = [u8; 32];

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

fn key_of(text: &str) -> Option<Key> {
    let mut key = Key::default();
    if text.len() != 64 || !text.is_ascii() {
        return None;
    }
    for (at, byte) in key.iter_mut().enumerate() {
        *byte = u8::from_str_radix(text.get(2 * at..2 * at + 2)?, 16).ok()?;
    }
    Some(key)
}

fn random<const N: usize>() -> io::Result<[u8; N]> {
    let mut bytes = [0; N];
    getrandom::fill(&mut bytes).map_err(io::Error::other)?;
    Ok(bytes)
}

/// `kind` says whether it is a question or an answer, so that neither passes as the other.
fn seal(key: &Key, kind: &str, value: &Value) -> io::Result<Vec<u8>> {
    let once: [u8; 12] = random()?;
    let text = value.to_string();
    let sealed = ChaCha20Poly1305::new(key.into())
        .encrypt(
            (&once).into(),
            Payload {
                msg: text.as_bytes(),
                aad: kind.as_bytes(),
            },
        )
        .map_err(|_| io::Error::other("could not seal"))?;
    Ok([once.as_slice(), &sealed].concat())
}

fn open_seal(key: &Key, kind: &str, bytes: &[u8]) -> Option<Value> {
    let (once, sealed) = bytes.split_first_chunk::<12>()?;
    let text = ChaCha20Poly1305::new(key.into())
        .decrypt(
            once.into(),
            Payload {
                msg: sealed,
                aad: kind.as_bytes(),
            },
        )
        .ok()?;
    serde_json::from_slice(&text).ok()
}

// The server's end -------------------------------------------------------------

/// Asks, and waits: `pickup` for openform to take the question, then `longest`
/// for its answer. `folder` and `key` are what openform told this server.
pub fn ask(
    folder: &Path,
    key: &str,
    question: &Value,
    pickup: Duration,
    longest: Duration,
) -> Result<Value, Unanswered> {
    let key = key_of(key).ok_or(Unanswered::Failed)?;
    // Opened anew each time and not held, so that openform can remove the folder.
    let dir = || {
        if folder.join(CLOSED).exists() {
            return Err(Unanswered::Closed);
        }
        Dir::open_ambient_dir(folder, ambient_authority()).map_err(|_| Unanswered::Closed)
    };
    let id = format!(
        "{}-{}",
        std::process::id(),
        jiff::Timestamp::now().as_nanosecond()
    );
    let said = json!({ "id": id, "question": question });
    let sealed = seal(&key, QUESTION, &said).map_err(|_| Unanswered::Failed)?;
    if sealed.len() as u64 > MOST_QUESTION {
        return Err(Unanswered::TooBig);
    }
    if dir()?.symlink_metadata(QUESTION).is_ok() {
        return Err(Unanswered::Busy);
    }
    put(&dir()?, QUESTION, &sealed).map_err(|_| Unanswered::Failed)?;
    let start = Instant::now();
    while dir()?.symlink_metadata(QUESTION).is_ok() {
        if start.elapsed() >= pickup {
            // Unless it was taken this very moment.
            if dir()?.remove_file(QUESTION).is_ok() {
                return Err(Unanswered::Closed);
            }
            break;
        }
        sleep(BETWEEN);
    }
    let start = Instant::now();
    let answer = format!("{ANSWER}-{id}");
    loop {
        if let Ok(bytes) = take(&dir()?, &answer, MOST_ANSWER + SEAL)
            && let Some(mut said) = open_seal(&key, ANSWER, &bytes)
            && said["id"] == id.as_str()
        {
            return Ok(said["reply"].take());
        }
        if start.elapsed() >= longest {
            return Err(Unanswered::TooLong);
        }
        sleep(BETWEEN);
    }
}

/// Written under another name first, so that it is never read half.
fn put(dir: &Dir, name: &str, bytes: &[u8]) -> io::Result<()> {
    let new = format!("{name}.{}.new", std::process::id());
    let _ = dir.remove_file(&new);
    let mut options = OpenOptions::new();
    // A link that is put there is not written through.
    options.write(true).create_new(true);
    dir.open_with(&new, &options)?.write_all(bytes)?;
    dir.rename(&new, dir, name)
}

/// Reads a file and removes it. No link is followed, and nothing waits.
fn take(dir: &Dir, name: &str, most: u64) -> io::Result<Vec<u8>> {
    let mut options = OpenOptions::new();
    options.read(true).follow(FollowSymlinks::No);
    // Opening a named pipe would wait for ever.
    #[cfg(unix)]
    cap_std::fs::OpenOptionsExt::custom_flags(
        &mut options,
        rustix::fs::OFlags::NONBLOCK.bits().cast_signed(),
    );
    let read = dir.open_with(name, &options).and_then(|file| {
        if !file.metadata()?.is_file() {
            return Err(io::Error::other("not a file"));
        }
        let mut bytes = Vec::new();
        file.take(most + 1).read_to_end(&mut bytes)?;
        if bytes.len() as u64 > most {
            return Err(io::Error::other("too large"));
        }
        Ok(bytes)
    });
    if !matches!(&read, Err(why) if why.kind() == io::ErrorKind::NotFound) {
        let _ = dir.remove_file(name);
    }
    read
}

// openform's end ---------------------------------------------------------------

/// A question for the window.
#[derive(Debug, serde::Serialize)]
pub struct Asked {
    /// For the answer.
    pub id: String,
    pub project_id: ProjectId,
    /// The records as the one who asks has them: an agent may work in a copy.
    pub project: Project,
    /// Versions of results that a simulation names and that are no longer the
    /// newest, from the same folder as the records.
    pub older: Vec<(ArtifactId, ArtifactVersion)>,
    pub question: Value,
    /// The agent works in a copy of the project.
    pub in_copy: bool,
}

/// What the window is told next.
#[derive(Debug, serde::Serialize)]
#[serde(untagged)]
pub enum Next {
    Question(Box<Asked>),
    /// Nobody waits for this one any more, so its check can end.
    Stop {
        stop: String,
    },
}

/// Where a session's server is told to ask.
pub struct Given {
    pub folder: PathBuf,
    pub key: String,
}

struct Mailbox {
    /// Held open, so that a folder put in its place is never written to. It goes
    /// before the folder does, which Windows asks for.
    dir: Dir,
    /// Removed with it.
    folder: tempfile::TempDir,
    key: Key,
    project: ProjectId,
    root: PathBuf,
    /// The agent works in a copy of the project, where the window saves nothing.
    copy: bool,
}

impl Mailbox {
    fn reply(&self, id: &str, reply: Value) {
        let said = json!({ "id": id, "reply": reply });
        let Ok(mut sealed) = seal(&self.key, ANSWER, &said) else {
            return;
        };
        if sealed.len() as u64 > MOST_ANSWER + SEAL {
            let reply = problem("The answer is too long to pass on. Ask about less at once.");
            let Ok(short) = seal(&self.key, ANSWER, &json!({ "id": id, "reply": reply })) else {
                return;
            };
            sealed = short;
        }
        // The server says that no answer came when this fails.
        let _ = put(&self.dir, &format!("{ANSWER}-{id}"), &sealed);
    }
}

fn problem(why: &str) -> Value {
    json!({ "problem": why, "not_checked": ["Nothing was checked."] })
}

struct Question {
    session: String,
    id: String,
    question: Value,
}

struct Handed {
    session: String,
    id: String,
    at: Instant,
    /// Which state of the files it is about, and what of them was not read.
    state: String,
    unread: Vec<String>,
}

impl Handed {
    fn name(&self) -> String {
        format!("{}/{}", self.session, self.id)
    }
}

#[derive(Default)]
struct Waiting {
    boxes: BTreeMap<String, Mailbox>,
    queue: VecDeque<Question>,
    handed: Option<Handed>,
    stops: Vec<String>,
}

impl Waiting {
    /// Takes the new questions, at most one of each session at a time.
    fn collect(&mut self) {
        for (session, mailbox) in &self.boxes {
            let busy = self.queue.iter().any(|q| q.session == *session)
                || self.handed.as_ref().is_some_and(|h| h.session == *session);
            if busy {
                continue;
            }
            let said = take(&mailbox.dir, QUESTION, MOST_QUESTION)
                .ok()
                .and_then(|bytes| open_seal(&mailbox.key, QUESTION, &bytes));
            let Some(mut said) = said else { continue };
            let Some(id) = said["id"].as_str().filter(|id| plain(id)) else {
                continue;
            };
            self.queue.push_back(Question {
                session: session.clone(),
                id: id.to_owned(),
                question: said["question"].take(),
            });
        }
    }

    fn cancel(&mut self, session: &str) {
        let Some(mailbox) = self.boxes.get(session) else {
            return;
        };
        let why = "The turn was stopped, so this was not checked.";
        // Also one that nobody has collected yet.
        let _ = mailbox.dir.remove_file(QUESTION);
        for waits in self.queue.iter().filter(|q| q.session == session) {
            mailbox.reply(&waits.id, problem(why));
        }
        self.queue.retain(|q| q.session != session);
        if let Some(handed) = self.handed.take_if(|h| h.session == session) {
            mailbox.reply(&handed.id, problem(why));
            self.stops.push(handed.name());
        }
    }
}

/// An id becomes part of a file's name.
fn plain(id: &str) -> bool {
    id.len() <= 100 && id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
}

/// The folders of the sessions that are open.
pub struct Asks {
    /// This start's own folder.
    folder: PathBuf,
    waiting: Mutex<Waiting>,
    /// Held for as long as this openform runs, so that no other removes its folder.
    _lock: Option<File>,
}

impl Asks {
    pub fn new(folder: PathBuf) -> Self {
        sweep(&folder);
        let own = folder.join(hex(&random::<8>().unwrap_or_default()));
        let lock = std::fs::create_dir_all(&own)
            .and_then(|()| File::create(own.join("lock")))
            .and_then(|file| {
                file.lock()?;
                Ok(file)
            });
        Self {
            folder: own,
            waiting: Mutex::default(),
            _lock: lock.ok(),
        }
    }

    fn waiting(&self) -> MutexGuard<'_, Waiting> {
        self.waiting.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// A folder and a key for one session, whose agent works in `root`.
    pub fn open(&self, session: &str, project: ProjectId, root: &Path) -> io::Result<Given> {
        std::fs::create_dir_all(&self.folder)?;
        let mut builder = tempfile::Builder::new();
        builder.prefix("").rand_bytes(32);
        #[cfg(unix)]
        builder.permissions(std::os::unix::fs::PermissionsExt::from_mode(0o700));
        let folder = builder.tempdir_in(&self.folder)?;
        let path = folder.path().to_owned();
        let key: Key = random()?;
        let mailbox = Mailbox {
            dir: Dir::open_ambient_dir(&path, ambient_authority())?,
            folder,
            key,
            project,
            root: root.to_owned(),
            copy: false,
        };
        self.close(session);
        self.waiting().boxes.insert(session.to_owned(), mailbox);
        Ok(Given {
            folder: path,
            key: hex(&key),
        })
    }

    /// Says that the session works in a copy of the project.
    pub fn in_copy(&self, session: &str) {
        if let Some(mailbox) = self.waiting().boxes.get_mut(session) {
            mailbox.copy = true;
        }
    }

    /// The session's turn was stopped, so what it asked is not wanted any more.
    pub fn cancel(&self, session: &str) {
        self.waiting().cancel(session);
    }

    pub fn close(&self, session: &str) {
        let mut waiting = self.waiting();
        waiting.cancel(session);
        if let Some(mailbox) = waiting.boxes.remove(session) {
            let _ = put(&mailbox.dir, CLOSED, b"");
            drop(mailbox.dir);
            drop(mailbox.folder);
        }
    }

    /// What the window is to do next, if anything. It does not wait.
    pub fn next(&self) -> Option<Next> {
        let (question, project_id, root, in_copy) = {
            let mut waiting = self.waiting();
            waiting.collect();
            if let Some(stop) = waiting.stops.pop() {
                return Some(Next::Stop { stop });
            }
            if let Some(lost) = waiting.handed.take_if(|h| h.at.elapsed() >= LOST) {
                waiting.stops.push(lost.name());
            }
            if waiting.handed.is_some() {
                return None;
            }
            let question = waiting.queue.pop_front()?;
            let mailbox = waiting.boxes.get(&question.session)?;
            let found = (mailbox.project.clone(), mailbox.root.clone(), mailbox.copy);
            waiting.handed = Some(Handed {
                session: question.session.clone(),
                id: question.id.clone(),
                at: Instant::now(),
                state: String::new(),
                unread: vec![],
            });
            (question, found.0, found.1, found.2)
        };
        // Outside the lock: a project can be large.
        let seen =
            look::project(&root).map_err(|why| format!("openform cannot read the project: {why}"));
        let seen = seen.and_then(|seen| {
            if seen.project.manifest.id == project_id {
                Ok(seen)
            } else {
                Err("openform.json names another project than this session's, so nothing was checked.".into())
            }
        });
        let seen = seen.map(|seen| (named_older(&root, &seen), seen));
        let mut waiting = self.waiting();
        let name = format!("{}/{}", question.session, question.id);
        if waiting.handed.as_ref().is_none_or(|h| h.name() != name) {
            return None;
        }
        match seen {
            Ok((older, seen)) => {
                let mut unread: Vec<String> = seen
                    .left_out
                    .iter()
                    .map(|(file, why)| {
                        format!("The file {file}, which openform could not read: {why}")
                    })
                    .collect();
                if seen.newer.is_some() {
                    unread.push("What a newer openform added to this project.".into());
                }
                let handed = waiting.handed.as_mut()?;
                handed.state = state_of(&seen.project);
                // A broken project can have thousands, and this list is never cut.
                if unread.len() > MOST_UNREAD {
                    let more = unread.len() - MOST_UNREAD;
                    unread.truncate(MOST_UNREAD);
                    unread.push(format!(
                        "And {more} more files that openform could not read."
                    ));
                }
                handed.unread = unread;
                Some(Next::Question(Box::new(Asked {
                    id: name,
                    project_id,
                    older,
                    project: seen.project,
                    question: question.question,
                    in_copy,
                })))
            }
            Err(why) => {
                waiting.handed = None;
                let mailbox = waiting.boxes.get(&question.session)?;
                mailbox.reply(&question.id, problem(&why));
                None
            }
        }
    }

    /// The window's answer. One to a question that nobody waits for is dropped.
    pub fn answer(&self, name: &str, mut reply: Value) {
        let mut waiting = self.waiting();
        let Some(handed) = waiting.handed.take_if(|h| h.name() == name) else {
            return;
        };
        if let Some(reply) = reply.as_object_mut() {
            // So that an answer about an older state of the files shows.
            reply.insert("checked_state".into(), handed.state.into());
            reply.insert(
                "checked_at".into(),
                jiff::Timestamp::now().to_string().into(),
            );
            let not_checked = reply.entry("not_checked").or_insert_with(|| json!([]));
            if let Some(list) = not_checked.as_array_mut() {
                list.splice(0..0, handed.unread.into_iter().map(Value::from));
            }
        }
        if let Some(mailbox) = waiting.boxes.get(&handed.session) {
            mailbox.reply(&handed.id, reply);
        }
    }
}

/// Removes what an openform that crashed left behind. One that still runs holds
/// the lock on its folder.
fn sweep(folder: &Path) {
    let Ok(found) = std::fs::read_dir(folder) else {
        return;
    };
    for entry in found.flatten() {
        let Ok(lock) = File::open(entry.path().join("lock")) else {
            continue;
        };
        if lock.try_lock().is_ok() {
            drop(lock);
            let _ = std::fs::remove_dir_all(entry.path());
        }
    }
}

/// One that is missing or was changed is left out, and the check says that it
/// could not read it.
fn named_older(root: &Path, seen: &look::Seen) -> Vec<(ArtifactId, ArtifactVersion)> {
    let project = &seen.project;
    let mut found = Vec::new();
    for artifact in &project.artifacts {
        let named: HashSet<u32> = project
            .simulations
            .iter()
            .flat_map(|simulation| &simulation.boards)
            .filter(|board| board.firmware.artifact_id == artifact.id)
            .map(|board| board.firmware.version)
            .filter(|version| *version < artifact.latest.version)
            .collect();
        let Some(&first) = named.iter().min() else {
            continue;
        };
        for version in Older::of(root, &seen.unfiled, artifact).map_while(Result::ok) {
            let number = version.version;
            if named.contains(&number) {
                found.push((artifact.id.clone(), version));
            }
            if number <= first {
                break;
            }
        }
    }
    found
}

fn state_of(project: &Project) -> String {
    let bytes = serde_json::to_vec(project).unwrap_or_default();
    hex(&Sha256::digest(bytes).as_slice()[..8])
}

#[cfg(test)]
mod tests {
    use std::thread;

    use super::*;
    use crate::{folder, older, rules};

    const SHORT: Duration = Duration::from_millis(400);
    const LONG: Duration = Duration::from_secs(20);

    fn project() -> tempfile::TempDir {
        let folder = tempfile::tempdir().unwrap();
        let manifest = json!({ "schema_version": 2, "id": "pad", "name": "Pad", "created_at": "2026-12-28T00:00:00Z", "up": [0.0, 1.0, 0.0] });
        std::fs::write(folder.path().join("openform.json"), manifest.to_string()).unwrap();
        folder
    }

    fn app() -> (tempfile::TempDir, Asks) {
        let app = tempfile::tempdir().unwrap();
        let asks = Asks::new(app.path().join("asks"));
        (app, asks)
    }

    fn opened(asks: &Asks, session: &str, root: &Path) -> Given {
        asks.open(session, "pad".parse().unwrap(), root).unwrap()
    }

    fn put_question(given: &Given, key: &str, id: &str) {
        let said = json!({ "id": id, "question": { "check": "wiring" } });
        let sealed = seal(&key_of(key).unwrap(), QUESTION, &said).unwrap();
        std::fs::write(given.folder.join(QUESTION), sealed).unwrap();
    }

    fn asked(next: Option<Next>) -> Asked {
        match next {
            Some(Next::Question(asked)) => *asked,
            other => panic!("no question: {other:?}"),
        }
    }

    fn waiting(asks: &Asks) -> Asked {
        let start = Instant::now();
        loop {
            if let Some(Next::Question(asked)) = asks.next() {
                return *asked;
            }
            assert!(start.elapsed() < LONG, "no question came");
            sleep(Duration::from_millis(20));
        }
    }

    fn asking(given: &Given, pickup: Duration) -> Result<Value, Unanswered> {
        ask(
            &given.folder,
            &given.key,
            &json!({ "check": "wiring" }),
            pickup,
            LONG,
        )
    }

    #[test]
    fn a_question_goes_to_the_window_and_its_answer_comes_back() {
        let root = project();
        let (_app, asks) = app();
        let given = opened(&asks, "s1", root.path());
        thread::scope(|scope| {
            let server = scope.spawn(|| asking(&given, LONG));
            let asked = waiting(&asks);
            assert_eq!(asked.question["check"], "wiring");
            assert_eq!(asked.project.manifest.name, "Pad");
            asks.answer("s1/other", json!({ "answer": "not for it" }));
            asks.answer(&asked.id, json!({ "answer": "fine" }));
            let reply = server.join().unwrap().unwrap();
            assert_eq!(reply["answer"], "fine");
            assert_eq!(reply["checked_state"].as_str().unwrap().len(), 16);
        });
    }

    #[test]
    fn the_window_has_one_question_at_a_time_and_sessions_take_turns() {
        let root = project();
        let (_app, asks) = app();
        let one = opened(&asks, "s1", root.path());
        let two = opened(&asks, "s2", root.path());
        put_question(&one, &one.key, "a");
        let first = asked(asks.next());
        assert_eq!(first.id, "s1/a");
        put_question(&two, &two.key, "b");
        assert!(asks.next().is_none());
        // Asking again while the last one is unanswered gets nothing done.
        put_question(&one, &one.key, "c");
        assert!(asks.next().is_none());
        assert!(one.folder.join(QUESTION).exists());
        assert_eq!(asking(&one, SHORT), Err(Unanswered::Busy));
        asks.answer(&first.id, json!({}));
        assert_eq!(asked(asks.next()).id, "s2/b");
    }

    #[test]
    fn another_session_can_neither_read_nor_make_up_a_question_or_an_answer() {
        let root = project();
        let (_app, asks) = app();
        let one = opened(&asks, "s1", root.path());
        let two = opened(&asks, "s2", root.path());
        assert_ne!(one.key, two.key);
        put_question(&two, &one.key, "forged");
        assert!(asks.next().is_none());
        let key = key_of(&two.key).unwrap();
        thread::scope(|scope| {
            let server = scope.spawn(|| asking(&two, LONG));
            let asked = waiting(&asks);
            let id = asked.id.split_once('/').unwrap().1;
            let said = json!({ "id": id, "reply": { "answer": "forged" } });
            let forged = seal(&key_of(&one.key).unwrap(), ANSWER, &said).unwrap();
            let file = two.folder.join(format!("{ANSWER}-{id}"));
            std::fs::write(&file, forged).unwrap();
            // The server takes it away and waits on.
            while file.exists() {
                sleep(Duration::from_millis(20));
            }
            asks.answer(&asked.id, json!({ "answer": "true" }));
            assert_eq!(server.join().unwrap().unwrap()["answer"], "true");
        });
        put_question(&two, &two.key, "readable");
        let bytes = std::fs::read(two.folder.join(QUESTION)).unwrap();
        assert!(open_seal(&key, QUESTION, &bytes).is_some());
        assert!(!bytes.windows(6).any(|w| w == b"wiring"));
        assert!(open_seal(&key, ANSWER, &bytes).is_none());
    }

    #[test]
    fn an_older_version_that_a_run_names_goes_with_the_question() {
        let root = tempfile::tempdir().unwrap();
        let mut project = crate::example::ALL[0]
            .project("Arm", jiff::Timestamp::now())
            .unwrap();
        let firmware = project.artifacts.iter_mut();
        let firmware = firmware
            .into_iter()
            .find(|a| a.id.as_str() == "firmware")
            .unwrap();
        // Versions 1 and 2 in files of their own, and 3 in the record. The run names 1.
        let first = firmware.latest.clone();
        for number in 2..=3 {
            let place = root.path().join(older::path(&firmware.id, number - 1));
            std::fs::create_dir_all(place.parent().unwrap()).unwrap();
            std::fs::write(place, folder::json(&firmware.latest).unwrap()).unwrap();
            let before = rules::revision_of_version(&firmware.latest).unwrap();
            firmware.latest.follows = Some(before);
            firmware.latest.version = number;
        }
        let id = firmware.id.clone();
        let seen = look::Seen {
            project,
            left_out: vec![],
            newer: None,
            unfiled: Default::default(),
        };
        assert_eq!(named_older(root.path(), &seen), [(id.clone(), first)]);
        std::fs::remove_file(root.path().join(older::path(&id, 1))).unwrap();
        assert_eq!(named_older(root.path(), &seen), []);
    }

    /// A project of format 2 keeps all versions in one record, and reading it
    /// writes nothing.
    #[test]
    fn an_older_version_of_an_old_project_goes_with_the_question_too() {
        let root = tempfile::tempdir().unwrap();
        let project = crate::example::ALL[0]
            .project("Arm", jiff::Timestamp::now())
            .unwrap();
        let firmware = project.artifacts.iter();
        let firmware = firmware
            .into_iter()
            .find(|a| a.id.as_str() == "firmware")
            .unwrap();
        let first = serde_json::to_value(&firmware.latest).unwrap();
        let mut second = first.clone();
        second["version"] = json!(2);
        let mut record = serde_json::to_value(firmware).unwrap();
        record.as_object_mut().unwrap().remove("latest");
        record["versions"] = json!([first, second]);
        let manifest = json!({ "schema_version": 2, "id": "pad", "name": "Pad", "created_at": "2026-12-28T00:00:00Z", "up": [0.0, 1.0, 0.0] });
        let run = serde_json::to_value(&project.simulations[0]).unwrap();
        for (file, value) in [
            ("openform.json", manifest),
            ("artifacts/firmware.json", record),
            ("simulations/press.json", run),
        ] {
            let file = root.path().join(file);
            std::fs::create_dir_all(file.parent().unwrap()).unwrap();
            std::fs::write(file, value.to_string()).unwrap();
        }
        let seen = look::project(root.path()).unwrap();
        let older = named_older(root.path(), &seen);
        assert_eq!(older.len(), 1, "{:?}", seen.left_out);
        assert_eq!(older[0].1, firmware.latest);
        assert!(!root.path().join(older::OLDER).exists());
    }

    #[test]
    fn what_could_not_be_read_is_said_first_among_what_was_not_checked() {
        let root = project();
        std::fs::create_dir(root.path().join("wires")).unwrap();
        std::fs::write(root.path().join("wires/bad.json"), "{").unwrap();
        let (_app, asks) = app();
        let given = opened(&asks, "s1", root.path());
        thread::scope(|scope| {
            let server = scope.spawn(|| asking(&given, LONG));
            let asked = waiting(&asks);
            asks.answer(&asked.id, json!({ "not_checked": ["Heat."] }));
            let reply = server.join().unwrap().unwrap();
            assert!(
                reply["not_checked"][0]
                    .as_str()
                    .unwrap()
                    .contains("wires/bad.json")
            );
            assert_eq!(reply["not_checked"][1], "Heat.");
        });
    }

    #[test]
    fn a_very_broken_project_does_not_fill_the_answer_with_names() {
        let root = project();
        std::fs::create_dir(root.path().join("wires")).unwrap();
        for n in 0..MOST_UNREAD + 7 {
            std::fs::write(root.path().join(format!("wires/bad{n}.json")), "{").unwrap();
        }
        let (_app, asks) = app();
        let given = opened(&asks, "s1", root.path());
        thread::scope(|scope| {
            let server = scope.spawn(|| asking(&given, LONG));
            let asked = waiting(&asks);
            asks.answer(&asked.id, json!({}));
            let reply = server.join().unwrap().unwrap();
            let list = reply["not_checked"].as_array().unwrap();
            assert_eq!(list.len(), MOST_UNREAD + 1);
            assert!(list[MOST_UNREAD].as_str().unwrap().contains("7 more"));
        });
    }

    #[test]
    fn another_projects_id_in_the_records_is_refused() {
        let root = project();
        let (_app, asks) = app();
        let given = asks
            .open("s1", "other".parse().unwrap(), root.path())
            .unwrap();
        thread::scope(|scope| {
            let server = scope.spawn(|| asking(&given, LONG));
            let start = Instant::now();
            while !server.is_finished() && start.elapsed() < LONG {
                assert!(asks.next().is_none());
                sleep(Duration::from_millis(20));
            }
            let reply = server.join().unwrap().unwrap();
            assert!(
                reply["problem"]
                    .as_str()
                    .unwrap()
                    .contains("another project")
            );
        });
    }

    #[test]
    fn a_stopped_turn_ends_its_check() {
        let root = project();
        let (_app, asks) = app();
        let given = opened(&asks, "s1", root.path());
        thread::scope(|scope| {
            let server = scope.spawn(|| asking(&given, LONG));
            let asked = waiting(&asks);
            asks.cancel("s1");
            let reply = server.join().unwrap().unwrap();
            assert!(reply["problem"].as_str().unwrap().contains("stopped"));
            assert!(matches!(asks.next(), Some(Next::Stop { stop }) if stop == asked.id));
        });
    }

    #[test]
    fn with_no_window_it_says_so_and_leaves_nothing() {
        let root = project();
        let (_app, asks) = app();
        let given = opened(&asks, "s1", root.path());
        assert_eq!(asking(&given, SHORT), Err(Unanswered::Closed));
        assert!(asks.next().is_none());
        asks.close("s1");
        assert!(!given.folder.exists());
        assert_eq!(asking(&given, SHORT), Err(Unanswered::Closed));
    }

    #[test]
    fn a_session_that_ends_does_not_leave_the_asker_waiting() {
        let root = project();
        let (_app, asks) = app();
        let given = opened(&asks, "s1", root.path());
        thread::scope(|scope| {
            let server = scope.spawn(|| asking(&given, LONG));
            waiting(&asks);
            let start = Instant::now();
            asks.close("s1");
            let got = server.join().unwrap();
            assert!(start.elapsed() < Duration::from_secs(5));
            // It may read that the turn was stopped before the folder is gone.
            assert!(matches!(got, Err(Unanswered::Closed) | Ok(_)), "{got:?}");
        });
    }

    #[test]
    fn a_question_too_large_is_not_put() {
        let root = project();
        let (_app, asks) = app();
        let given = opened(&asks, "s1", root.path());
        let large = json!({ "code": "a".repeat(70_000) });
        let got = ask(&given.folder, &given.key, &large, SHORT, LONG);
        assert_eq!(got, Err(Unanswered::TooBig));
    }

    #[test]
    fn a_crash_is_cleared_up_and_a_running_openform_is_left_alone() {
        let root = project();
        let app = tempfile::tempdir().unwrap();
        let folder = app.path().join("asks");
        let running = Asks::new(folder.clone());
        let given = opened(&running, "s1", root.path());
        let crashed = folder.join("crashed");
        std::fs::create_dir_all(&crashed).unwrap();
        std::fs::write(crashed.join("lock"), "").unwrap();
        let _second = Asks::new(folder);
        assert!(!crashed.exists());
        assert!(given.folder.exists());
    }

    #[cfg(unix)]
    #[test]
    fn nothing_is_read_or_written_through_a_link_and_only_the_user_gets_in() {
        use std::os::unix::fs::{PermissionsExt as _, symlink};

        let root = project();
        let (app, asks) = app();
        let given = opened(&asks, "s1", root.path());
        let mode = std::fs::metadata(&given.folder)
            .unwrap()
            .permissions()
            .mode();
        assert_eq!(mode & 0o777, 0o700);

        put_question(&given, &given.key, "1");
        let outside = app.path().join("outside");
        std::fs::rename(given.folder.join(QUESTION), &outside).unwrap();
        symlink(&outside, given.folder.join(QUESTION)).unwrap();
        assert!(asks.next().is_none());
        assert!(outside.exists() && !given.folder.join(QUESTION).exists());

        put_question(&given, &given.key, "1");
        let asked = asked(asks.next());
        let kept = std::fs::read(&outside).unwrap();
        let new = format!("{ANSWER}-1.{}.new", std::process::id());
        symlink(&outside, given.folder.join(new)).unwrap();
        asks.answer(&asked.id, json!({}));
        assert_eq!(std::fs::read(&outside).unwrap(), kept);
    }
}
