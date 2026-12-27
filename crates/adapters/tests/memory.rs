//! How much memory the real programs take, with one, three and five at work. It is
//! a measurement and proves nothing by itself, so it runs only when asked for:
//! `npm ci` in `programs`, then `cargo test --release -p openform-adapters --test
//! memory -- --ignored --nocapture`. The numbers are in `docs/findings/agent-memory.md`.
//!
//! The model is a script on this computer. A real one gives longer answers.
#![cfg(target_os = "linux")]
#![allow(clippy::unwrap_used, clippy::panic)]

mod desk;

use std::cell::Cell;
use std::collections::BTreeMap;
use std::fs;
use std::sync::Mutex;
use std::sync::atomic::{AtomicBool, Ordering};
use std::thread;
use std::time::Duration;

use openform_contracts::kinds::{Decision, TurnOutcome};
use openform_fake_agent::script::Protocol;
use serde_json::json;

use desk::place::Place;
use desk::{Agent, model};

const TURNS: usize = 12;

/// In kB, by the name of the program. What several share is split between them, so
/// that the sum is what the computer gives.
type Used = BTreeMap<String, u64>;

fn sum(used: &Used) -> u64 {
    used.values().sum()
}

/// Everything that this test started, and what those started.
fn used() -> Used {
    let mut parents = BTreeMap::new();
    for entry in fs::read_dir("/proc").unwrap().flatten() {
        let Ok(id) = entry.file_name().to_string_lossy().parse::<u32>() else {
            continue;
        };
        let status = fs::read_to_string(entry.path().join("status")).unwrap_or_default();
        let field = |name: &str| {
            let line = status.lines().find_map(|line| line.strip_prefix(name))?;
            Some(line.trim().to_owned())
        };
        if let (Some(name), Some(parent)) = (field("Name:"), field("PPid:")) {
            parents.insert(id, (name, parent.parse::<u32>().unwrap()));
        }
    }
    let own = std::process::id();
    let mut all = Used::new();
    for (id, (name, _)) in &parents {
        let mut at = *id;
        while at != own && at > 1 {
            at = parents.get(&at).map_or(0, |(_, parent)| *parent);
        }
        if at != own || *id == own {
            continue;
        }
        // One that has just ended has none.
        let memory = fs::read_to_string(format!("/proc/{id}/smaps_rollup")).unwrap_or_default();
        let kb = memory
            .lines()
            .find_map(|line| line.strip_prefix("Pss:"))
            .map_or(0, |n| {
                n.trim().trim_end_matches(" kB").trim().parse().unwrap()
            });
        *all.entry(name.clone()).or_default() += kb;
    }
    all
}

/// Reads a file of 100 kB and writes one, as a task does. Each is allowed.
fn work(place: &Place, agent: &Agent, n: usize) {
    let steps = json!([
        { "run": "cat notes.txt" },
        { "write": [format!("made-{n}.txt"), "word ".repeat(2_000)] },
        { "say": "Done. ".repeat(400) },
    ]);
    let turn = agent.prompt(&model::steps(&steps)).unwrap();
    let answered = Cell::new(0);
    let end = place.desk.wait_for(&turn, |seen| {
        while let Some(question) = seen.asked.get(answered.get()) {
            answered.set(answered.get() + 1);
            agent
                .answer(&question.approval_id, Decision::AllowOnce)
                .unwrap();
        }
        seen.end.clone()
    });
    assert_eq!(end.outcome, TurnOutcome::Completed, "{end:?}");
    assert!(place.desk.has(&format!("made-{n}.txt")));
}

#[test]
#[ignore = "needs the real programs"]
fn one_three_and_five_agents() {
    println!("| Program | Agents | Open, MB | At work, most, MB | After, MB | Each, at work |");
    println!("| --- | --- | --- | --- | --- | --- |");
    for protocol in [Protocol::Codex, Protocol::Acp] {
        for agents in [1, 3, 5] {
            let places: Vec<Place> = (0..agents).map(|_| Place::new(protocol)).collect();
            for place in &places {
                let text = "A line of notes on the motor.\n".repeat(3_400);
                fs::write(place.desk.work().join("notes.txt"), text).unwrap();
            }
            let open: Vec<Agent> = places.iter().map(|place| place.open(None)).collect();
            thread::sleep(Duration::from_secs(5));
            let idle = used();
            let (over, most) = (AtomicBool::new(false), Mutex::new(Used::new()));
            thread::scope(|scope| {
                scope.spawn(|| {
                    while !over.load(Ordering::Relaxed) {
                        let now = used();
                        let mut most = most.lock().unwrap();
                        if sum(&now) > sum(&most) {
                            *most = now;
                        }
                        drop(most);
                        thread::sleep(Duration::from_millis(50));
                    }
                });
                let works: Vec<_> = places
                    .iter()
                    .zip(&open)
                    .map(|(place, agent)| {
                        scope.spawn(move || (0..TURNS).for_each(|n| work(place, agent, n)))
                    })
                    .collect();
                let results: Vec<_> = works
                    .into_iter()
                    .map(thread::ScopedJoinHandle::join)
                    .collect();
                over.store(true, Ordering::Relaxed);
                assert!(results.iter().all(Result::is_ok), "an agent did not finish");
            });
            thread::sleep(Duration::from_secs(5));
            let after = used();
            let most = most.into_inner().unwrap();
            let mb = |used: &Used| sum(used) / 1024;
            println!(
                "| {} | {agents} | {} | {} | {} | {} |",
                places[0].name(),
                mb(&idle),
                mb(&most),
                mb(&after),
                mb(&most) / agents,
            );
            println!("    {most:?} kB");
            for agent in &open {
                agent.close();
            }
            drop(open);
            thread::sleep(Duration::from_secs(1));
            assert!(sum(&used()) < 50_000, "something is left: {:?}", used());
        }
    }
}
