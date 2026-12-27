//! Replays every recording, then checks that the events mean what the file claims.
//! No network, no programs and no account needed.

use openform_ai_trial::Provider;
use openform_ai_trial::event::*;
use openform_ai_trial::recording::{Entry, Header, Source, parse, replay};
use openform_ai_trial::scenario;
use std::collections::BTreeSet;

fn recordings() -> Vec<(String, String)> {
    let dir = concat!(env!("CARGO_MANIFEST_DIR"), "/recordings");
    let mut all: Vec<_> = std::fs::read_dir(dir)
        .unwrap()
        .map(|f| f.unwrap().path())
        .filter(|p| p.extension().is_some_and(|e| e == "jsonl"))
        .map(|p| (p.file_name().unwrap().to_string_lossy().into(), std::fs::read_to_string(&p).unwrap()))
        .collect();
    all.sort();
    all
}

fn header(entries: &[Entry]) -> &Header {
    let Entry::Header(h) = &entries[0] else { panic!("no header") };
    h
}

#[test]
fn every_recording_replays_exactly() {
    let all = recordings();
    assert!(!all.is_empty());
    for (name, text) in all {
        let entries = parse(&text).unwrap_or_else(|e| panic!("{name}: {e}"));
        let events = replay(&entries).unwrap_or_else(|e| panic!("{name}: {e}"));
        for e in &events {
            assert!(!matches!(e, Event::Unknown { .. }), "{name}: {e:?}");
            assert!(
                !matches!(e, Event::Problem { problem, .. } if problem.kind == ProblemKind::Protocol),
                "{name}: {e:?}"
            );
        }
    }
}

#[test]
fn both_programs_cover_every_step() {
    let found: BTreeSet<_> = recordings()
        .iter()
        .map(|(_, t)| {
            let e = parse(t).unwrap();
            let h = header(&e);
            (h.provider.name(), h.scenario.clone())
        })
        .collect();
    for provider in [Provider::Codex, Provider::OpenCode] {
        for step in scenario::ALL {
            assert!(
                found.contains(&(provider.name(), step.to_string())),
                "{} has no {step}",
                provider.name()
            );
        }
    }
}

#[test]
fn each_step_means_what_it_says() {
    for (name, text) in recordings() {
        let entries = parse(&text).unwrap();
        let events = replay(&entries).unwrap();
        let has = |f: &dyn Fn(&Event) -> bool| events.iter().any(f);
        let tool = |s: ToolStatus| has(&|e| matches!(e, Event::ToolEnded { status, .. } if *status == s));
        let closed = |o: ApprovalOutcome| {
            has(&|e| matches!(e, Event::ApprovalClosed { outcome, .. } if *outcome == o))
        };
        let last = events.iter().rev().find_map(|e| match e {
            Event::TurnEnded { outcome, problem } => Some((*outcome, problem.as_ref().map(|p| p.kind))),
            _ => None,
        });
        let good = match header(&entries).scenario.as_str() {
            "reply" => scenario::text(&events).to_lowercase().contains("openform can hear you"),
            "approve" => closed(ApprovalOutcome::Allowed) && tool(ToolStatus::Done),
            "refuse" => closed(ApprovalOutcome::Refused) && tool(ToolStatus::Refused),
            "stop" => last == Some((TurnOutcome::Stopped, None)),
            "stop_waiting" => {
                closed(ApprovalOutcome::Withdrawn)
                    && tool(ToolStatus::Stopped)
                    && last == Some((TurnOutcome::Stopped, None))
            }
            "stop_command" => tool(ToolStatus::Stopped) && last == Some((TurnOutcome::Stopped, None)),
            "resume" => {
                has(&|e| matches!(e, Event::SessionReady { resumed: true, .. }))
                    && scenario::text(&events).to_lowercase().contains("marmalade")
            }
            "kill_command" | "close_command" => closed(ApprovalOutcome::Allowed) && last.is_none(),
            "no_account" => last == Some((TurnOutcome::Failed, Some(ProblemKind::SignInNeeded))),
            // Nothing is heard before the stop. Then either it stops, or we start it again.
            "silent_limit" => {
                let resumed = has(&|e| matches!(e, Event::SessionReady { resumed: true, .. }));
                (resumed || last == Some((TurnOutcome::Stopped, None)))
                    && !has(&|e| matches!(e, Event::Problem { .. } | Event::Text { .. }))
            }
            "safe_command" => closed(ApprovalOutcome::Refused),
            "usage_limit" => last == Some((TurnOutcome::Failed, Some(ProblemKind::UsageLimit))),
            "default_permissions" => {
                !has(&|e| matches!(e, Event::ApprovalRequested { .. })) && tool(ToolStatus::Done)
            }
            other => panic!("{name}: no expectation for {other}"),
        };
        assert!(good, "{name}: the events do not show it: {events:?}");
    }
}

/// Every tool and every approval that opens must close, unless we ended the program first.
#[test]
fn nothing_is_left_open() {
    for (name, text) in recordings() {
        let entries = parse(&text).unwrap();
        if ["kill_command", "close_command"].contains(&header(&entries).scenario.as_str()) {
            continue;
        }
        let (mut tools, mut approvals) = (BTreeSet::new(), BTreeSet::new());
        for e in replay(&entries).unwrap() {
            match e {
                Event::ToolStarted { tool, .. } => assert!(tools.insert(tool), "{name}: started twice"),
                Event::ToolEnded { tool, .. } => assert!(tools.remove(&tool), "{name}: ended twice"),
                Event::ApprovalRequested { request, .. } => assert!(approvals.insert(request), "{name}"),
                Event::ApprovalClosed { request, .. } => assert!(approvals.remove(&request), "{name}"),
                Event::TurnEnded { .. } => {
                    assert!(tools.is_empty() && approvals.is_empty(), "{name}: open at the end of a turn")
                }
                _ => {}
            }
        }
    }
}

/// A replay test that cannot fail proves nothing, so break a recording on purpose.
#[test]
fn a_changed_recording_is_noticed() {
    for (name, text) in recordings().iter().filter(|(n, _)| n.contains("-refuse")) {
        let mut entries = parse(text).unwrap();
        let e = entries.iter_mut().find(|e| matches!(e, Entry::Command { command: Command::Answer { .. } }));
        let Some(Entry::Command { command: Command::Answer { decision, .. } }) = e else { panic!("{name}") };
        *decision = Decision::Allow;
        assert!(replay(&entries).is_err(), "{name}: allowing instead of refusing went unnoticed");
    }
}

#[test]
fn labels_match_file_names() {
    for (name, text) in recordings() {
        let entries = parse(&text).unwrap();
        let h = header(&entries);
        let how = match h.source {
            Source::Live => "live",
            Source::ScriptedModel => "scripted",
            Source::Synthetic => "synthetic",
        };
        assert_eq!(name, format!("{}-{how}-{}.jsonl", h.provider.name(), h.scenario));
    }
}

#[test]
fn recordings_hold_nothing_private() {
    for (name, text) in recordings() {
        for word in
            ["/root", "/tmp/", "/Users/", "C:\\\\", "@gmail", "sk-", "Bearer ey", "cf-ray", "request id"]
        {
            assert!(!text.contains(word), "{name} contains {word}");
        }
        for line in text.lines() {
            for key in ["email", "installationId", "serverName", "userId", "apiKey"] {
                for (at, _) in line.match_indices(&format!("\"{key}\":\"")) {
                    let value = &line[at + key.len() + 4..];
                    assert!(value.starts_with("[removed]\""), "{name}: {key} was not removed");
                }
            }
        }
    }
}
