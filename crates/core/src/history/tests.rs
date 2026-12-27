use std::collections::BTreeMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::thread;
use std::time::{Duration, Instant};

use openform_contracts::command::{Answer, CommandResult, Reply};
use openform_contracts::event::{
    Context, Draft, Event, EventBody, ProviderKey, ProviderKeyParts, Source, StreamId,
};
use openform_contracts::id::{
    AgentId, ApprovalId, AttemptId, CommandId, ProjectId, RunId, SessionId, TaskId, TurnId,
};
use openform_contracts::kinds::*;
use openform_contracts::run::{AttemptState, Cost};
use openform_contracts::stream::{BATCH_LIMIT, PreviewOf};
use rusqlite::Connection;
use tempfile::TempDir;

use super::*;
use crate::ProjectStore;

// Helpers --------------------------------------------------------------------

pub fn project(id: &ProjectId) -> Context {
    Context {
        project_id: Some(id.clone()),
        ..Context::default()
    }
}

pub fn turn(id: &ProjectId) -> Context {
    Context {
        session_id: Some(SessionId::new()),
        turn_id: Some(TurnId::new()),
        ..project(id)
    }
}

pub fn draft(context: &Context, body: Body) -> Draft {
    Draft::new(Source::Test, jiff::Timestamp::now(), context.clone(), body)
}

pub fn started() -> Body {
    Body::TurnStarted(TurnStarted {
        prompt: "Make a lid".into(),
        asked_by: Asker::User,
    })
}

pub fn ended() -> Body {
    Body::TurnEnded(TurnEnded {
        outcome: TurnOutcome::Completed,
        problem: None,
        interrupted: false,
    })
}

pub fn tool(call: &str) -> Body {
    Body::ToolStarted(ToolStarted {
        call: call.into(),
        tool: ToolKind::Command,
        label: "make".into(),
        part_id: None,
    })
}

pub fn tool_ended(call: &str) -> Body {
    Body::ToolEnded(ToolEnded {
        call: call.into(),
        outcome: ToolOutcome::Completed,
        summary: None,
        files: None,
        interrupted: false,
    })
}

pub fn asked(id: &ApprovalId, asked_by: ApprovalAsker) -> Body {
    Body::ApprovalRequested(ApprovalRequested {
        approval_id: id.clone(),
        asked_by,
        call: None,
        title: "make".into(),
        details: ApprovalDetails::default(),
        choices: vec![Decision::AllowOnce, Decision::Refuse],
        for_run: None,
    })
}

pub fn text(context: &Context, of: PreviewOf, block: &str, text: &str) -> Text {
    Text {
        source: Source::Test,
        context: context.clone(),
        of,
        block: block.into(),
        text: text.into(),
    }
}

fn note(id: &ProjectId, n: usize) -> Draft {
    draft(
        &project(id),
        Body::TestRecorded(TestRecorded {
            tested: vec![],
            name: format!("test {n}"),
            passed: true,
            evidence: "é \u{0} \"quoted\" \n 🙂 ".repeat(8),
        }),
    )
}

fn connected() -> Body {
    Body::ConnectionOpened(ConnectionOpened {
        provider: "codex".into(),
        program: "codex".into(),
        version: None,
        can_resume: true,
    })
}

pub fn read_all(stream: &Stream) -> Vec<Event> {
    let mut all: Vec<Event> = Vec::new();
    loop {
        let batch = stream.read(all.len() as u64).unwrap();
        batch.check().unwrap();
        if batch.events.is_empty() {
            assert_eq!(all.len() as u64, batch.head);
            return all;
        }
        all.extend(batch.events);
    }
}

fn kinds(events: &[Event]) -> Vec<&'static str> {
    events.iter().map(|e| e.known().unwrap().kind()).collect()
}

pub struct Place {
    pub dir: TempDir,
    pub id: ProjectId,
}

impl Place {
    fn new() -> Self {
        Self {
            dir: TempDir::new().unwrap(),
            id: ProjectId::new(),
        }
    }

    pub fn history(&self) -> History {
        History::new(self.dir.path())
    }

    fn open(&self) -> Opened {
        self.history().project(&self.id, Mode::Write).unwrap()
    }

    /// Opens it, and nothing was wrong.
    fn fine(&self) -> Stream {
        let opened = self.open();
        assert_eq!((opened.damage, opened.interrupted), (None, 0));
        opened.stream
    }

    pub fn folder(&self) -> PathBuf {
        self.dir
            .path()
            .join("history/projects")
            .join(self.id.as_str())
    }

    pub fn file(&self, n: u32) -> PathBuf {
        self.folder().join(format!("events-{n}.db"))
    }
}

// Saving and reading ---------------------------------------------------------

#[test]
fn events_come_back_as_they_were_saved() {
    let place = Place::new();
    let stream = place.fine();
    let drafts: Vec<Draft> = (0..3).map(|n| note(&place.id, n)).collect();
    let saved = stream.add(drafts.clone()).unwrap();
    let expected: Vec<Event> = drafts
        .into_iter()
        .zip(1..)
        .map(|(d, n)| d.commit(n))
        .collect();
    assert_eq!(
        saved,
        expected.iter().cloned().map(Saved::New).collect::<Vec<_>>()
    );
    assert_eq!(read_all(&stream), expected);
    stream.close().unwrap();
    let stream = place.fine();
    assert_eq!(read_all(&stream), expected);
    assert_eq!(stream.read(2).unwrap().events, expected[2..]);
    assert_eq!(stream.read(9).unwrap().events, []);
}

#[test]
fn many_writers_leave_no_gap() {
    let place = Place::new();
    let app = place.history().app().unwrap().stream;
    // A second window, with a history of its own to the same file.
    let other = place.history().app().unwrap().stream;
    let mut feed = app.follow(0);
    thread::scope(|s| {
        // One that watches gets everyone's, in order.
        s.spawn(move || {
            let mut seen = 0;
            while seen < 400 {
                let batch = feed.next(Duration::from_secs(10)).unwrap().unwrap();
                batch.check().unwrap();
                assert_eq!(batch.events[0].sequence, seen + 1);
                seen = batch.events.last().unwrap().sequence;
            }
        });
        for n in 0..8 {
            let stream = if n % 2 == 0 { &app } else { &other };
            s.spawn(move || {
                let mut last = 0;
                for _ in 0..25 {
                    let id = ApprovalId::new();
                    let drafts = vec![
                        draft(&Context::default(), asked(&id, ApprovalAsker::Openform)),
                        draft(&Context::default(), connected()),
                    ];
                    for saved in stream.add(drafts).unwrap() {
                        let Saved::New(event) = saved else { panic!() };
                        assert!(event.sequence > last);
                        last = event.sequence;
                    }
                }
            });
        }
    });
    let events = read_all(&app);
    assert_eq!(events.len(), 400);
    // What was added together stays together.
    for pair in events.chunks(2) {
        assert_eq!(kinds(pair), ["approval.requested", "connection.opened"]);
    }
}

#[test]
fn a_reader_misses_nothing_that_another_window_added_in_between() {
    let place = Place::new();
    let one = place.history().app().unwrap().stream;
    let two = place.history().app().unwrap().stream;
    let mut feed = one.follow(0);
    for stream in [&one, &two, &one, &two, &two, &one] {
        stream
            .add(vec![draft(&Context::default(), connected())])
            .unwrap();
    }
    let mut seen: Vec<u64> = Vec::new();
    while seen.last() != Some(&6) {
        let batch = feed.next(Duration::from_secs(10)).unwrap().unwrap();
        seen.extend(batch.events.iter().map(|e| e.sequence));
    }
    assert_eq!(seen, [1, 2, 3, 4, 5, 6]);
}

#[test]
fn a_repeat_is_left_out() {
    let place = Place::new();
    let stream = place.fine();
    let one = note(&place.id, 1);
    stream.add(vec![one.clone()]).unwrap();
    assert_eq!(
        stream.add(vec![one.clone(), one]).unwrap(),
        [Saved::Repeat(1), Saved::Repeat(1)]
    );

    // The same tool name in two turns is two tools. Twice in one turn is one.
    let key = |turn| {
        ProviderKey::new(ProviderKeyParts {
            provider: "codex",
            session: "s",
            turn: Some(turn),
            kind: "tool.started",
            item: Some("call-1"),
            position: 0,
        })
    };
    let keyed = |turn_key| {
        let mut context = turn(&place.id);
        context.provider_key = key(turn_key);
        draft(&context, tool("call-1"))
    };
    let saved = stream
        .add(vec![keyed("t1"), keyed("t2"), keyed("t1")])
        .unwrap();
    assert!(matches!(
        saved[..],
        [Saved::New(_), Saved::New(_), Saved::Repeat(2)]
    ));
    assert_eq!(read_all(&stream).len(), 3);
}

#[test]
fn what_does_not_belong_is_refused_whole() {
    let place = Place::new();
    let stream = place.fine();
    let bad = [
        // A turn without a session, another project's, the app's, and a giant.
        draft(&project(&place.id), started()),
        note(&ProjectId::new(), 1),
        draft(&Context::default(), connected()),
        draft(
            &project(&place.id),
            Body::TestRecorded(TestRecorded {
                tested: vec![],
                name: "x".into(),
                passed: true,
                evidence: "x".repeat(300_000),
            }),
        ),
    ];
    for bad in bad {
        let error = stream.add(vec![note(&place.id, 1), bad]).unwrap_err();
        assert!(matches!(error, HistoryError::Invalid(_)), "{error}");
    }
    assert_eq!(read_all(&stream), []);
}

#[test]
fn what_a_newer_openform_wrote_is_kept_and_marked() {
    let place = Place::new();
    place.fine().add(vec![note(&place.id, 1)]).unwrap();
    let id = place.id.as_str();
    let newer = [
        format!(
            r#"{{"event_id":"a","sequence":0,"timestamp":"2027-01-01T00:00:00Z","source":"live","schema_version":1,"project_id":"{id}","new_field":7,"kind":"lease.taken","payload":{{"x":1}}}}"#
        ),
        format!(
            r#"{{"event_id":"b","sequence":0,"timestamp":"2027-01-01T00:00:00Z","source":"dream","schema_version":9,"project_id":"{id}","kind":"test.recorded","payload":[]}}"#
        ),
    ];
    let db = Connection::open(place.file(1)).unwrap();
    for json in &newer {
        db.execute(
            "INSERT INTO events (event_id, checksum, event)
             VALUES (json_extract(?1, '$.event_id'), ?2, ?1)",
            (json, db::checksum(json.as_bytes())),
        )
        .unwrap();
    }
    drop(db);
    let check = |stream: &Stream| {
        let events = read_all(stream);
        assert!(events[0].known().is_some());
        for (event, kind) in events[1..3].iter().zip(["lease.taken", "test.recorded"]) {
            assert!(event.known().is_none());
            let sent = serde_json::to_value(event).unwrap();
            assert_eq!(
                (&sent["unreadable"], &sent["kind"]),
                (&true.into(), &kind.into())
            );
        }
        assert_eq!(events[2].source, Source::Other);
    };
    check(&place.fine());

    // A repair keeps their exact words, even those this version cannot use.
    fs::write(place.folder().join("suspect"), "").unwrap();
    let opened = place.open();
    assert_eq!(opened.damage.unwrap().saved, 3);
    check(&opened.stream);
    let db = Connection::open(place.file(2)).unwrap();
    let kept: Vec<String> = db
        .prepare("SELECT event FROM events WHERE sequence IN (2, 3) ORDER BY sequence")
        .unwrap()
        .query_map([], |row| row.get(0))
        .unwrap()
        .map(Result::unwrap)
        .collect();
    assert_eq!(kept, newer);
}

#[test]
fn a_newer_format_is_not_touched() {
    let place = Place::new();
    drop(place.fine());
    let db = Connection::open(place.file(1)).unwrap();
    db.pragma_update(None, "user_version", 2).unwrap();
    drop(db);
    let Err(error) = place.history().project(&place.id, Mode::Write) else {
        panic!()
    };
    assert_eq!(error, HistoryError::Newer { found: 2, known: 1 });
    assert!(!place.file(2).exists());
}

#[test]
fn a_window_that_reads_cannot_write_but_follows() {
    let place = Place::new();
    let stream = place.fine();
    let window = place.history().project(&place.id, Mode::Read).unwrap();
    // It did not take the writer for someone who is gone.
    let context = turn(&place.id);
    stream.add(vec![draft(&context, started())]).unwrap();
    let again = place.history().project(&place.id, Mode::Read).unwrap();
    assert_eq!((window.interrupted, again.interrupted), (0, 0));

    let refused = window.stream.add(vec![note(&place.id, 1)]);
    assert_eq!(refused, Err(HistoryError::ReadOnly));
    let mut feed = window.stream.follow(0);
    let mut seen = 0;
    for expected in 1..=2 {
        // Short waits, as a shell that also does other things would use.
        let begun = Instant::now();
        while seen < expected {
            assert!(begun.elapsed() < Duration::from_secs(20), "it sees nothing");
            if let Some(batch) = feed.next(Duration::from_millis(50)).unwrap() {
                batch.check().unwrap();
                seen += batch.events.len();
            }
        }
        stream.add(vec![note(&place.id, 2)]).unwrap();
    }
}

#[test]
fn names_that_differ_only_in_case_stay_apart_in_any_folder() {
    let dir = TempDir::new().unwrap();
    let data = dir.path().join("Zoë's data ünïcode");
    let ids: [ProjectId; 3] = ["Arm", "arm", "ARM"].map(|id| id.parse().unwrap());
    for id in &ids {
        let opened = History::new(&data).project(id, Mode::Write).unwrap();
        opened.stream.add(vec![note(id, 1)]).unwrap();
    }
    for id in &ids {
        let opened = History::new(&data).project(id, Mode::Write).unwrap();
        assert_eq!(read_all(&opened.stream).len(), 1);
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let mode = fs::metadata(data.join("history")).unwrap().permissions();
        assert_eq!(mode.mode() & 0o777, 0o700);
    }
}

#[test]
fn a_session_says_whom_its_events_are_for() {
    let place = Place::new();
    let ready = |resumed| {
        Body::SessionReady(SessionReady {
            provider: "codex".into(),
            resumed,
            model: None,
        })
    };
    let plain = turn(&place.id);
    let mut full = Context {
        run_id: Some(RunId::new()),
        task_id: Some(TaskId::new()),
        attempt_id: Some(AttemptId::new()),
        agent_id: Some(AgentId::new()),
        ..plain.clone()
    };
    let stream = place.fine();
    // Before it is ready, nothing is known.
    stream.add(vec![draft(&plain, tool("early"))]).unwrap();
    // It counts for what comes with it, and for what comes later.
    stream
        .add(vec![draft(&full, ready(false)), draft(&plain, started())])
        .unwrap();
    stream
        .text(text(&plain, PreviewOf::Reply, "a", "words"))
        .unwrap();
    stream.add(vec![draft(&plain, tool("t"))]).unwrap();
    let events = read_all(&stream);
    assert_eq!(events[0].context, plain);
    assert_eq!(events.len(), 5);
    assert!(events[1..].iter().all(|e| e.context == full));

    // Another agent in the same session is a mistake.
    let wrong = Context {
        agent_id: Some(AgentId::new()),
        ..plain.clone()
    };
    let error = stream.add(vec![draft(&wrong, tool("x"))]).unwrap_err();
    assert!(error.to_string().contains("another agent"), "{error}");
    let error = stream.text(text(&wrong, PreviewOf::Reply, "a", "x"));
    assert!(matches!(error, Err(HistoryError::Invalid(_))));
    // Someone else's session is not concerned.
    let other = turn(&place.id);
    stream.add(vec![draft(&other, tool("x"))]).unwrap();
    drop(stream);

    // What a crash left open is closed in the same names, and a later window
    // still knows them, even after a repair.
    fs::write(place.folder().join("suspect"), "").unwrap();
    let opened = place.open();
    assert_eq!(opened.interrupted, 4);
    let last = read_all(&opened.stream).pop().unwrap();
    assert_eq!(
        (last.context.clone(), last.source),
        (full.clone(), Source::Test)
    );
    opened
        .stream
        .add(vec![draft(&plain, ready(true)), draft(&plain, tool("u"))])
        .unwrap();
    assert_eq!(read_all(&opened.stream).pop().unwrap().context, full);
    // It can be resumed for a new attempt.
    full.attempt_id = Some(AttemptId::new());
    opened.stream.add(vec![draft(&full, ready(true))]).unwrap();
    opened.stream.add(vec![draft(&plain, tool("v"))]).unwrap();
    assert_eq!(read_all(&opened.stream).pop().unwrap().context, full);
}

// Text -----------------------------------------------------------------------

#[test]
fn text_is_shown_at_once_and_saved_joined() {
    let place = Place::new();
    let stream = place.fine();
    let context = turn(&place.id);
    let mut feed = stream.follow(0);
    let begun = Instant::now();
    for word in ["One ", "two ", "three"] {
        stream
            .text(text(&context, PreviewOf::Reply, "a", word))
            .unwrap();
    }
    let batch = feed.next(Duration::from_secs(5)).unwrap().unwrap();
    assert_eq!((batch.events.len(), batch.head), (0, 0), "not saved yet");
    let pieces: Vec<_> = batch.previews.iter().map(|p| (p.piece, &*p.text)).collect();
    assert_eq!(pieces, [(0, "One "), (1, "two "), (2, "three")]);

    let batch = feed.next(Duration::from_secs(5)).unwrap().unwrap();
    let took = begun.elapsed();
    let Some(Body::ReplyText(joined)) = batch.events[0].known() else {
        panic!("{batch:?}")
    };
    assert_eq!(
        (joined.first_piece, joined.last_piece, &*joined.text),
        (0, 2, "One two three")
    );
    assert!(took >= Duration::from_millis(150), "{took:?}");
    assert_eq!(batch.previews, []);
    // The promise is 250 ms. A test machine with a busy disk gets some more.
    let begun = Instant::now();
    stream.add(vec![note(&place.id, 1)]).unwrap();
    let slow = begun.elapsed() * 5;
    assert!(took < Duration::from_millis(700) + slow, "{took:?}");
    // Someone who comes later gets the saved text, and not the pieces again.
    let mut late = stream.follow(0);
    let batch = late.next(Duration::from_secs(5)).unwrap().unwrap();
    assert_eq!((batch.events.len(), batch.previews.len()), (2, 0));
    assert_eq!(late.next(Duration::from_millis(20)), Ok(None));
}

#[test]
fn text_is_saved_before_what_follows_it() {
    let place = Place::new();
    let stream = place.fine();
    let (one, two) = (turn(&place.id), turn(&place.id));
    let say = |context: &Context, of, block: &str, words: &str| {
        stream.text(text(context, of, block, words)).unwrap();
    };
    say(&one, PreviewOf::Reply, "a", "first");
    say(&two, PreviewOf::Reply, "a", "elsewhere");
    stream.add(vec![draft(&one, tool("t"))]).unwrap();
    say(&one, PreviewOf::ToolOutput, "t", "output");
    stream
        .add(vec![draft(&one, tool_ended("t")), draft(&one, ended())])
        .unwrap();
    // Closing saves the rest.
    stream.close().unwrap();
    let mut events = read_all(&place.fine());
    // The other session is saved when its own time comes.
    let elsewhere: Vec<_> = events
        .extract_if(.., |e| e.context.turn_id == two.turn_id)
        .collect();
    assert!(
        matches!(elsewhere[..], [Event { body: EventBody::Known(Body::ReplyText(ref x)), .. }] if x.text == "elsewhere")
    );
    assert_eq!(
        kinds(&events),
        [
            "reply.text",
            "tool.started",
            "tool.output",
            "tool.ended",
            "turn.ended"
        ]
    );
}

#[test]
fn a_lot_of_text_does_not_wait() {
    let place = Place::new();
    let stream = place.fine();
    let context = turn(&place.id);
    let mut feed = stream.follow(0);
    // Letters of three bytes, so that a careless cut would land inside one.
    let long = "€".repeat(100_000);
    let begun = Instant::now();
    stream
        .text(text(&context, PreviewOf::ToolOutput, "t", &long))
        .unwrap();
    let mut events = Vec::new();
    let mut joined = String::new();
    while joined.len() < long.len() {
        let batch = feed.next(Duration::from_secs(5)).unwrap().unwrap();
        batch.check().unwrap();
        for event in batch.events {
            let Some(Body::ToolOutput(x)) = event.known() else {
                panic!()
            };
            assert_eq!(x.first_piece as usize, events.len());
            joined.push_str(&x.text);
            events.push(x.last_piece);
        }
    }
    println!("300 KB in {:?}", begun.elapsed());
    assert_eq!(joined, long);
    assert!(events.len() >= 9);
}

#[test]
fn thinking_never_reaches_the_disk() {
    let place = Place::new();
    let stream = place.fine();
    let context = turn(&place.id);
    let mut feed = stream.follow(0);
    for (of, words) in [
        (PreviewOf::Thinking, "SECRETTHOUGHT"),
        (PreviewOf::Reply, "SPOKENWORDS"),
    ] {
        stream.text(text(&context, of, "a", words)).unwrap();
    }
    let batch = feed.next(Duration::from_secs(5)).unwrap().unwrap();
    assert_eq!(batch.previews.len(), 2);
    stream.add(vec![draft(&context, ended())]).unwrap();
    assert_eq!(kinds(&read_all(&stream)), ["reply.text", "turn.ended"]);
    let on_disk = |words: &str| {
        fs::read_dir(place.folder()).unwrap().any(|file| {
            let bytes = fs::read(file.unwrap().path()).unwrap_or_default();
            bytes.windows(words.len()).any(|w| w == words.as_bytes())
        })
    };
    assert!(on_disk("SPOKENWORDS"), "the search works");
    assert!(!on_disk("SECRETTHOUGHT"));
    stream.close().unwrap();
    assert!(!on_disk("SECRETTHOUGHT"));
}

// The live feed --------------------------------------------------------------

#[test]
fn a_slow_reader_misses_nothing() {
    let place = Place::new();
    let stream = place.fine();
    let count = 11_000;
    let (mut slow, mut late) = (stream.follow(0), None);
    thread::scope(|s| {
        s.spawn(|| {
            for start in (0..count).step_by(100) {
                let drafts = (start..start + 100).map(|n| note(&place.id, n)).collect();
                stream.add(drafts).unwrap();
            }
        });
        let mut last = 0;
        while last < count as u64 {
            let batch = slow.next(Duration::from_secs(10)).unwrap().unwrap();
            batch.check().unwrap();
            assert!(batch.events.len() <= BATCH_LIMIT);
            assert_eq!(batch.events[0].sequence, last + 1);
            last = batch.events.last().unwrap().sequence;
            if late.is_none() {
                late = Some(stream.follow(last));
                thread::sleep(Duration::from_millis(500));
            }
        }
    });
    // One that starts in the middle, after most of it is no longer held.
    let mut feed = stream.follow(17);
    let first = feed.next(Duration::ZERO).unwrap().unwrap();
    assert_eq!(first.events[0].sequence, 18);
    assert_eq!(first.head, count as u64);
}

#[test]
fn a_burst_becomes_few_batches() {
    let place = Place::new();
    let stream = place.fine();
    let context = turn(&place.id);
    let mut feed = stream.follow(0);
    let begun = Instant::now();
    let done = std::sync::atomic::AtomicBool::new(false);
    let (batches, pieces) = thread::scope(|s| {
        s.spawn(|| {
            while begun.elapsed() < Duration::from_millis(400) {
                stream
                    .text(text(&context, PreviewOf::Thinking, "a", "x"))
                    .unwrap();
                thread::sleep(Duration::from_micros(200));
            }
            done.store(true, std::sync::atomic::Ordering::SeqCst);
        });
        let (mut batches, mut pieces) = (0, 0);
        while !done.load(std::sync::atomic::Ordering::SeqCst) {
            if let Some(batch) = feed.next(Duration::from_millis(20)).unwrap() {
                batches += 1;
                pieces += batch.previews.len();
            }
        }
        (batches, pieces)
    });
    println!("{pieces} pieces in {batches} batches");
    assert!(batches as u128 <= begun.elapsed().as_millis() / 8 + 1);
    assert!(pieces > batches);
}

#[test]
fn a_feed_ends_with_its_stream() {
    let place = Place::new();
    let stream = place.fine();
    let mut feed = stream.follow(0);
    assert_eq!(feed.next(Duration::from_millis(10)), Ok(None));
    let waiting = thread::spawn(move || {
        let first = feed.next(Duration::from_secs(20)).unwrap().unwrap();
        (first.events.len(), feed.next(Duration::from_secs(20)))
    });
    stream.add(vec![note(&place.id, 1)]).unwrap();
    stream.close().unwrap();
    assert_eq!(waiting.join().unwrap(), (1, Err(HistoryError::Closed)));
}

// After a crash --------------------------------------------------------------

/// Goes away without closing anything, as far as the next opening can tell.
fn leave_open(place: &Place, context: &Context, approval: &ApprovalId) {
    let stream = place.fine();
    stream
        .add(vec![
            draft(context, started()),
            draft(context, tool("done")),
            draft(context, tool_ended("done")),
            draft(context, tool("open")),
            draft(context, asked(approval, ApprovalAsker::Agent)),
        ])
        .unwrap();
}

#[test]
fn what_was_interrupted_is_closed_once_and_in_order() {
    let place = Place::new();
    let mut context = turn(&place.id);
    context.agent_id = Some(AgentId::new());
    let approval = ApprovalId::new();
    leave_open(&place, &context, &approval);

    let opened = place.open();
    assert_eq!(opened.interrupted, 3);
    let events = read_all(&opened.stream);
    let added = &events[5..];
    assert_eq!(
        kinds(added),
        ["approval.closed", "tool.ended", "turn.ended"]
    );
    for event in added {
        assert_eq!((&event.context, event.source), (&context, Source::Test));
        event.check().unwrap();
    }
    let bodies: Vec<_> = added.iter().map(|e| e.known().unwrap()).collect();
    let [
        Body::ApprovalClosed(a),
        Body::ToolEnded(t),
        Body::TurnEnded(e),
    ] = bodies[..]
    else {
        panic!()
    };
    assert_eq!(
        (&a.approval_id, a.outcome, a.decision, a.interrupted),
        (&approval, ApprovalOutcome::Withdrawn, None, true)
    );
    assert_eq!(
        (&*t.call, t.outcome, t.interrupted),
        ("open", ToolOutcome::Failed, true)
    );
    assert_eq!((e.outcome, e.interrupted), (TurnOutcome::Failed, true));
    drop(opened);
    // Once only.
    assert_eq!(read_all(&place.fine()).len(), 8);
}

#[test]
fn a_run_is_closed_after_everything_in_it() {
    let place = Place::new();
    let run = Context {
        run_id: Some(RunId::new()),
        ..project(&place.id)
    };
    let attempt = |helps: Option<AttemptId>| {
        let context = Context {
            task_id: Some(TaskId::new()),
            attempt_id: Some(AttemptId::new()),
            agent_id: Some(AgentId::new()),
            ..run.clone()
        };
        let body = Body::AttemptStarted(AttemptStarted {
            title: "Lid".into(),
            from: Asker::User,
            helps,
            continues: None,
        });
        (context.clone(), draft(&context, body))
    };
    let run_started = Body::RunStarted(RunStarted {
        name: "Build the arm".into(),
        started_by: Asker::User,
    });
    let stream = place.fine();
    // An adapter cannot begin a run.
    let error = stream
        .add(vec![draft(&run, run_started.clone())])
        .unwrap_err();
    assert!(error.to_string().contains("run.started"), "{error}");
    stream.add_as_core(vec![draft(&run, run_started)]).unwrap();
    let (lead, first) = attempt(None);
    let (helper, second) = attempt(lead.attempt_id.clone());
    let turn = Context {
        session_id: Some(SessionId::new()),
        turn_id: Some(TurnId::new()),
        ..helper.clone()
    };
    stream
        .add(vec![first, second, draft(&turn, started())])
        .unwrap();
    drop(stream);

    let opened = place.open();
    assert_eq!(opened.interrupted, 4);
    let events = read_all(&opened.stream);
    let added = &events[4..];
    assert_eq!(
        kinds(added),
        ["turn.ended", "attempt.ended", "attempt.ended", "run.ended"]
    );
    for (event, context) in added.iter().zip([&turn, &helper, &lead, &run]) {
        assert_eq!(&event.context, context);
        event.check().unwrap();
    }
    let Some(Body::AttemptEnded(ended)) = added[1].known() else {
        panic!()
    };
    assert_eq!(ended.state, AttemptState::Interrupted);
    assert!(matches!(ended.cost, Cost::Unknown { .. }));
    let Some(Body::RunEnded(ended)) = added[3].known() else {
        panic!()
    };
    assert!(ended.interrupted);
}

#[test]
fn another_window_that_still_works_is_not_interrupted() {
    let place = Place::new();
    let app = || place.history().app().unwrap();
    let one = app();
    one.stream
        .add(vec![draft(&Context::default(), connected())])
        .unwrap();
    let two = app();
    assert_eq!(two.interrupted, 0);
    two.stream
        .add(vec![draft(&Context::default(), connected())])
        .unwrap();
    drop(one);
    // Only what the first one left. The second is still connected.
    let three = app();
    assert_eq!(three.interrupted, 1);
    assert_eq!(
        kinds(&read_all(&three.stream)),
        [
            "connection.opened",
            "connection.opened",
            "connection.closed"
        ]
    );
    drop((two, three));
    let last = app();
    assert_eq!(last.interrupted, 1);
    let locks = fs::read_dir(place.dir.path().join("history/app"))
        .unwrap()
        .filter(|f| {
            let name = f.as_ref().unwrap().file_name();
            name.to_str().unwrap().starts_with("writer-")
        })
        .count();
    assert_eq!(locks, 1, "old locks are tidied away");
}

#[test]
fn a_command_runs_once_even_after_a_restart() {
    let place = Place::new();
    let app = || place.history().app().unwrap().stream;
    let (done, cut_short) = (CommandId::new(), CommandId::new());
    let reply = Reply {
        command_id: done.clone(),
        result: CommandResult::Done {
            answer: Answer::Turn(TurnId::new()),
        },
    };
    let stream = app();
    assert_eq!(stream.claim(&done), Ok(Claim::Run));
    assert_eq!(stream.claim(&cut_short), Ok(Claim::Run));
    stream.answered(&reply).unwrap();
    drop(stream);
    let stream = app();
    assert_eq!(
        stream.claim(&done),
        Ok(Claim::Answered(Box::new(reply.clone())))
    );
    assert_eq!(stream.claim(&cut_short), Ok(Claim::Unfinished));
    drop(stream);

    // A repair remembers it too.
    fs::write(place.dir.path().join("history/app/suspect"), "").unwrap();
    let stream = app();
    assert_eq!(stream.claim(&done), Ok(Claim::Answered(Box::new(reply))));
    assert_eq!(stream.claim(&cut_short), Ok(Claim::Unfinished));

    // After a month nobody asks any more.
    stream
        .sql("UPDATE commands SET claimed_at = claimed_at - 31 * 86400")
        .unwrap();
    drop(stream);
    assert_eq!(app().claim(&done), Ok(Claim::Run));
}

#[test]
fn a_snapshot_saves_reading_from_the_start() {
    let place = Place::new();
    let stream = place.fine();
    let notes = (0..10).map(|n| note(&place.id, n)).collect();
    stream.add(notes).unwrap();
    let state = serde_json::json!({ "passed": 6 });
    assert_eq!(stream.snapshot("tests", 1), Ok(None));
    stream.save_snapshot("tests", 1, 3, &state).unwrap();
    stream.save_snapshot("tests", 1, 6, &state).unwrap();
    assert!(stream.save_snapshot("tests", 1, 11, &state).is_err());
    drop(stream);
    let stream = place.fine();
    let (at, found) = stream.snapshot("tests", 1).unwrap().unwrap();
    assert_eq!((at, found), (6, state));
    assert_eq!(stream.read(at).unwrap().events.len(), 4);
    // The view has changed since.
    assert_eq!(stream.snapshot("tests", 2), Ok(None));
}

#[test]
fn a_snapshot_may_hold_what_another_window_added() {
    let place = Place::new();
    let (one, two) = (
        place.history().app().unwrap().stream,
        place.history().app().unwrap().stream,
    );
    one.add(vec![draft(&Context::default(), connected())])
        .unwrap();
    let state = serde_json::json!({});
    two.save_snapshot("tests", 1, 1, &state).unwrap();
    assert!(two.save_snapshot("tests", 1, 2, &state).is_err());
}

#[test]
fn an_old_ready_that_arrives_again_changes_nothing() {
    let place = Place::new();
    let stream = place.fine();
    let plain = turn(&place.id);
    let ready = |n| {
        let context = Context {
            attempt_id: Some(AttemptId::new()),
            provider_key: ProviderKey::new(ProviderKeyParts {
                provider: "codex",
                session: "s",
                turn: Some("t"),
                kind: "session.ready",
                item: Some(n),
                position: 0,
            }),
            ..plain.clone()
        };
        let body = Body::SessionReady(SessionReady {
            provider: "codex".into(),
            resumed: false,
            model: None,
        });
        draft(&context, body)
    };
    let (old, new, newest) = (ready("1"), ready("2"), ready("3"));
    // Named by its provider alone, as after a restart.
    let again = |d: &Draft| draft(&d.context, d.body.clone());
    let whose = |drafts| {
        stream.add(drafts).unwrap();
        read_all(&stream).pop().unwrap().context.attempt_id
    };
    stream.add(vec![old.clone()]).unwrap();
    stream.add(vec![new.clone()]).unwrap();
    let got = whose(vec![again(&old), draft(&plain, tool("a"))]);
    assert_eq!(got, new.context.attempt_id);
    // Also when all of it comes at once.
    let got = whose(vec![
        newest.clone(),
        again(&new),
        ready("4"),
        again(&newest),
        draft(&plain, tool("b")),
    ]);
    let events = read_all(&stream);
    assert_eq!(got, events[events.len() - 2].context.attempt_id);
    assert_ne!(got, newest.context.attempt_id);
    assert_eq!(whose(vec![draft(&plain, tool("c"))]), got);
}

#[test]
fn a_moved_or_edited_project_keeps_its_history_and_an_independent_copy_starts_anew() {
    let dir = TempDir::new().unwrap();
    let (here, there) = (dir.path().join("arm"), dir.path().join("moved arm"));
    let (store, _) = ProjectStore::create(&here, "Arm", jiff::Timestamp::now()).unwrap();
    let id = store.project().manifest.id.clone();
    let history = History::new(&dir.path().join("data"));
    let stream = history.project(&id, Mode::Write).unwrap().stream;
    stream.add(vec![note(&id, 1)]).unwrap();
    drop(store);
    // While its history is open.
    fs::rename(&here, &there).unwrap();
    fs::write(there.join("brief.md"), "Edited elsewhere").unwrap();
    stream.add(vec![note(&id, 2)]).unwrap();
    drop(stream);

    let (mut store, _) = ProjectStore::open(&there).unwrap();
    assert_eq!(store.project().brief, "Edited elsewhere");
    let old = &store.project().manifest.id;
    let stream = history.project(old, Mode::Write).unwrap().stream;
    assert_eq!(read_all(&stream).len(), 2);
    let new = store.make_independent().unwrap();
    let fresh = history.project(&new, Mode::Write).unwrap().stream;
    assert_eq!((read_all(&fresh).len(), read_all(&stream).len()), (0, 2));
}

// Damage ---------------------------------------------------------------------

/// Closes everything, so that all of it is in the one file.
fn filled(count: usize) -> (Place, Vec<Event>) {
    filled_for(&ProjectId::new(), count)
}

pub fn filled_for(id: &ProjectId, count: usize) -> (Place, Vec<Event>) {
    let place = Place {
        dir: TempDir::new().unwrap(),
        id: id.clone(),
    };
    let stream = place.fine();
    for start in (0..count).step_by(50) {
        let mut drafts: Vec<_> = (start..start + 50).map(|n| note(&place.id, n)).collect();
        // One long enough to go on in other pages.
        drafts[7] = draft(
            &project(&place.id),
            Body::TestRecorded(TestRecorded {
                tested: vec![],
                name: "long".into(),
                passed: true,
                evidence: "0123456789".repeat(1500 + start),
            }),
        );
        stream.add(drafts).unwrap();
    }
    let events = read_all(&stream);
    stream.close().unwrap();
    assert!(!place.folder().join("events-1.db-wal").exists());
    (place, events)
}

/// Opens it after some harm was done, and gives how many events came back.
fn repaired(place: &Place, before: &[Event], what: &str) -> usize {
    let harmed = fs::read(place.file(1)).unwrap();
    let opened = place.open();
    let Some(damage) = opened.damage else {
        // Harm to an unused part of the file is no harm.
        assert_eq!(read_all(&opened.stream), before, "{what}");
        return before.len();
    };
    assert_eq!(damage.kept, place.file(1));
    assert_eq!(
        fs::read(&damage.kept).unwrap(),
        harmed,
        "{what}: the damaged file changed"
    );
    let events = read_all(&opened.stream);
    let (told, rest) = events.split_last().unwrap();
    let Some(Body::ProblemReported(told)) = told.known() else {
        panic!("{what}: nobody was told")
    };
    assert!(told.problem.message.contains("may be incomplete"));
    assert_eq!(rest.len() as u64, damage.saved, "{what}");
    // Whatever came back is exactly what was there, and in order.
    let was: BTreeMap<_, _> = before.iter().map(|e| (&e.event_id, e)).collect();
    let mut last = 0;
    for event in rest {
        let old = was[&event.event_id];
        assert!(old.sequence > last);
        last = old.sequence;
        assert_eq!((&old.body, &old.context), (&event.body, &event.context));
    }
    // It works again, and stays repaired.
    opened.stream.add(vec![note(&place.id, 0)]).unwrap();
    opened.stream.close().unwrap();
    assert_eq!(read_all(&place.fine()).len(), events.len() + 1, "{what}");
    rest.len()
}

#[test]
fn any_one_page_can_be_lost() {
    let (place, before) = filled(200);
    let whole = fs::read(place.file(1)).unwrap();
    let pages = whole.len() / 4096;
    assert!(pages > 20);
    let next = std::sync::atomic::AtomicUsize::new(0);
    let worst = Mutex::new(usize::MAX);
    thread::scope(|s| {
        for _ in 0..thread::available_parallelism().map_or(2, |n| n.get()) {
            s.spawn(|| {
                loop {
                    let n = next.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
                    if n >= pages {
                        return;
                    }
                    let (page, fill) = (n, [0x00, 0xA5][n % 2]);
                    let harmed = Place {
                        dir: TempDir::new().unwrap(),
                        id: place.id.clone(),
                    };
                    fs::create_dir_all(harmed.folder()).unwrap();
                    let mut bytes = whole.clone();
                    bytes[page * 4096..][..4096].fill(fill);
                    fs::write(harmed.file(1), bytes).unwrap();
                    let what = format!("page {} filled with {fill:#x}", page + 1);
                    let left = repaired(&harmed, &before, &what);
                    let mut worst = hold(&worst);
                    if left < *worst {
                        println!("{what}: {left} of {} events left", before.len());
                        *worst = left;
                    }
                }
            });
        }
    });
    // One page holds about ten events, and only those can be lost with it.
    let worst = *hold(&worst);
    println!("at worst {worst} of {}", before.len());
    assert!(worst >= 185);
}

#[test]
fn a_damaged_file_of_any_kind_is_kept_and_replaced() {
    let (place, before) = filled(400);
    let whole = fs::read(place.file(1)).unwrap();
    let half = whole.len() / 2;
    for (what, bytes, at_least) in [
        ("empty", vec![], 0),
        ("another file", b"Dear diary, ".repeat(5000), 0),
        ("cut in half", whole[..half].to_vec(), 150),
        ("cut inside a page", whole[..half + 1000].to_vec(), 150),
    ] {
        let harmed = Place {
            dir: TempDir::new().unwrap(),
            id: place.id.clone(),
        };
        fs::create_dir_all(harmed.folder()).unwrap();
        fs::write(harmed.file(1), bytes).unwrap();
        let left = repaired(&harmed, &before, what);
        println!("{what}: {left} of {}", before.len());
        assert!(left >= at_least, "{what}: only {left}");
    }
}

#[test]
fn what_is_still_in_the_journal_is_saved_too() {
    let (place, before) = filled(50);
    let stream = place.fine();
    // Small enough to need no new page. The journal would hold a first page then.
    let command = CommandId::new();
    assert_eq!(stream.claim(&command), Ok(Claim::Run));
    // As a crash would leave it, with the first page gone as well.
    for first_page_too in [false, true] {
        let crashed = Place {
            dir: TempDir::new().unwrap(),
            id: place.id.clone(),
        };
        fs::create_dir_all(crashed.folder()).unwrap();
        let mut bytes = fs::read(place.file(1)).unwrap();
        if first_page_too {
            bytes[..4096].fill(0);
        }
        fs::write(crashed.file(1), bytes).unwrap();
        // Whether SQLite would notice or not, it is repaired.
        fs::write(crashed.folder().join("suspect"), "").unwrap();
        let journal = "events-1.db-wal";
        fs::copy(place.folder().join(journal), crashed.folder().join(journal)).unwrap();
        let opened = crashed.open();
        let damage = opened.damage.unwrap();
        assert_eq!((damage.saved, damage.lost), (50, 0));
        assert_eq!(read_all(&opened.stream)[..50], before);
        // Only the journal knew of it.
        assert_eq!(opened.stream.claim(&command), Ok(Claim::Unfinished));
    }
}

#[test]
fn one_changed_letter_is_noticed() {
    let (place, before) = filled(100);
    let change = |from: &str, to: &str| {
        let db = Connection::open(place.file(1)).unwrap();
        db.execute(
            "UPDATE events SET event = replace(event, ?1, ?2) WHERE sequence = 40",
            [from, to],
        )
        .unwrap();
    };
    change("test 39", "test 93");
    let opened = place.open();
    let damage = opened.damage.unwrap();
    assert_eq!((damage.saved, damage.lost), (99, 1));
    let events = read_all(&opened.stream);
    assert_eq!(events[39].event_id, before[40].event_id);
}

#[test]
fn damage_found_while_it_is_open_is_repaired_the_next_time() {
    let (place, _) = filled(100);
    let stream = place.fine();
    stream
        .sql("UPDATE events SET event = '{ half' WHERE sequence = 40")
        .unwrap();
    let error = stream.read(0).unwrap_err();
    assert!(matches!(error, HistoryError::Damaged(_)), "{error}");
    drop(stream);
    assert!(place.folder().join("suspect").exists());
    assert_eq!(place.open().damage.unwrap().lost, 1);
    assert!(!place.folder().join("suspect").exists());
}

#[test]
fn a_history_in_use_is_not_repaired_under_anyone() {
    let (place, _) = filled(50);
    let window = place.history().project(&place.id, Mode::Read).unwrap();
    fs::write(place.folder().join("suspect"), "").unwrap();
    let Err(error) = place.history().project(&place.id, Mode::Write) else {
        panic!()
    };
    assert_eq!(error, HistoryError::DamagedInUse);
    drop(window);
    assert_eq!(place.open().damage.unwrap().saved, 50);
}

#[test]
fn a_repair_also_closes_what_was_open() {
    let place = Place::new();
    leave_open(&place, &turn(&place.id), &ApprovalId::new());
    fs::write(place.folder().join("suspect"), "").unwrap();
    let opened = place.open();
    assert_eq!((opened.interrupted, opened.damage.unwrap().saved), (3, 5));
}

// A disk that refuses --------------------------------------------------------

#[test]
fn a_full_disk_loses_nothing_that_was_confirmed() {
    let place = Place::new();
    let stream = place.fine();
    let context = turn(&place.id);
    stream.sql("PRAGMA max_page_count = 40").unwrap();
    let mut confirmed = 0;
    let error = loop {
        match stream.add(vec![note(&place.id, confirmed)]) {
            Ok(_) => confirmed += 1,
            Err(error) => break error,
        }
    };
    assert_eq!(error, HistoryError::DiskFull);
    assert_eq!(read_all(&stream).len(), confirmed);
    // Text is still shown, kept, and saved once there is room.
    let mut feed = stream.follow(confirmed as u64);
    let long = "word ".repeat(1000);
    stream
        .text(text(&context, PreviewOf::Reply, "a", &long))
        .unwrap();
    assert!(feed.next(Duration::from_secs(5)).unwrap().is_some());
    let begun = Instant::now();
    while stream.trouble().is_none() {
        assert!(begun.elapsed() < Duration::from_secs(20), "nobody was told");
        thread::sleep(Duration::from_millis(5));
    }
    assert_eq!(stream.trouble(), Some(HistoryError::DiskFull));
    // It does not fill the memory instead.
    let huge = "x".repeat(1 << 20);
    let mut kept = 0;
    let error = loop {
        match stream.text(text(&context, PreviewOf::Reply, "a", &huge)) {
            Ok(()) => kept += 1,
            Err(error) => break error,
        }
    };
    assert!((1..=16).contains(&kept), "{kept}");
    assert!(
        matches!(&error, HistoryError::TooMuchWaiting(why) if **why == HistoryError::DiskFull),
        "{error}"
    );

    stream.sql("PRAGMA max_page_count = 1000000").unwrap();
    stream.add(vec![draft(&context, ended())]).unwrap();
    assert_eq!(stream.trouble(), None);
    let events = read_all(&stream);
    let saved: String = events[confirmed..]
        .iter()
        .filter_map(|e| match e.known() {
            Some(Body::ReplyText(x)) => Some(x.text.as_str()),
            _ => None,
        })
        .collect();
    assert!(saved == long + &huge.repeat(kept), "the text differs");
}

#[test]
fn a_locked_file_delays_but_loses_nothing() {
    let place = Place::new();
    let stream = place.fine();
    let context = turn(&place.id);
    // Less patient than it really is, so that this takes less time.
    let patience = Duration::from_millis(1000);
    stream.sql("PRAGMA busy_timeout = 1000").unwrap();
    let other = Connection::open(place.file(1)).unwrap();
    other.execute_batch("BEGIN IMMEDIATE").unwrap();
    // Let go in time, and nobody notices.
    thread::scope(|s| {
        s.spawn(move || {
            thread::sleep(patience / 4);
            other.execute_batch("ROLLBACK").unwrap();
        });
        stream.add(vec![note(&place.id, 1)]).unwrap();
    });
    let other = Connection::open(place.file(1)).unwrap();
    other.execute_batch("BEGIN IMMEDIATE").unwrap();
    stream
        .text(text(&context, PreviewOf::Reply, "a", "kept"))
        .unwrap();
    let error = stream.add(vec![draft(&context, ended())]).unwrap_err();
    assert_eq!(error, HistoryError::Busy);
    assert_eq!(read_all(&stream).len(), 1, "reading still works");
    other.execute_batch("ROLLBACK").unwrap();
    stream.add(vec![draft(&context, ended())]).unwrap();
    assert_eq!(kinds(&read_all(&stream))[1..], ["reply.text", "turn.ended"]);
}

/// Give it a small disk of its own: `OPENFORM_SMALL_DISK=/mnt/small`.
#[test]
fn a_disk_that_is_really_full() {
    let Some(disk) = std::env::var_os("OPENFORM_SMALL_DISK") else {
        println!("skipped, because there is no small disk");
        return;
    };
    let place = Place {
        dir: TempDir::new_in(disk).unwrap(),
        id: ProjectId::new(),
    };
    let filler = place.dir.path().join("filler");
    for spare in [0, 5_000, 40_000, 200_000] {
        let stream = place.open().stream;
        let before = read_all(&stream).len();
        let mut confirmed = 0;
        let mut size = 1 << 22;
        let mut file = fs::File::create(&filler).unwrap();
        while size > 0 {
            if std::io::Write::write_all(&mut file, &vec![1; size]).is_err() {
                size /= 2;
            }
        }
        let len = file.metadata().unwrap().len();
        file.set_len(len.saturating_sub(spare)).unwrap();
        // An open file keeps its space, even after it is removed.
        drop(file);
        let error = loop {
            match stream.add(vec![note(&place.id, confirmed)]) {
                Ok(_) => confirmed += 1,
                Err(error) => break error,
            }
        };
        assert_eq!(error, HistoryError::DiskFull);
        println!("{spare} bytes free: {confirmed} confirmed, then it was full");
        assert_eq!(read_all(&stream).len(), before + confirmed);
        // Closing cannot tidy up either.
        drop(stream);
        fs::remove_file(&filler).unwrap();
        let stream = place.fine();
        assert_eq!(read_all(&stream).len(), before + confirmed);
        stream.add(vec![note(&place.id, 0)]).unwrap();
    }
}

// The disk itself, and speed --------------------------------------------------

#[test]
fn it_waits_for_the_disk_each_time() {
    let place = Place::new();
    drop(place.fine());
    let db = db::connect(&place.file(1)).unwrap();
    for (name, expected) in [
        ("synchronous", 2),
        ("fullfsync", 1),
        ("checkpoint_fullfsync", 1),
    ] {
        let found: i64 = db.pragma_query_value(None, name, |row| row.get(0)).unwrap();
        assert_eq!(found, expected, "{name}");
    }
    let mode: String = db
        .pragma_query_value(None, "journal_mode", |row| row.get(0))
        .unwrap();
    assert_eq!(mode, "wal");
}

/// Not a test by itself. The next one watches it from outside.
#[test]
fn fifty_events_one_by_one() {
    let Some(folder) = std::env::var_os("OPENFORM_FIFTY_EVENTS") else {
        return;
    };
    let id = ProjectId::new();
    let opened = History::new(Path::new(&folder))
        .project(&id, Mode::Write)
        .unwrap();
    fs::write(Path::new(&folder).join("begin"), "").unwrap();
    for n in 0..50 {
        opened.stream.add(vec![note(&id, n)]).unwrap();
        // Something to see between two savings.
        let _ = fs::metadata(format!("/confirmed-{n}"));
    }
}

/// A killed program loses nothing that Linux was given, flushed or not. Only
/// this shows that an event is on the disk before it is confirmed.
#[cfg(target_os = "linux")]
#[test]
fn every_event_is_flushed_before_it_is_confirmed() {
    use std::process::Command;
    if Command::new("strace").arg("-V").output().is_err() {
        assert!(std::env::var_os("CI").is_none(), "strace is missing");
        println!("skipped, because strace is not installed");
        return;
    }
    let dir = TempDir::new().unwrap();
    let calls = dir.path().join("calls");
    let done = Command::new("strace")
        .args([
            "-f",
            "-qq",
            "-y",
            "-e",
            "trace=fsync,fdatasync,pwrite64,statx,stat,newfstatat",
        ])
        .arg("-o")
        .arg(&calls)
        .arg(std::env::current_exe().unwrap())
        .args([
            "--exact",
            "history::tests::fifty_events_one_by_one",
            "--test-threads=1",
        ])
        .env("OPENFORM_FIFTY_EVENTS", dir.path())
        .output()
        .unwrap();
    assert!(done.status.success(), "{done:?}");
    let calls = fs::read_to_string(calls).unwrap();
    let mut confirmed = 0;
    let mut flushed = None;
    for line in calls.lines() {
        if line.contains("pwrite64(") && line.contains("-wal>") {
            flushed = Some(false);
        } else if line.contains("sync(") && line.contains("-wal>") {
            flushed = Some(true);
        } else if line.contains("/confirmed-") {
            assert_eq!(flushed, Some(true), "event {confirmed} was not flushed");
            flushed = None;
            confirmed += 1;
        }
    }
    assert_eq!(confirmed, 50);
}

/// The target is 100,000 events in 2 seconds, in a release build.
#[test]
fn a_long_history_loads_quickly() {
    let place = Place::new();
    let count = if cfg!(debug_assertions) {
        10_000
    } else {
        100_000
    };
    let context = turn(&place.id);
    let stream = place.fine();
    let begun = Instant::now();
    for start in (0..count).step_by(1000) {
        let drafts = (start..start + 1000)
            .map(|n| {
                draft(
                    &context,
                    Body::ReplyText(ReplyText {
                        block: "a".into(),
                        first_piece: n,
                        last_piece: n,
                        text: format!("Piece {n} says about this much, as most of them do. ")
                            .repeat(4),
                    }),
                )
            })
            .collect();
        stream.add(drafts).unwrap();
    }
    let saving = begun.elapsed();
    stream.close().unwrap();
    let size = fs::metadata(place.file(1)).unwrap().len() / 1_000_000;

    let begun = Instant::now();
    let stream = place.fine();
    let opening = begun.elapsed();
    let mut seen = 0;
    while seen < u64::from(count) {
        let batch = stream.read(seen).unwrap();
        seen = batch.events.last().unwrap().sequence;
    }
    let all = begun.elapsed();
    println!(
        "{count} events, {size} MB: saved in {saving:?}, opened in {opening:?}, loaded in {all:?}"
    );
    if !cfg!(debug_assertions) {
        assert!(all < Duration::from_secs(2), "{all:?}");
    }

    let begun = Instant::now();
    let singles = 200;
    for n in 0..singles {
        stream.add(vec![note(&place.id, n)]).unwrap();
    }
    println!(
        "one event confirmed in {:?}",
        begun.elapsed() / singles as u32
    );
    let StreamId::Project { .. } = stream.id() else {
        panic!()
    };
}
