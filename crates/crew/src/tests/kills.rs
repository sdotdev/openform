//! Ends openform at every single change to a disk, starts it again, and looks at
//! what is left. Then it goes on to the end, which must be the same end.

use std::collections::{BTreeMap, BTreeSet};
use std::fs;
use std::io::Write as _;
use std::path::Path;
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicU64, Ordering};

use openform_contracts::id::{AttemptId, RunId};
use openform_contracts::kinds::{Body, ChangedBy, TaskState};
use openform_contracts::run::{AttemptState, Cost, Tokens};

use super::bench::{Bench, SKETCH, at, edit, id, lay_out, put};
use crate::disk::fault;
use crate::merge::Answer;
use crate::{Choice, Outcome, Prepared, Price};

/// What the world outside of openform saw, which no crash takes back.
fn saw(base: &Path, what: &str) {
    let mut file = fs::File::options()
        .create(true)
        .append(true)
        .open(base.join("saw.txt"))
        .unwrap();
    writeln!(file, "{what}").unwrap();
}

fn seen(base: &Path) -> Vec<String> {
    let text = fs::read_to_string(base.join("saw.txt")).unwrap_or_default();
    text.lines().map(str::to_owned).collect()
}

/// Each agent changes the sketch at the same place, a part, and a file of its own.
fn work(task: &str, folder: &Path) {
    let sketch = fs::read_to_string(folder.join("code/arm.ino")).unwrap();
    // After a crash it may be done in part already.
    if task == "a" && sketch.contains("speed = 10") {
        edit(folder, "code/arm.ino", "speed = 10", "speed = 20");
    }
    if task == "b" && sketch.contains("speed = ") && !sketch.contains("speed = 30") {
        let old = if sketch.contains("speed = 10") {
            "speed = 10"
        } else {
            "speed = 20"
        };
        edit(folder, "code/arm.ino", old, "speed = 30");
    }
    let part = if task == "a" { "arm" } else { "lid" };
    let file = folder.join(format!("parts/{part}.json"));
    let text = fs::read_to_string(&file).unwrap();
    fs::write(file, text.replace("\"count\": 1", "\"count\": 4")).unwrap();
    put(
        folder,
        &format!("code/{task}.h"),
        &format!("#define {task}\n"),
    );
    if task == "a" {
        let _ = fs::remove_file(folder.join("firmware/arm.ino"));
    }
}

/// Does everything that is left to do, from wherever it stands.
fn go_on(bench: &mut Bench) {
    let base = bench.base.clone();
    let mut run: Option<RunId> = None;
    for task in ["a", "b"] {
        // The user has a look after a crash, and lets it go on.
        if bench.state(task) == TaskState::Interrupted {
            let last = bench.crew.attempts().unwrap();
            let last = last
                .iter()
                .rfind(|r| r.attempt.task_id == id(task))
                .unwrap();
            let choice = if last.work.is_some() {
                Choice::Continue
            } else {
                Choice::Restart
            };
            bench
                .crew
                .choose(&mut bench.project, &id(task), choice, at(0))
                .unwrap();
        }
    }
    let mut begun = Vec::new();
    for task in ["a", "b"] {
        if bench.state(task) != TaskState::Queued {
            continue;
        }
        let run = run.get_or_insert_with(|| bench.start()).clone();
        let one = bench.begin(&run, task);
        let prompt = bench
            .crew
            .before_prompt(
                &bench.project,
                &one.attempt.id,
                Price::Included,
                None,
                None,
                at(0),
            )
            .unwrap()
            .prompt;
        saw(&base, &format!("prompt {}", one.attempt.id));
        work(task, &one.folder);
        bench
            .crew
            .after_prompt(
                &bench.project,
                &prompt,
                Cost::Included,
                Tokens::default(),
                None,
                at(0),
            )
            .unwrap();
        begun.push(one);
    }
    for one in &begun {
        bench.hand_in(one);
        saw(&base, &format!("handed in {}", one.attempt.id));
    }
    let waiting: Vec<AttemptId> = bench
        .crew
        .attempts()
        .unwrap()
        .into_iter()
        .filter(|r| r.attempt.state == AttemptState::Submitted)
        .map(|r| r.attempt.id)
        .collect();
    for attempt in waiting {
        loop {
            match bench.merge(&attempt) {
                Outcome::Merged => break,
                Outcome::NotYet(Prepared::Conflicts(conflicts)) => {
                    for clash in conflicts {
                        bench
                            .crew
                            .resolve(
                                &mut bench.project,
                                &clash.id,
                                Answer::Attempt,
                                &ChangedBy::User,
                                at(1),
                            )
                            .unwrap();
                    }
                }
                other => panic!("{other:?}"),
            }
        }
        saw(&base, &format!("merged {attempt}"));
    }
    if let Some(run) = run {
        bench.crew.end_run(&mut bench.project, &run, at(2)).unwrap();
    }
}

/// The disk gets full in the middle of a merge, and the user turns the work down and
/// has everything put back. From wherever it stands.
fn turn_down(bench: &mut Bench) {
    let base = bench.base.clone();
    let user = ChangedBy::User;
    if bench.state("c") == TaskState::Queued {
        let run = bench.start();
        let one = bench.begin(&run, "c");
        edit(&one.folder, "code/arm.ino", "speed = 10", "speed = 20");
        put(&one.folder, "code/c.h", "c\n");
        put(&one.folder, "code/d.h", "d\n");
        let file = one.folder.join("parts/arm.json");
        let text = fs::read_to_string(&file).unwrap();
        fs::write(file, text.replace("\"count\": 1", "\"count\": 4")).unwrap();
        bench.hand_in(&one);
        bench.fits(&one.attempt.id);
        fault::room_for(Some(3));
        let merged = bench.crew.merge(&mut bench.project, &one.attempt.id, at(2));
        fault::room_for(None);
        assert!(merged.is_err());
        let sketch = fs::read_to_string(bench.root().join("code/arm.ino")).unwrap();
        assert!(sketch.contains("= 20"), "it was not in the middle");
    }
    let Some(row) = bench.crew.attempts().unwrap().pop() else {
        return;
    };
    let id = &row.attempt.id;
    let (crew, store) = (&bench.crew, &mut bench.project);
    if row.attempt.state == AttemptState::Submitted {
        crew.send_back(store, id, "No.", false, at(3)).unwrap();
        saw(&base, "turned down");
    }
    if crew.attempt(id).unwrap().attempt.state == AttemptState::Rejected {
        let stays = crew.put_back(store, id, &user, at(4)).unwrap();
        assert!(stays.is_empty(), "{stays:?}");
        saw(&base, "put back");
    }
}

fn check_turned_down(n: u64, base: &Path) {
    let files = |bench: &Bench| {
        let root = bench.root();
        let sketch = fs::read_to_string(root.join("code/arm.ino")).unwrap();
        let has = |name: &str| root.join(name).exists();
        let part = bench.project.project().parts.iter();
        let count = part.filter(|p| p.id.as_str() == "arm").map(|p| p.count);
        (
            sketch == SKETCH,
            has("code/c.h"),
            has("code/d.h"),
            count.sum::<u32>(),
        )
    };
    let untouched = (true, false, false, 1);
    run_until(n % 23 + 1, base, true);
    let mut bench = Bench::open(base);
    assert_eq!(bench.recovered.problems, Vec::<String>::new(), "at {n}");
    let seen = seen(base);
    let state = bench.state("c");
    if seen.iter().any(|s| s == "turned down") {
        assert_eq!(state, TaskState::Failed, "at {n}");
        assert_ne!(files(&bench), (false, true, true, 4), "at {n}");
    }
    if seen.iter().any(|s| s == "put back") {
        assert_eq!(files(&bench), untouched, "at {n}");
    }
    // Before the user said no, the next start finishes the merge.
    if state == TaskState::Accepted {
        assert_eq!(files(&bench), (false, true, true, 4), "at {n}");
        return;
    }
    if state == TaskState::Interrupted {
        bench
            .crew
            .choose(&mut bench.project, &id("c"), Choice::Restart, at(0))
            .unwrap();
    }
    turn_down(&mut bench);
    assert_eq!(files(&bench), untouched, "at {n}");
    assert_eq!(bench.state("c"), TaskState::Failed, "at {n}");
    assert!(!bench.root().join(".openform/merge").exists());
}

/// Runs only as a program of its own, started by the test below.
#[test]
fn child() {
    let Ok(what) = std::env::var("OPENFORM_CREW_CHILD") else {
        return;
    };
    let (n, base) = what.split_once(' ').unwrap();
    fault::die_at(n.parse().unwrap());
    let mut bench = Bench::open(Path::new(base));
    if std::env::var("OPENFORM_CREW_ONLY_OPEN").is_err() {
        if Path::new(base).join("turned down").exists() {
            turn_down(&mut bench);
        } else {
            go_on(&mut bench);
        }
    }
    saw(Path::new(base), "end");
}

/// True when it was ended on the way.
fn run_until(n: u64, base: &Path, only_open: bool) -> bool {
    let mut child = Command::new(std::env::current_exe().unwrap());
    child
        .args(["--exact", "tests::kills::child", "--nocapture"])
        .env("OPENFORM_CREW_CHILD", format!("{n} {}", base.display()))
        .stdout(Stdio::null())
        .stderr(Stdio::piped());
    if only_open {
        child.env("OPENFORM_CREW_ONLY_OPEN", "1");
    }
    let done = child.output().unwrap();
    match done.status.code() {
        Some(fault::DIED) => true,
        Some(0) => false,
        code => panic!(
            "at {n}: {code:?}\n{}",
            String::from_utf8_lossy(&done.stderr)
        ),
    }
}

fn check(n: u64, base: &Path) {
    // Before anything opens it, each file is whole: old or new.
    let root = base.join("desk arm");
    let sketch = fs::read_to_string(root.join("code/arm.ino")).unwrap();
    let whole = [10, 20, 30].map(|speed| SKETCH.replace("= 10", &format!("= {speed}")));
    assert!(whole.contains(&sketch), "at {n}: {sketch}");

    // One more crash while it recovers, at a place that differs each time.
    run_until(n % 23 + 1, base, true);
    let mut bench = Bench::open(base);
    assert_eq!(
        bench.recovered.strays,
        Vec::<std::path::PathBuf>::new(),
        "at {n}"
    );
    assert_eq!(bench.recovered.problems, Vec::<String>::new(), "at {n}");
    let rows = bench.crew.attempts().unwrap();
    let find = |attempt: &str| {
        rows.iter()
            .find(|r| r.attempt.id.as_str() == attempt)
            .unwrap_or_else(|| panic!("at {n}: {attempt} is not known any more"))
            .clone()
    };
    for line in seen(base) {
        if let Some(attempt) = line.strip_prefix("prompt ") {
            let row = find(attempt);
            assert!(row.attempt.prompt_sent, "at {n}: a prompt was forgotten");
            // Nobody asks a second time without the user.
            assert_ne!(
                bench.state(row.attempt.task_id.as_str()),
                TaskState::Queued,
                "at {n}"
            );
        }
        if let Some(attempt) = line.strip_prefix("handed in ") {
            let row = find(attempt);
            match row.attempt.state {
                AttemptState::Merged => {}
                AttemptState::Submitted => {
                    let task = row.attempt.task_id.as_str();
                    let own = format!("code/{task}.h");
                    let changes = bench.crew.changes(&row.attempt.id).unwrap();
                    assert!(
                        changes.iter().any(|c| c.path == own),
                        "at {n}: work is lost"
                    );
                }
                state => panic!("at {n}: finished work is {state:?}"),
            }
        }
        if let Some(attempt) = line.strip_prefix("merged ") {
            assert_eq!(find(attempt).attempt.state, AttemptState::Merged, "at {n}");
        }
    }
    // The records and the files of one merge are there together, or not at all.
    for (task, part) in [("a", "arm"), ("b", "lid")] {
        let parts = &bench.project.project().parts;
        let count = parts.iter().find(|p| p.id.as_str() == part).unwrap().count;
        let file = root.join(format!("code/{task}.h")).exists();
        let accepted = bench.state(task) == TaskState::Accepted;
        assert_eq!((count == 4, file), (accepted, accepted), "at {n}: {task}");
    }

    go_on(&mut bench);
    assert_eq!(bench.read("code/arm.ino"), whole[2], "at {n}");
    assert!(!root.join("firmware/arm.ino").exists());
    assert!(!root.join(".openform/merge").exists());
    for task in ["a", "b"] {
        assert_eq!(bench.state(task), TaskState::Accepted, "at {n}");
        let merges = bench.history.count(|e, b| {
            matches!(b, Body::MergeFinished(_)) && e.context.task_id.as_ref() == Some(&id(task))
        });
        assert_eq!(merges, 1, "at {n}: {task}");
    }
    // Everything that began has ended, before its run did, and once.
    let events = bench.history.events();
    let mut open = BTreeSet::new();
    let mut conflicts = BTreeSet::new();
    let mut ended = BTreeMap::new();
    for event in events.iter() {
        let attempt = event.context.attempt_id.clone();
        match event.known().unwrap() {
            Body::AttemptStarted(_) => assert!(open.insert(attempt), "at {n}: started twice"),
            // The history ends what it saw no end of. If that was written down and not
            // sent yet, it follows, and corrects it.
            Body::AttemptEnded(e) => {
                let before = ended.insert(attempt.clone(), e.state);
                let first = open.remove(&attempt);
                assert!(
                    first || before == Some(AttemptState::Interrupted),
                    "at {n}: ended twice"
                );
            }
            Body::RunEnded(_) => assert!(open.is_empty(), "at {n}: {open:?}"),
            Body::MergeConflicted(c) => assert!(conflicts.insert(c.id.clone())),
            Body::MergeResolved(r) => assert!(conflicts.remove(&r.conflict_id)),
            _ => {}
        }
    }
    assert!(open.is_empty() && conflicts.is_empty(), "at {n}");
    for row in bench.crew.attempts().unwrap() {
        let state = match row.attempt.state {
            AttemptState::Merged => AttemptState::Submitted,
            state => state,
        };
        assert_eq!(ended.get(&Some(row.attempt.id)), Some(&state), "at {n}");
    }
}

/// How many places to pass over. Saving to the disk for certain is many times slower
/// on Windows and macOS.
const SOME: u64 = if cfg!(target_os = "linux") { 17 } else { 151 };

/// Some of them each time. All of them take minutes:
/// `cargo test -p openform-crew --release -- --ignored every_change`
#[test]
fn nothing_is_lost_or_done_twice_when_it_is_ended() {
    end_at_each(SOME, false);
}

#[test]
fn work_that_is_turned_down_stays_out_when_it_is_ended() {
    end_at_each(SOME, true);
}

#[test]
#[ignore = "takes minutes"]
fn nothing_is_lost_or_done_twice_when_it_is_ended_at_every_change() {
    end_at_each(1, false);
    end_at_each(1, true);
}

fn end_at_each(step: u64, down: bool) {
    let next = AtomicU64::new(1);
    let last = AtomicU64::new(u64::MAX);
    std::thread::scope(|scope| {
        for _ in 0..std::thread::available_parallelism().map_or(2, |n| n.get()) {
            scope.spawn(|| {
                loop {
                    let n = next.fetch_add(step, Ordering::SeqCst);
                    if n > last.load(Ordering::SeqCst) {
                        return;
                    }
                    let temp = tempfile::tempdir().unwrap();
                    let base = temp.path().to_owned();
                    lay_out(&base);
                    if down {
                        fs::write(base.join("turned down"), "").unwrap();
                    }
                    if step == 1 && n % 25 == 0 {
                        println!("{n}");
                    }
                    if run_until(n, &base, false) {
                        if down {
                            check_turned_down(n, &base);
                        } else {
                            check(n, &base);
                        }
                    } else {
                        last.fetch_min(n, Ordering::SeqCst);
                    }
                }
            });
        }
    });
    let last = last.into_inner();
    println!("ended at one in {step} of about {last} changes to a disk");
    // If this falls, something no longer goes through `disk`.
    assert!(last > 150, "{last}");
}
