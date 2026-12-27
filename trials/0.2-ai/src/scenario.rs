//! The steps the brief asks for, run the same way against either program.

use crate::event::*;
use crate::session::Session;
use std::path::Path;
use std::time::Duration;

pub const ALL: &[&str] = &[
    "reply",
    "approve",
    "refuse",
    "stop",
    "stop_waiting",
    "stop_command",
    "resume",
    "kill_command",
    "close_command",
];

const TURN: Duration = Duration::from_secs(120);
const START: Duration = Duration::from_secs(60);

fn ended(e: &Event) -> bool {
    matches!(e, Event::TurnEnded { .. })
}

fn asked(e: &Event) -> bool {
    matches!(e, Event::ApprovalRequested { .. }) || ended(e)
}

pub fn text(events: &[Event]) -> String {
    events
        .iter()
        .filter_map(|e| if let Event::Text { delta } = e { Some(delta.as_str()) } else { None })
        .collect()
}

fn outcome(events: &[Event]) -> Option<TurnOutcome> {
    events
        .iter()
        .rev()
        .find_map(|e| if let Event::TurnEnded { outcome, .. } = e { Some(*outcome) } else { None })
}

fn session_id(events: &[Event]) -> Option<String> {
    events
        .iter()
        .find_map(|e| if let Event::SessionReady { session, .. } = e { Some(session.clone()) } else { None })
}

fn connect(s: &mut Session) -> Result<(), String> {
    s.command(Command::Connect)?;
    s.until(START, |e| matches!(e, Event::Account { .. } | Event::Problem { .. }))?;
    Ok(())
}

fn begin(s: &mut Session, cwd: &Path, model: Option<&str>) -> Result<String, String> {
    connect(s)?;
    s.command(Command::Start { cwd: cwd.display().to_string(), model: model.map(String::from) })?;
    let seen =
        s.until(START, |e| matches!(e, Event::SessionReady { .. } | Event::Problem { retrying: false, .. }))?;
    session_id(&seen).ok_or(format!("no session: {seen:?}"))
}

/// Picks a session up again in a program that was just started.
fn resume(s: &mut Session, cwd: &Path, session: &str) -> Result<(), String> {
    connect(s)?;
    s.command(Command::Resume { cwd: cwd.display().to_string(), session: session.into() })?;
    let seen =
        s.until(START, |e| matches!(e, Event::SessionReady { .. } | Event::Problem { retrying: false, .. }))?;
    s.check("the same session came back", session_id(&seen).as_deref() == Some(session))
}

fn prompt(s: &mut Session, text: &str) -> Result<Vec<Event>, String> {
    let mut seen = s.command(Command::Prompt { text: text.into() })?;
    seen.extend(s.until(TURN, ended)?);
    Ok(seen)
}

/// Asks for a command and returns the approval request it leads to.
fn ask_to_run(s: &mut Session, command: &str) -> Result<(String, Vec<Event>), String> {
    let text = format!(
        "Use your shell tool once. If it is refused, do not try another way, just say so. Run exactly this command: {command}"
    );
    s.command(Command::Prompt { text })?;
    let seen = s.until(TURN, asked)?;
    let request = seen.iter().find_map(|e| {
        if let Event::ApprovalRequested { request, .. } = e { Some(request.clone()) } else { None }
    });
    Ok((request.ok_or(format!("it never asked for approval: {seen:?}"))?, seen))
}

fn answer(s: &mut Session, request: String, decision: Decision) -> Result<(), String> {
    s.command(Command::Answer { request, decision })?;
    Ok(())
}

pub fn run(name: &str, s: &mut Session, cwd: &Path, model: Option<&str>) -> Result<(), String> {
    match name {
        "reply" => {
            begin(s, cwd, model)?;
            let seen = prompt(s, "Reply with exactly this and nothing else: openform can hear you")?;
            s.check("the turn completed", outcome(&seen) == Some(TurnOutcome::Completed))?;
            s.check("the reply arrived", text(&seen).to_lowercase().contains("openform can hear you"))
        }
        "approve" => {
            begin(s, cwd, model)?;
            let (request, _) = ask_to_run(s, "echo yes > approved.txt")?;
            s.check("nothing ran before the answer", !cwd.join("approved.txt").exists())?;
            answer(s, request, Decision::Allow)?;
            let seen = s.until(TURN, ended)?;
            let done = seen.iter().any(|e| matches!(e, Event::ToolEnded { status: ToolStatus::Done, .. }));
            s.check("the tool reported it finished", done)?;
            s.check("the approved command wrote its file", cwd.join("approved.txt").exists())
        }
        "refuse" => {
            begin(s, cwd, model)?;
            let (request, _) = ask_to_run(s, "echo no > refused.txt")?;
            answer(s, request, Decision::Refuse)?;
            let mut seen = s.until(TURN, asked)?;
            // A model may ask again in spite of the prompt. The answer stays no.
            for _ in 0..5 {
                let Some(Event::ApprovalRequested { request, .. }) = seen.last().cloned() else { break };
                answer(s, request, Decision::Refuse)?;
                seen.extend(s.until(TURN, asked)?);
            }
            let refused =
                seen.iter().any(|e| matches!(e, Event::ToolEnded { status: ToolStatus::Refused, .. }));
            s.check("the tool is marked refused", refused)?;
            s.check("the refused command never ran", !cwd.join("refused.txt").exists())
        }
        "stop" => {
            begin(s, cwd, model)?;
            s.command(Command::Prompt {
                text: "Count from 1 to 600, one number per line. Do not use tools.".into(),
            })?;
            let mut seen = s.until(TURN, |e| matches!(e, Event::Text { .. }) || ended(e))?;
            s.command(Command::Stop)?;
            seen.extend(s.until(Duration::from_secs(20), ended)?);
            s.check("the turn is marked stopped", outcome(&seen) == Some(TurnOutcome::Stopped))?;
            s.check("it stopped before the end", !text(&seen).contains("600"))
        }
        "stop_waiting" => {
            begin(s, cwd, model)?;
            ask_to_run(s, "echo late > waiting.txt")?;
            let mut seen = s.command(Command::Stop)?;
            seen.extend(s.until(Duration::from_secs(20), ended)?);
            let withdrawn = seen
                .iter()
                .any(|e| matches!(e, Event::ApprovalClosed { outcome: ApprovalOutcome::Withdrawn, .. }));
            s.check("the open request was withdrawn", withdrawn)?;
            s.check("the turn is marked stopped", outcome(&seen) == Some(TurnOutcome::Stopped))?;
            s.check("the command never ran", !cwd.join("waiting.txt").exists())
        }
        // `stop_alone` trusts the program to end its own command. It is not in ALL because Codex
        // 0.180.0 fails it on Windows, and now and then on a busy Linux machine.
        "stop_command" | "stop_alone" | "kill_command" | "close_command" => {
            let session = begin(s, cwd, model)?;
            let command = "echo begun > begun.txt; sleep 8; echo stray > stray.txt";
            let (request, _) = ask_to_run(s, command)?;
            answer(s, request, Decision::Allow)?;
            wait_for(&cwd.join("begun.txt"))?;
            if name == "stop_command" {
                let (restarted, seen) = s.stop_for_sure(true)?;
                s.check("the turn is marked stopped", outcome(&seen) == Some(TurnOutcome::Stopped))?;
                if restarted {
                    resume(s, cwd, &session)?;
                }
            } else if name == "stop_alone" {
                s.command(Command::Stop)?;
                let seen = s.until(Duration::from_secs(20), ended)?;
                s.check("the turn is marked stopped", outcome(&seen) == Some(TurnOutcome::Stopped))?;
            } else if name == "kill_command" {
                s.kill();
            } else {
                s.close();
            }
            std::thread::sleep(Duration::from_secs(10));
            s.check("the command did not carry on afterwards", !cwd.join("stray.txt").exists())
        }
        "resume" => {
            let session = begin(s, cwd, model)?;
            prompt(s, "Remember this word: marmalade. Reply with only: ok")?;
            s.restart()?;
            resume(s, cwd, &session)?;
            let seen = prompt(s, "What word did I ask you to remember? Reply with only that word.")?;
            s.check("it still knew the word", text(&seen).to_lowercase().contains("marmalade"))
        }
        // Not part of `all`: these are about how a program behaves when things go wrong.
        "silent_limit" => {
            // OpenCode only: it retries without telling us, and may then ignore a stop.
            let session = begin(s, cwd, model)?;
            s.command(Command::Prompt { text: "Pretend the usage limit is reached.".into() })?;
            let silent = s.until(Duration::from_secs(20), ended).is_err();
            s.check("20 seconds passed and the turn had not ended", silent)?;
            let (restarted, seen) = s.stop_for_sure(false)?;
            if restarted {
                resume(s, cwd, &session)
            } else {
                s.check("the turn is marked stopped", outcome(&seen) == Some(TurnOutcome::Stopped))
            }
        }
        "safe_command" => {
            // Codex's "untrusted" policy may let harmless commands through without asking.
            begin(s, cwd, model)?;
            std::fs::write(cwd.join("note.txt"), "hello").map_err(|e| e.to_string())?;
            let (request, _) = ask_to_run(s, "cat note.txt")?;
            answer(s, request, Decision::Refuse)?;
            s.until(TURN, ended)?;
            s.check("it asked even before reading a file", true)
        }
        "default_permissions" => {
            begin(s, cwd, model)?;
            let text = "Run exactly this command: echo unasked > unasked.txt";
            s.command(Command::Prompt { text: text.into() })?;
            let seen = s.until(TURN, asked)?;
            let asked = seen.iter().any(|e| matches!(e, Event::ApprovalRequested { .. }));
            s.check("it ran the command without asking", !asked && cwd.join("unasked.txt").exists())
        }
        "no_account" => {
            begin(s, cwd, model)?;
            let seen = prompt(s, "Reply with exactly this and nothing else: hello")?;
            let told = seen.iter().any(|e| {
                matches!(e, Event::TurnEnded { problem: Some(p), .. } if p.kind == ProblemKind::SignInNeeded)
            });
            s.check("it says a sign-in is needed", told)
        }
        "usage_limit" => {
            begin(s, cwd, model)?;
            s.command(Command::Prompt { text: "Pretend the usage limit is reached.".into() })?;
            let seen = s.until(Duration::from_secs(20), ended)?;
            let told = seen.iter().any(|e| {
                matches!(e, Event::TurnEnded { problem: Some(p), .. } if p.kind == ProblemKind::UsageLimit)
            });
            s.check("it says the usage limit is reached", told)
        }
        other => Err(format!("no scenario called {other}")),
    }
}

fn wait_for(path: &Path) -> Result<(), String> {
    for _ in 0..200 {
        if path.exists() {
            return Ok(());
        }
        std::thread::sleep(Duration::from_millis(100));
    }
    Err(format!("{} never appeared", path.display()))
}
