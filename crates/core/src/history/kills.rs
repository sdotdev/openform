//! Ends a real openform process again and again, at moments nobody chose, and
//! checks that nothing it had confirmed is gone.
//!
//! The process says on its standard output what was confirmed to it. Whatever
//! this side reads there must be on the disk, whenever the process ended.
//!
//! `OPENFORM_KILLS=400` sets how often. The rest of the tests cover what this
//! cannot show: that the disk was asked to keep it (`it_waits_for_the_disk…`
//! and `every_event_is_flushed…`).

use std::collections::{BTreeMap, BTreeSet, HashMap};
use std::fs;
use std::io::{BufRead, BufReader, Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::mpsc;
use std::thread;
use std::time::{Duration, Instant};

use openform_contracts::event::{Context, Event, StreamId};
use openform_contracts::id::{AgentId, ApprovalId, CommandId, EventId, ProjectId, RunId};
use openform_contracts::kinds::*;
use openform_contracts::project::PROJECT_SCHEMA_VERSION;
use openform_contracts::record::{Edit, ProjectRecord, RecordRef};
use openform_contracts::stream::PreviewOf;
use tempfile::TempDir;

use super::tests::{asked, draft, ended, project, read_all, started, text, tool, tool_ended, turn};
use super::*;
use crate::ProjectStore;
use crate::files::fingerprint;
use crate::folder::{self, BRIEF};

/// Kills in the tests of every pull request. The long run sets more.
const KILLS: usize = 24;
/// After this many, a new place, so that starting from nothing is hit too.
const KILLS_EACH: usize = 20;

fn project_id() -> ProjectId {
    "desk-arm".parse().unwrap()
}

// The process that is ended --------------------------------------------------

/// Tells the other side, in one write, so that a line is there whole or not at all.
fn tell(line: &str) {
    let mut out = std::io::stdout().lock();
    out.write_all(format!("~{line}\n").as_bytes()).unwrap();
    out.flush().unwrap();
}

fn mark(event: &Event) -> String {
    fingerprint(serde_json::to_string(event).unwrap().as_bytes())
}

fn tell_saved(stream: &Stream, saved: &[Saved]) {
    let name = if *stream.id() == StreamId::App {
        "app"
    } else {
        "project"
    };
    for saved in saved {
        let Saved::New(event) = saved else { panic!() };
        tell(&format!("event {name} {} {}", event.sequence, mark(event)));
    }
}

/// Not a test by itself. The test below starts it, and ends it.
#[test]
fn process() {
    let Some(root) = std::env::var_os("OPENFORM_KILL_TEST") else {
        return;
    };
    let root = Path::new(&root);
    tell("started");
    if std::env::var_os("OPENFORM_ONLY_OPEN").is_some() {
        let opened = History::new(root).project(&project_id(), Mode::Write);
        opened.unwrap().stream.close().unwrap();
        tell("done");
        return;
    }
    if root.join("old").exists() {
        drop(ProjectStore::open(&root.join("old")).unwrap());
        tell("upgraded");
    }
    let history = History::new(&root.join("data"));
    let app = history.app().unwrap();
    let opened = history.project(&project_id(), Mode::Write).unwrap();
    assert!(app.damage.is_none() && opened.damage.is_none());
    tell(&format!("interrupted {}", opened.interrupted));
    let (app, stream) = (&app.stream, &opened.stream);
    thread::scope(|s| {
        for _ in 0..2 {
            s.spawn(|| agent(app, stream));
        }
        s.spawn(|| save_projects(&root.join("arm"), stream));
        s.spawn(|| follow(stream));
    });
}

/// Works through turns as an agent would, without an end.
fn agent(app: &Stream, stream: &Stream) {
    loop {
        let command = CommandId::new();
        assert_eq!(app.claim(&command).unwrap(), Claim::Run);
        tell(&format!("command {command}"));
        let mut context = turn(&project_id());
        context.run_id = Some(RunId::new());
        context.agent_id = Some(AgentId::new());
        let run = Context {
            run_id: context.run_id.clone(),
            ..project(&project_id())
        };
        let begin = Body::RunStarted(RunStarted {
            name: "Kills".into(),
            started_by: Asker::User,
        });
        tell_saved(
            stream,
            &stream.add_as_core(vec![draft(&run, begin)]).unwrap(),
        );
        let add = |body| {
            tell_saved(stream, &stream.add(vec![draft(&context, body)]).unwrap());
        };
        let say = |of, block: &str, pieces: std::ops::Range<u32>| {
            for n in pieces {
                stream
                    .text(text(&context, of, block, &format!("{n} ")))
                    .unwrap();
            }
        };
        // Said only after an event that follows the text is confirmed.
        let said = |block: &str, pieces: u32| {
            let turn = context.turn_id.as_ref().unwrap();
            tell(&format!("text {turn} {block} {pieces}"));
        };
        add(started());
        say(PreviewOf::Reply, "a", 0..40);
        say(PreviewOf::Thinking, "a", 0..5);
        add(tool("t"));
        said("a", 40);
        say(PreviewOf::Reply, "a", 40..60);
        let approval = ApprovalId::new();
        add(asked(&approval, ApprovalAsker::Agent));
        said("a", 60);
        add(Body::ApprovalClosed(ApprovalClosed {
            approval_id: approval,
            asked_by: ApprovalAsker::Agent,
            outcome: ApprovalOutcome::Allowed,
            decision: Some(Decision::AllowOnce),
            interrupted: false,
            by_rule: false,
        }));
        say(PreviewOf::ToolOutput, "t", 0..1500);
        // Two events that are saved together, or not at all.
        let last = vec![draft(&context, tool_ended("t")), draft(&context, ended())];
        tell_saved(stream, &stream.add(last).unwrap());
        said("t", 1500);
        let end = Body::RunEnded(RunEnded {
            outcome: TurnOutcome::Completed,
            problem: None,
            interrupted: false,
        });
        tell_saved(stream, &stream.add_as_core(vec![draft(&run, end)]).unwrap());
        stream
            .save_snapshot("kills", 1, 1, &serde_json::json!({ "seen": 1 }))
            .unwrap();
    }
}

/// Saves the project again and again, each time with a higher number.
fn save_projects(root: &Path, stream: &Stream) {
    let (mut store, _) = ProjectStore::open(root).unwrap();
    // One save may have been made without time to say so.
    tell(&format!("found {}", store.project().brief.trim()));
    loop {
        let now = store.read(&[RecordRef::Brief]).unwrap().records.remove(0);
        let ProjectRecord::Brief(brief) = now.record else {
            panic!()
        };
        let next: u64 = brief.trim().parse::<u64>().unwrap() + 1;
        let edit = Edit::Write {
            record: Box::new(ProjectRecord::Brief(next.to_string())),
            based_on: Some(now.revision),
        };
        let changed = store.change(&[edit], &ChangedBy::User).unwrap();
        tell(&format!("brief {next}"));
        let event = Body::ProjectChanged(ProjectChanged {
            by: ChangedBy::User,
            changes: changed.changes,
            during: vec![],
        });
        let saved = stream.add(vec![draft(&project(&project_id()), event)]);
        tell_saved(stream, &saved.unwrap());
    }
}

/// A screen never shows a number that is not saved.
fn follow(stream: &Stream) {
    let mut feed = stream.follow(0);
    loop {
        let Some(batch) = feed.next(Duration::from_secs(10)).unwrap() else {
            continue;
        };
        batch.check().unwrap();
        if let Some(event) = batch.events.last() {
            tell(&format!("event project {} {}", event.sequence, mark(event)));
        }
    }
}

// The side that ends it ------------------------------------------------------

/// What was confirmed to the process, over all of its lives.
#[derive(Default)]
struct Confirmed {
    /// By stream and `sequence`, what the event was.
    events: BTreeMap<(String, u64), String>,
    commands: BTreeSet<CommandId>,
    /// By turn and block, how many pieces.
    texts: HashMap<(String, String), u32>,
    brief: u64,
    upgraded: bool,
}

impl Confirmed {
    /// One more may have been saved, without time to say so.
    fn found(&self, brief: u64) {
        let confirmed = self.brief;
        assert!(
            brief == confirmed || brief == confirmed + 1,
            "the brief is {brief}, and {confirmed} was confirmed"
        );
    }
}

#[derive(Default)]
struct Tally {
    kills: usize,
    before_open: usize,
    in_upgrade: usize,
    interrupted: usize,
    repaired: usize,
    events: usize,
    commands: usize,
    saves: u64,
    upgrades: usize,
}

/// Random enough for this, and needs nothing else.
fn random(below: u64) -> u64 {
    let mark = fingerprint(EventId::new().as_str().as_bytes());
    u64::from_str_radix(&mark[..15], 16).unwrap() % below
}

fn up_to(wait: Duration) -> Duration {
    Duration::from_micros(random(1 + wait.as_micros() as u64))
}

fn fixture(to: &Path) {
    let from = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../tests/fixtures/projects/v1");
    for list in ["", "parts", "materials", "requirements", "tasks"] {
        fs::create_dir_all(to.join(list)).unwrap();
        for entry in fs::read_dir(from.join(list)).unwrap().map(Result::unwrap) {
            if entry.path().is_file() {
                fs::copy(entry.path(), to.join(list).join(entry.file_name())).unwrap();
            }
        }
    }
}

/// A project in the older format, to be upgraded.
fn old_project(root: &Path) -> PathBuf {
    let old = root.join("old");
    let _ = fs::remove_dir_all(&old);
    // Made elsewhere first, so that the process never finds half of it.
    let making = root.join("making");
    let _ = fs::remove_dir_all(&making);
    fixture(&making);
    fs::rename(making, &old).unwrap();
    old
}

/// When to end the process.
#[derive(Clone, Copy)]
enum When {
    /// This long after it was started.
    Starting(Duration),
    /// Once this many events are confirmed, and a moment later. Counting suits a
    /// slow disk as well as a fast one.
    Working(u64),
}

/// Starts the process, ends it after a while, and takes in what it said. Gives
/// how long it took to begin its work, if it came to that.
fn kill(when: When, root: &Path, confirmed: &mut Confirmed, tally: &mut Tally) -> Option<Duration> {
    let begun = Instant::now();
    let mut process = Command::new(std::env::current_exe().unwrap())
        .args(["--exact", "history::kills::process", "--test-threads=1"])
        .env("OPENFORM_KILL_TEST", root)
        .env("RUST_BACKTRACE", "0")
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .unwrap();
    let mut out = BufReader::new(process.stdout.take().unwrap());
    let mut errors = process.stderr.take().unwrap();
    // It must be read all the time, or the process would wait for us.
    let (tell_ready, ready) = mpsc::channel();
    let (said, took) = thread::scope(|s| {
        let said = s.spawn(move || {
            let mut said = String::new();
            let mut line = 0;
            while out.read_line(&mut said).unwrap() > 0 {
                let line_said = &said[line..];
                if line_said.contains("~interrupted ") || line_said.contains("~event ") {
                    let _ = tell_ready.send(begun.elapsed());
                }
                line = said.len();
            }
            said
        });
        let took = match when {
            When::Starting(wait) => {
                thread::sleep(wait);
                None
            }
            When::Working(events) => {
                let next = || ready.recv_timeout(Duration::from_secs(60)).ok();
                let took = next();
                let mut last = took;
                for _ in 0..events {
                    last = next();
                }
                // Somewhere on the way to the one after.
                if let (Some(took), Some(last)) = (took, last) {
                    let each = (last - took) / u32::try_from(events.max(1)).unwrap();
                    thread::sleep(up_to(each.max(Duration::from_millis(1))));
                }
                took
            }
        };
        assert!(
            process.try_wait().unwrap().is_none(),
            "it ended by itself: {}\n{}",
            {
                let mut words = String::new();
                let _ = errors.read_to_string(&mut words);
                words
            },
            root.display()
        );
        process.kill().unwrap();
        process.wait().unwrap();
        (said.join().unwrap(), took)
    });
    tally.kills += 1;
    let (mut opened, mut upgraded) = (false, false);
    // The last line may have been cut.
    let whole = said.rfind('\n').map_or("", |end| &said[..end]);
    for line in whole.lines().filter_map(|l| l.split_once('~')).map(|l| l.1) {
        let words: Vec<&str> = line.split(' ').collect();
        match words[..] {
            ["started"] => {}
            ["upgraded"] => upgraded = true,
            ["interrupted", n] => {
                opened = true;
                tally.interrupted += n.parse::<usize>().unwrap();
            }
            ["event", stream, sequence, mark] => {
                let key = (stream.into(), sequence.parse().unwrap());
                let before = confirmed.events.insert(key, mark.into());
                assert!(before.is_none_or(|b| b == mark), "two events {sequence}");
            }
            ["command", id] => {
                confirmed.commands.insert(id.parse().unwrap());
            }
            ["text", turn, block, pieces] => {
                let key = (turn.into(), block.into());
                confirmed.texts.insert(key, pieces.parse().unwrap());
            }
            ["found", n] => {
                let n = n.parse().unwrap();
                confirmed.found(n);
                confirmed.brief = n;
            }
            ["brief", n] => {
                let n = n.parse().unwrap();
                assert!(n > confirmed.brief, "brief {n} came twice");
                confirmed.brief = n;
                tally.saves += 1;
            }
            _ => panic!("{line}"),
        }
    }
    confirmed.upgraded = upgraded;
    tally.before_open += usize::from(!opened);
    tally.in_upgrade += usize::from(!upgraded);
    tally.upgrades += usize::from(upgraded);
    took
}

/// Opens everything as openform would, and compares it with what was confirmed.
fn check(root: &Path, confirmed: &Confirmed, tally: &mut Tally) {
    let history = History::new(&root.join("data"));
    let app = history.app().unwrap();
    let opened = history.project(&project_id(), Mode::Write).unwrap();
    assert_eq!((&app.damage, &opened.damage), (&None, &None));
    tally.repaired += usize::from(opened.interrupted > 0);
    // This also checks that there are no gaps.
    let events = read_all(&opened.stream);
    let app_events = read_all(&app.stream);
    for ((stream, sequence), mark_then) in &confirmed.events {
        let events = if stream == "app" {
            &app_events
        } else {
            &events
        };
        let now = events.get(usize::try_from(sequence - 1).unwrap());
        assert_eq!(
            now.map(mark).as_ref(),
            Some(mark_then),
            "{stream} event {sequence} was confirmed"
        );
    }
    for command in &confirmed.commands {
        assert_eq!(
            app.stream.claim(command).unwrap(),
            Claim::Unfinished,
            "it would run twice"
        );
    }
    check_turns(&events, confirmed);

    let (store, _) = ProjectStore::open(&root.join("arm")).unwrap();
    let brief: u64 = store.project().brief.trim().parse().unwrap();
    confirmed.found(brief);
    let old = root.join("old");
    if confirmed.upgraded {
        let files = folder::read_all(&old).unwrap().0;
        assert_eq!(folder::version(&files).unwrap(), PROJECT_SCHEMA_VERSION);
    }
    let (upgraded, _) = ProjectStore::open(&old).unwrap();
    let v1 = root.join("v1");
    if !v1.exists() {
        fixture(&v1);
    }
    let (expected, _) = ProjectStore::open(&v1).unwrap();
    assert_eq!(upgraded.project(), expected.project());
}

/// Every turn reads as a whole, however often openform was ended in the middle.
fn check_turns(events: &[Event], confirmed: &Confirmed) {
    #[derive(Default)]
    struct Turn {
        open: BTreeSet<String>,
        started: bool,
        ended: bool,
        texts: BTreeMap<String, (u32, String)>,
    }
    let mut turns: BTreeMap<String, Turn> = BTreeMap::new();
    let mut runs: BTreeMap<&RunId, bool> = BTreeMap::new();
    for event in events {
        if let Some(run) = &event.context.run_id {
            match event.known().unwrap() {
                Body::RunStarted(_) => assert_eq!(runs.insert(run, true), None),
                Body::RunEnded(_) => assert_eq!(runs.insert(run, false), Some(true)),
                _ => assert!(runs[run], "something follows the end of run {run}"),
            }
        }
        let Some(id) = &event.context.turn_id else {
            continue;
        };
        let turn = turns.entry(id.to_string()).or_default();
        assert!(!turn.ended, "something follows the end of turn {id}");
        let mut piece = |block: &str, first: u32, last: u32, words: &str| {
            let (next, all) = turn.texts.entry(block.into()).or_default();
            assert_eq!(*next, first, "pieces of {block} are missing in turn {id}");
            *next = last + 1;
            all.push_str(words);
        };
        match event.known().unwrap() {
            Body::TurnStarted(_) => {
                assert!(!turn.started);
                turn.started = true;
            }
            Body::TurnEnded(_) => {
                assert!(turn.open.is_empty(), "{:?} is open in {id}", turn.open);
                turn.ended = true;
            }
            Body::ToolStarted(x) => assert!(turn.open.insert(x.call.clone())),
            Body::ToolEnded(x) => assert!(turn.open.remove(&x.call)),
            Body::ApprovalRequested(x) => {
                assert!(turn.open.insert(x.approval_id.to_string()));
            }
            Body::ApprovalClosed(x) => {
                assert!(turn.open.remove(&x.approval_id.to_string()));
            }
            Body::ReplyText(x) => piece(&x.block, x.first_piece, x.last_piece, &x.text),
            Body::ToolOutput(x) => piece(&x.call, x.first_piece, x.last_piece, &x.text),
            other => panic!("{other:?}"),
        }
    }
    assert!(runs.values().all(|open| !open), "a run is open");
    for (id, turn) in &turns {
        assert!(turn.started && turn.ended, "turn {id} is not whole");
        for (block, (count, words)) in &turn.texts {
            let expected: String = (0..*count).map(|n| format!("{n} ")).collect();
            assert_eq!(*words, expected, "the text of {block} in turn {id}");
        }
    }
    for ((id, block), pieces) in &confirmed.texts {
        let saved = turns[id].texts.get(block).map_or(0, |(count, _)| *count);
        assert!(
            saved >= *pieces,
            "{block} in turn {id}: {saved} of {pieces}"
        );
    }
}

#[test]
fn nothing_confirmed_is_lost_when_the_process_is_killed() {
    let kills = std::env::var("OPENFORM_KILLS").map_or(KILLS, |n| n.parse().unwrap());
    let begun = Instant::now();
    let next = AtomicUsize::new(0);
    let total = Mutex::new(Tally::default());
    let workers = thread::available_parallelism()
        .map_or(2, |n| n.get())
        .min(4);
    thread::scope(|s| {
        for _ in 0..workers {
            s.spawn(|| {
                let mut tally = Tally::default();
                let mut to_start = Duration::from_millis(60);
                let mut place: Option<(TempDir, Confirmed, usize)> = None;
                while next.fetch_add(1, Ordering::Relaxed) < kills {
                    let (dir, confirmed, count) = place.get_or_insert_with(|| {
                        let dir = TempDir::new().unwrap();
                        fixture(&dir.path().join("arm"));
                        fs::write(dir.path().join("arm").join(BRIEF), "0").unwrap();
                        (dir, Confirmed::default(), 0)
                    });
                    old_project(dir.path());
                    // Most end in the middle of the work, and some while it starts.
                    let when = if random(3) == 0 {
                        When::Starting(up_to(to_start))
                    } else {
                        When::Working(random(80))
                    };
                    if let Some(took) = kill(when, dir.path(), confirmed, &mut tally) {
                        to_start = took;
                    }
                    *count += 1;
                    // Otherwise the next process finds it as it was left.
                    if *count == KILLS_EACH || random(2) == 0 {
                        check(dir.path(), confirmed, &mut tally);
                    }
                    if *count == KILLS_EACH {
                        tally.events += confirmed.events.len();
                        tally.commands += confirmed.commands.len();
                        place = None;
                    }
                }
                if let Some((dir, confirmed, _)) = place {
                    check(dir.path(), &confirmed, &mut tally);
                    tally.events += confirmed.events.len();
                    tally.commands += confirmed.commands.len();
                }
                let mut total = hold(&total);
                total.kills += tally.kills;
                total.before_open += tally.before_open;
                total.in_upgrade += tally.in_upgrade;
                total.interrupted += tally.interrupted;
                total.repaired += tally.repaired;
                total.events += tally.events;
                total.commands += tally.commands;
                total.saves += tally.saves;
                total.upgrades += tally.upgrades;
            });
        }
    });
    let t = hold(&total);
    println!(
        "{} kills in {:.0?}: {} before the upgrade was done, {} before the history was open.\n\
         Confirmed and all found again: {} events, {} commands, {} saves, {} upgrades.\n\
         {} things that a killed process left open were closed by the next one, and {} of the \
         checks found some.",
        t.kills,
        begun.elapsed(),
        t.in_upgrade,
        t.before_open,
        t.events,
        t.commands,
        t.saves,
        t.upgrades,
        t.interrupted,
        t.repaired,
    );
    // Otherwise this would have shown nothing.
    assert_eq!(t.kills, kills);
    assert!(t.events > kills && t.saves > 0 && t.upgrades > 0 && t.interrupted + t.repaired > 0);
}

/// Runs a process that only opens the history, and ends it while it does.
/// False when it was done before that.
fn kill_while_opening(root: &Path) -> bool {
    let mut process = Command::new(std::env::current_exe().unwrap())
        .args(["--exact", "history::kills::process", "--test-threads=1"])
        .env("OPENFORM_KILL_TEST", root)
        .env("OPENFORM_ONLY_OPEN", "1")
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .unwrap();
    let mut out = BufReader::new(process.stdout.take().unwrap());
    let mut line = String::new();
    while !line.contains("~started") {
        line.clear();
        assert!(out.read_line(&mut line).unwrap() > 0, "it never started");
    }
    // Opening takes some milliseconds. A slow machine needs a wider range.
    let begun = Instant::now();
    let wait = Duration::from_micros(random(if random(4) == 0 { 60_000 } else { 12_000 }));
    while begun.elapsed() < wait {
        std::hint::spin_loop();
    }
    process.kill().unwrap();
    process.wait().unwrap();
    let mut rest = String::new();
    out.read_to_string(&mut rest).unwrap();
    !rest.contains("~done")
}

#[test]
fn a_kill_while_a_history_is_made_or_repaired_leaves_a_whole_one() {
    let kills = std::env::var("OPENFORM_KILLS").map_or(KILLS, |n| n.parse().unwrap()) * 2;
    let id = project_id();
    let (whole, before) = super::tests::filled_for(&id, 100);
    let mut damaged = fs::read(whole.file(1)).unwrap();
    // The page that all of the events are found through.
    damaged[4096..8192].fill(0);
    let mut in_time = 0;
    for n in 0..kills {
        let place = super::tests::Place {
            dir: TempDir::new().unwrap(),
            id: id.clone(),
        };
        let repair = n % 2 == 0;
        if repair {
            fs::create_dir_all(place.folder()).unwrap();
            fs::write(place.file(1), &damaged).unwrap();
        }
        in_time += usize::from(kill_while_opening(place.dir.path()));
        let opened = place.history().project(&id, Mode::Write).unwrap();
        let events = read_all(&opened.stream);
        if repair {
            // One more, which tells the user.
            assert_eq!(events.len(), before.len() + 1);
            assert!(events.iter().zip(&before).all(|(a, b)| a == b));
            assert_eq!(fs::read(place.file(1)).unwrap(), damaged);
            assert!(!place.file(3).exists(), "it was repaired twice");
        } else {
            assert_eq!((opened.damage, events.len()), (None, 0));
        }
    }
    println!("{kills} kills while opening, {in_time} of them before it was done");
    assert!(in_time > 0);
}
