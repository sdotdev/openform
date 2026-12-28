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
//! An agent's own commands may read the server's environment and so write here
//! too. That gets them the same checks of their own project and no more: which
//! project is asked about is known to openform, never taken from the question.

use std::collections::BTreeMap;
use std::io::{self, Read as _, Write as _};
use std::path::{Path, PathBuf};
use std::sync::{Mutex, MutexGuard, PoisonError};
use std::thread::sleep;
use std::time::{Duration, Instant};

use cap_fs_ext::{FollowSymlinks, OpenOptionsFollowExt as _};
use cap_std::ambient_authority;
use cap_std::fs::{Dir, OpenOptions};
use openform_contracts::id::ProjectId;
use openform_contracts::project::Project;
use serde_json::{Value, json};
use sha2::{Digest as _, Sha256};

use crate::look;

/// A question with the code of a part in it is well below this.
const MOST_QUESTION: u64 = 64 * 1024;
/// An answer can hold pictures.
const MOST_ANSWER: u64 = 8 * 1024 * 1024;
const BETWEEN: Duration = Duration::from_millis(100);

const QUESTION: &str = "question.json";
const ANSWER: &str = "answer.json";

/// Why a question got no answer.
#[derive(Debug, PartialEq, Eq)]
pub enum Unanswered {
    /// Nobody took it: openform's window is closed.
    Closed,
    /// It was taken, and no answer came in time.
    TooLong,
    TooBig,
    Failed,
}

// The server's end -------------------------------------------------------------

/// Asks, and waits: `pickup` for the window to take the question, then `longest`
/// for its answer.
pub fn ask(
    folder: &Path,
    question: &Value,
    pickup: Duration,
    longest: Duration,
) -> Result<Value, Unanswered> {
    let failed = |_| Unanswered::Failed;
    let dir = Dir::open_ambient_dir(folder, ambient_authority()).map_err(|_| Unanswered::Closed)?;
    let id = format!(
        "{}-{}",
        std::process::id(),
        jiff::Timestamp::now().as_nanosecond()
    );
    let text = json!({ "id": id, "question": question }).to_string();
    if text.len() as u64 > MOST_QUESTION {
        return Err(Unanswered::TooBig);
    }
    // A late answer to an earlier question.
    let _ = dir.remove_file(ANSWER);
    put(&dir, QUESTION, &text).map_err(failed)?;
    let start = Instant::now();
    while dir.symlink_metadata(QUESTION).is_ok() {
        if start.elapsed() >= pickup {
            // Unless it was taken this very moment.
            if dir.remove_file(QUESTION).is_ok() {
                return Err(Unanswered::Closed);
            }
            break;
        }
        sleep(BETWEEN);
    }
    let start = Instant::now();
    loop {
        if let Ok(answer) = take(&dir, ANSWER, MOST_ANSWER)
            && let Ok(mut answer) = serde_json::from_slice::<Value>(&answer)
            && answer["id"] == id.as_str()
        {
            return Ok(answer["reply"].take());
        }
        if start.elapsed() >= longest {
            return Err(Unanswered::TooLong);
        }
        // openform removes the folder when the session ends or it closes.
        if !folder.is_dir() {
            return Err(Unanswered::Closed);
        }
        sleep(BETWEEN);
    }
}

/// Written under another name first, so that it is never read half.
fn put(dir: &Dir, name: &str, text: &str) -> io::Result<()> {
    let new = format!("{name}.new");
    let _ = dir.remove_file(&new);
    let mut options = OpenOptions::new();
    // A link that is put there is not written through.
    options.write(true).create_new(true);
    dir.open_with(&new, &options)?.write_all(text.as_bytes())?;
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
    pub question: Value,
}

struct Mailbox {
    /// Removed with it.
    folder: tempfile::TempDir,
    /// Held open, so that a folder put in its place is never written to.
    dir: Dir,
    project: ProjectId,
    root: PathBuf,
    /// The question that the window has now, and which state of the files it is about.
    taken: Option<(String, String)>,
}

/// The folders of the sessions that are open.
pub struct Asks {
    folder: PathBuf,
    open: Mutex<BTreeMap<String, Mailbox>>,
}

impl Asks {
    pub fn new(folder: PathBuf) -> Self {
        // What an openform that crashed left behind. Nobody waits on it any more.
        let _ = std::fs::remove_dir_all(&folder);
        Self {
            folder,
            open: Mutex::default(),
        }
    }

    fn boxes(&self) -> MutexGuard<'_, BTreeMap<String, Mailbox>> {
        self.open.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// A folder for one session, whose agent works in `root`. Gives its path.
    pub fn open(&self, key: &str, project: ProjectId, root: &Path) -> io::Result<PathBuf> {
        std::fs::create_dir_all(&self.folder)?;
        let mut builder = tempfile::Builder::new();
        builder.prefix("").rand_bytes(32);
        #[cfg(unix)]
        builder.permissions(std::os::unix::fs::PermissionsExt::from_mode(0o700));
        let folder = builder.tempdir_in(&self.folder)?;
        let path = folder.path().to_owned();
        let dir = Dir::open_ambient_dir(&path, ambient_authority())?;
        let mailbox = Mailbox {
            folder,
            dir,
            project,
            root: root.to_owned(),
            taken: None,
        };
        self.boxes().insert(key.to_owned(), mailbox);
        Ok(path)
    }

    pub fn close(&self, key: &str) {
        if let Some(mailbox) = self.boxes().remove(key) {
            // Its own `Drop` removes it, and there is nobody to tell when that fails.
            drop(mailbox.folder);
        }
    }

    /// The next question that waits, if any. It does not wait for one.
    pub fn next(&self) -> Option<Asked> {
        let mut boxes = self.boxes();
        for (key, mailbox) in boxes.iter_mut() {
            let Ok(bytes) = take(&mailbox.dir, QUESTION, MOST_QUESTION) else {
                continue;
            };
            let Ok(mut said) = serde_json::from_slice::<Value>(&bytes) else {
                continue;
            };
            let Some(id) = said["id"].as_str().map(str::to_owned) else {
                continue;
            };
            let seen = match look::project(&mailbox.root) {
                Ok(seen) => seen,
                Err(why) => {
                    let reply = json!({
                        "problem": format!("openform cannot read the project: {why}"),
                        "not_checked": ["Nothing was checked."],
                    });
                    let _ = put(
                        &mailbox.dir,
                        ANSWER,
                        &json!({ "id": id, "reply": reply }).to_string(),
                    );
                    continue;
                }
            };
            mailbox.taken = Some((id.clone(), state_of(&seen.project)));
            return Some(Asked {
                id: format!("{key}/{id}"),
                project_id: mailbox.project.clone(),
                project: seen.project,
                question: said["question"].take(),
            });
        }
        None
    }

    /// The window's answer. One to a question that nobody waits for is dropped.
    pub fn answer(&self, id: &str, mut reply: Value) {
        let Some((key, id)) = id.rsplit_once('/') else {
            return;
        };
        let mut boxes = self.boxes();
        let Some(mailbox) = boxes.get_mut(key) else {
            return;
        };
        let Some((_, state)) = mailbox.taken.take_if(|(taken, _)| taken == id) else {
            return;
        };
        if let Some(reply) = reply.as_object_mut() {
            // So that an answer about an older state of the files shows.
            reply.insert("checked_state".into(), state.into());
            reply.insert(
                "checked_at".into(),
                jiff::Timestamp::now().to_string().into(),
            );
        }
        let text = json!({ "id": id, "reply": reply }).to_string();
        if text.len() as u64 <= MOST_ANSWER {
            // The server says that no answer came when this fails.
            let _ = put(&mailbox.dir, ANSWER, &text);
        }
    }
}

fn state_of(project: &Project) -> String {
    let bytes = serde_json::to_vec(project).unwrap_or_default();
    let digest = Sha256::digest(bytes);
    digest.iter().take(8).map(|b| format!("{b:02x}")).collect()
}

#[cfg(test)]
mod tests {
    use std::thread;

    use super::*;

    const SHORT: Duration = Duration::from_millis(300);
    const LONG: Duration = Duration::from_secs(20);

    fn project() -> tempfile::TempDir {
        let folder = tempfile::tempdir().unwrap();
        let manifest = json!({ "schema_version": 2, "id": "pad", "name": "Pad", "created_at": "2026-12-28T00:00:00Z", "up": [0.0, 1.0, 0.0] });
        std::fs::write(folder.path().join("openform.json"), manifest.to_string()).unwrap();
        folder
    }

    fn opened(root: &Path) -> (tempfile::TempDir, Asks, PathBuf) {
        let app = tempfile::tempdir().unwrap();
        let asks = Asks::new(app.path().join("asks"));
        let id = "pad".parse().unwrap();
        let folder = asks.open("s1", id, root).unwrap();
        (app, asks, folder)
    }

    fn waiting(asks: &Asks) -> Asked {
        let start = Instant::now();
        loop {
            if let Some(asked) = asks.next() {
                return asked;
            }
            assert!(start.elapsed() < LONG, "no question came");
            sleep(Duration::from_millis(20));
        }
    }

    #[test]
    fn a_question_goes_to_the_window_and_its_answer_comes_back() {
        let root = project();
        let (_app, asks, folder) = opened(root.path());
        thread::scope(|scope| {
            let server = scope.spawn(|| ask(&folder, &json!({ "check": "wiring" }), LONG, LONG));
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
    fn with_no_window_it_says_so_and_leaves_nothing() {
        let root = project();
        let (_app, asks, folder) = opened(root.path());
        assert_eq!(
            ask(&folder, &json!({}), SHORT, LONG),
            Err(Unanswered::Closed)
        );
        assert!(asks.next().is_none());
        asks.close("s1");
        assert!(!folder.exists());
        assert_eq!(
            ask(&folder, &json!({}), SHORT, LONG),
            Err(Unanswered::Closed)
        );
    }

    #[test]
    fn a_window_that_goes_away_does_not_hang_the_asker() {
        let root = project();
        let (_app, asks, folder) = opened(root.path());
        thread::scope(|scope| {
            let server = scope.spawn(|| ask(&folder, &json!({}), LONG, LONG));
            waiting(&asks);
            asks.close("s1");
            assert_eq!(server.join().unwrap(), Err(Unanswered::Closed));
        });
    }

    #[test]
    fn a_question_too_large_is_not_put() {
        let root = project();
        let (_app, _asks, folder) = opened(root.path());
        let large = json!({ "code": "a".repeat(70_000) });
        assert_eq!(ask(&folder, &large, SHORT, LONG), Err(Unanswered::TooBig));
    }

    #[cfg(unix)]
    #[test]
    fn nothing_is_read_or_written_through_a_link_and_only_the_user_gets_in() {
        use std::os::unix::fs::{PermissionsExt as _, symlink};

        let root = project();
        let (app, asks, folder) = opened(root.path());
        let mode = std::fs::metadata(&folder).unwrap().permissions().mode();
        assert_eq!(mode & 0o777, 0o700);

        let secret = app.path().join("secret.json");
        std::fs::write(&secret, r#"{"id":"1","question":"a secret"}"#).unwrap();
        symlink(&secret, folder.join(QUESTION)).unwrap();
        assert!(asks.next().is_none());
        assert!(secret.exists() && !folder.join(QUESTION).exists());

        std::fs::write(folder.join(QUESTION), r#"{"id":"1","question":{}}"#).unwrap();
        let asked = asks.next().unwrap();
        symlink(&secret, folder.join(format!("{ANSWER}.new"))).unwrap();
        asks.answer(&asked.id, json!({}));
        assert!(
            std::fs::read_to_string(&secret)
                .unwrap()
                .contains("a secret")
        );
    }
}
