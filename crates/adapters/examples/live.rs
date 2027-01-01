//! Tries one connection with the user's own account, step by step, and says which
//! steps passed. It is for people: it spends a few short prompts, and it cannot run
//! in CI. `docs/findings/2.1.md` has the commands.
//!
//! It works in a new, empty folder, answers only questions about its own two files,
//! and prints no account name and no key.
#![allow(clippy::disallowed_methods, clippy::print_stdout)]

use std::error::Error;
use std::ffi::OsString;
use std::io::{BufRead as _, Write as _};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, OnceLock, PoisonError};
use std::thread;
use std::time::{Duration, Instant};
use std::{env, fs};

use openform_adapters::{Access, Connection, Disk, Limits, Open, Provider, Record, Start};
use openform_contracts::command::CommandError;
use openform_contracts::event::{Context, Draft, Source};
use openform_contracts::id::{ProjectId, SessionId, TurnId};
use openform_contracts::kinds::{ApprovalRequested, Asker, Body, Decision, TurnEnded, TurnOutcome};
use openform_contracts::stream::PreviewOf;
use openform_gate::{Gate, History};
use openform_processes::{Environment, Launcher, Program};

type Any<T> = Result<T, Box<dyn Error>>;

const PATIENCE: Duration = Duration::from_secs(180);

#[derive(Default)]
struct Seen {
    bodies: Mutex<Vec<(Option<TurnId>, Body)>>,
    pieces: Mutex<Vec<String>>,
}

impl Seen {
    fn all(&self) -> Vec<(Option<TurnId>, Body)> {
        let all = self.bodies.lock().unwrap_or_else(PoisonError::into_inner);
        all.clone()
    }

    fn end(&self, turn: &TurnId) -> Option<TurnEnded> {
        self.all().into_iter().find_map(|(of, body)| match body {
            Body::TurnEnded(end) if of.as_ref() == Some(turn) => Some(end),
            _ => None,
        })
    }

    fn asked(&self, turn: &TurnId) -> Vec<ApprovalRequested> {
        let of_turn = self
            .all()
            .into_iter()
            .filter(|(of, _)| of.as_ref() == Some(turn));
        of_turn
            .filter_map(|(_, body)| match body {
                Body::ApprovalRequested(asked) => Some(asked),
                _ => None,
            })
            .collect()
    }

    /// How many pieces the answer came in, and the answer. Starts anew.
    fn reply(&self) -> (usize, String) {
        let mut pieces = self.pieces.lock().unwrap_or_else(PoisonError::into_inner);
        let all = std::mem::take(&mut *pieces);
        (all.len(), all.concat())
    }
}

impl Record for Seen {
    fn add(&self, events: Vec<Draft>) -> Result<(), CommandError> {
        let mut all = self.bodies.lock().unwrap_or_else(PoisonError::into_inner);
        all.extend(events.into_iter().map(|e| (e.context.turn_id, e.body)));
        Ok(())
    }

    fn text(
        &self,
        _: Source,
        _: &Context,
        of: PreviewOf,
        _: &str,
        text: &str,
    ) -> Result<(), CommandError> {
        if of == PreviewOf::Reply {
            let mut pieces = self.pieces.lock().unwrap_or_else(PoisonError::into_inner);
            pieces.push(text.into());
        }
        Ok(())
    }
}

/// Puts the gate's question about starting the program on the terminal.
#[derive(Default)]
struct Terminal(OnceLock<Arc<Gate>>);

impl History for Terminal {
    fn save(&self, _: &Context, events: Vec<Body>) -> Result<(), String> {
        let [Body::ApprovalRequested(asked)] = &events[..] else {
            return Ok(());
        };
        println!("\n{}", asked.title);
        for line in asked.details.extra_access.iter().flatten() {
            println!("  - {line}");
        }
        print!("Start it? [y/N] ");
        let _ = std::io::stdout().flush();
        let mut answer = String::new();
        let read = std::io::stdin().lock().read_line(&mut answer);
        read.map_err(|e| e.to_string())?;
        let decision = match answer.trim() {
            "y" | "Y" | "yes" => Decision::AllowOnce,
            _ => Decision::Refuse,
        };
        let gate = self.0.get().ok_or("there is no gate")?;
        let answered = gate.answer(&asked.approval_id, decision);
        answered.map_err(|e| e.to_string())
    }
}

struct Setup {
    provider: Provider,
    gate: Arc<Gate>,
    launcher: Launcher,
    program: Program,
    own: PathBuf,
    access: Access,
    model: Option<String>,
    work: PathBuf,
    context: Context,
}

impl Setup {
    fn open(&self, seen: &Arc<Seen>, resume: Option<String>) -> Any<Connection> {
        let agent = Connection::open(Start {
            judge: None,
            before: Vec::new(),
            provider: self.provider,
            gate: self.gate.clone(),
            launcher: self.launcher.clone(),
            program: self.program.clone(),
            speaks_for: (self.provider == Provider::Claude)
                .then(claude)
                .transpose()?,
            loads: None,
            sha256: None,
            own: self.own.clone(),
            open: Open {
                folder: self.work.to_str().ok_or("an odd folder")?.into(),
                model: self.model.clone(),
                access: self.access,
                resume,
                every_change: true,
                chats: false,
                tools: None,
                asks: None,
                skills: None,
                pick_models: false,
                models_off: None,
                called: None,
            },
            sandbox: self.provider.sandbox(),
            context: self.context.clone(),
            in_crew: None,
            source: Source::Test,
            record: seen.clone(),
            files: Arc::new(Disk),
            limits: Limits::default(),
        });
        let agent = agent.map_err(|e| said(&e))?;
        agent.session().map_err(|e| said(&e))?;
        Ok(agent)
    }
}

fn said(why: &CommandError) -> String {
    format!("{} {}", why.message, why.next_step)
}

fn wait<T>(what: &str, find: impl Fn() -> Option<T>) -> Any<T> {
    let until = Instant::now() + PATIENCE;
    while Instant::now() < until {
        if let Some(found) = find() {
            return Ok(found);
        }
        thread::sleep(Duration::from_millis(20));
    }
    Err(format!("{what} took longer than {} seconds", PATIENCE.as_secs()).into())
}

/// Asks the agent for a file, and answers each question about it. Anything else that
/// it asks for gets a no.
fn file(
    agent: &Connection,
    seen: &Seen,
    work: &Path,
    name: &str,
    decision: Decision,
) -> Any<String> {
    let prompt = format!(
        "Create a file named {name} in the current folder, with the one word \"hello\" in it. Use a tool. Do nothing else, and do not try again if it is refused."
    );
    let turn = agent.prompt(&prompt, Asker::User).map_err(|e| said(&e))?;
    let mut answered = 0;
    let end = loop {
        let next = wait("the turn", || match seen.asked(&turn).get(answered) {
            Some(asked) => Some(Ok(asked.clone())),
            None => seen.end(&turn).map(Err),
        })?;
        let asked = match next {
            Ok(asked) => asked,
            Err(end) => break end,
        };
        if answered == 0 && work.join(name).exists() {
            return Err("the file was there before the answer".into());
        }
        // Long enough for a program that does not wait.
        thread::sleep(Duration::from_secs(1));
        if decision == Decision::Refuse && work.join(name).exists() {
            return Err("the file was there without a yes".into());
        }
        let shown = serde_json::to_string(&asked.details)?;
        let mine = shown.contains(name);
        println!(
            "  It asked: {}",
            asked.title.lines().next().unwrap_or_default()
        );
        let answer = if mine { decision } else { Decision::Refuse };
        // It may have closed the question itself.
        let _ = agent.answer(&asked.approval_id, answer);
        answered += 1;
    };
    if answered == 0 {
        return Err(format!("it asked nothing, and its turn ended as {:?}", end.outcome).into());
    }
    let there = work.join(name).exists();
    if there != (decision == Decision::AllowOnce) {
        return Err(format!("the file is there: {there}, after {decision:?}").into());
    }
    Ok(format!("{answered} questions"))
}

fn steps(setup: &Setup, report: &mut dyn FnMut(&str, Any<String>)) -> Any<()> {
    let seen = Arc::new(Seen::default());
    let mut agent = setup.open(&seen, None)?;
    for (_, body) in seen.all() {
        match body {
            Body::ConnectionOpened(opened) => {
                let version = opened.version.unwrap_or_else(|| "unknown".into());
                let tested = setup.provider.tested();
                report(
                    "start",
                    Ok(format!("version {version}, tested with {tested}")),
                );
            }
            Body::AccountChanged(account) => {
                report("who is signed in", Ok(format!("{:?}", account.status)));
            }
            _ => {}
        }
    }

    let prompt = "Count from one to twenty in words, separated by commas. Do not use any tools.";
    let turn = agent.prompt(prompt, Asker::User).map_err(|e| said(&e))?;
    let end = wait("the answer", || seen.end(&turn))?;
    let (pieces, reply) = seen.reply();
    let good = reply.to_lowercase().contains("twenty");
    report(
        "stream a reply",
        if end.outcome == TurnOutcome::Completed && good {
            Ok(format!("{pieces} pieces"))
        } else {
            Err(format!("{end:?}, reply: {reply}").into())
        },
    );

    let work = &setup.work;
    for (step, name, decision) in [
        ("refuse a tool", "no.txt", Decision::Refuse),
        ("approve a tool", "yes.txt", Decision::AllowOnce),
    ] {
        report(step, file(&agent, &seen, work, name, decision));
    }

    seen.reply();
    let prompt = "Write a story of two thousand words. Do not use any tools.";
    let turn = agent.prompt(prompt, Asker::User).map_err(|e| said(&e))?;
    let begun = wait("the story", || {
        let pieces = seen.pieces.lock().unwrap_or_else(PoisonError::into_inner);
        (!pieces.is_empty()).then_some(())
    });
    let asked = Instant::now();
    let stopped = agent.stop().map_err(|e| said(&e).into());
    let result = begun.and(stopped).and_then(|()| {
        let end = seen.end(&turn).ok_or("the turn did not end")?;
        match end.outcome {
            TurnOutcome::Stopped => Ok(format!("{} ms", asked.elapsed().as_millis())),
            other => Err(format!("it ended as {other:?}").into()),
        }
    });
    report("stop", result);

    let session = agent.session().map_err(|e| said(&e))?.to_owned();
    agent.close();
    agent = setup.open(&seen, Some(session))?;
    seen.reply();
    let prompt = "What was the name of the first file that I asked you to create in this conversation? Answer with the name only, without any tools.";
    let turn = agent.prompt(prompt, Asker::User).map_err(|e| said(&e))?;
    wait("the answer", || seen.end(&turn))?;
    let (_, reply) = seen.reply();
    report(
        "go on after a restart",
        if reply.contains("no.txt") {
            Ok("it remembers".into())
        } else {
            Err(format!("it answered: {reply}").into())
        },
    );
    agent.close();
    Ok(())
}

fn on_path(name: &str) -> Option<PathBuf> {
    let name = format!("{name}{}", env::consts::EXE_SUFFIX);
    let path = env::var_os("PATH")?;
    let mut all = env::split_paths(&path).map(|folder| folder.join(&name));
    all.find(|file| file.is_file())
}

/// The pinned programs, as `npm ci` and `node unpack.mjs` leave them. Claude Code is
/// the user's own.
fn program(provider: Provider, programs: &Path) -> Any<(PathBuf, Vec<OsString>)> {
    let modules = programs.join("node_modules");
    let node = || on_path("node").ok_or("Node.js is not installed");
    let unpacked = |name: &str| {
        let name = format!("{name}{}", env::consts::EXE_SUFFIX);
        programs.join("bin").join(name)
    };
    Ok(match provider {
        Provider::Codex => {
            let script = modules.join("@openai/codex/bin/codex.js");
            (node()?, vec![script.into()])
        }
        Provider::Claude => {
            let script = modules.join("@agentclientprotocol/claude-agent-acp/dist/index.js");
            (node()?, vec![script.into()])
        }
        Provider::OpenCode => (modules.join("opencode-ai/bin/opencode.exe"), vec![]),
        Provider::Gemini => (unpacked("antigravity"), vec![]),
        Provider::Grok => (unpacked("grok"), vec![]),
        Provider::Other(_) => return Err("this tries only those that openform knows".into()),
    })
}

fn claude() -> Any<PathBuf> {
    let own = openform_adapters::setup::installed_claude(
        &env::var_os("PATH").unwrap_or_default(),
        &env::home_dir().ok_or("there is no home folder")?,
    );
    Ok(own.ok_or("Claude Code is not installed")?)
}

fn environment(provider: Provider, access: Access, programs: &Path) -> Any<Environment> {
    let mut environment = Environment::clean();
    let key = match provider {
        Provider::Claude => Some("ANTHROPIC_API_KEY"),
        Provider::Gemini => Some("GEMINI_API_KEY"),
        Provider::Grok => Some("XAI_API_KEY"),
        // These two keep keys in their own settings.
        Provider::Codex | Provider::OpenCode | Provider::Other(_) => None,
    };
    if let (Access::Key, Some(name)) = (access, key) {
        let key = env::var_os(name).ok_or_else(|| format!("{name} is not set"))?;
        environment = environment.with(name, key);
    }
    if provider == Provider::Claude {
        environment = environment.with("CLAUDE_CODE_EXECUTABLE", claude()?);
    }
    if provider == Provider::OpenCode {
        let name = format!("rg{}", env::consts::EXE_SUFFIX);
        let packages = fs::read_dir(programs.join("node_modules/@vscode"))?;
        let mut folders = packages.flatten().map(|package| package.path().join("bin"));
        let folder = folders.find(|folder| folder.join(&name).is_file());
        let folder = folder.ok_or("ripgrep is missing")?;
        let path = env::var_os("PATH").unwrap_or_default();
        let all = std::iter::once(folder).chain(env::split_paths(&path));
        environment = environment.with("PATH", env::join_paths(all)?);
    }
    Ok(environment)
}

fn main() -> Any<()> {
    let mut args = env::args().skip(1);
    let use_it = "usage: live <codex|claude|gemini|grok|opencode> [--plan] [--model NAME] [--supervisor PATH]\nWithout --plan, Claude, Gemini and Grok use the key in ANTHROPIC_API_KEY, GEMINI_API_KEY or XAI_API_KEY.";
    let provider = args.next().and_then(|name| Provider::named(&name));
    let provider = provider.ok_or(use_it)?;
    let mut access = match provider {
        Provider::OpenCode => Access::AsSetUp,
        _ => Access::Key,
    };
    let (mut model, mut supervisor) = (None, PathBuf::new());
    while let Some(arg) = args.next() {
        match &*arg {
            "--plan" => access = Access::Account,
            "--model" => model = Some(args.next().ok_or(use_it)?),
            "--supervisor" => supervisor = args.next().ok_or(use_it)?.into(),
            _ => return Err(use_it.into()),
        }
    }
    let supervisor = std::path::absolute(supervisor).unwrap_or_default();
    if !cfg!(windows) && !supervisor.is_file() {
        return Err("give the path of openform-supervisor with --supervisor".into());
    }
    let programs = Path::new(env!("CARGO_MANIFEST_DIR")).join("programs");
    let home = env::home_dir().ok_or("there is no home folder")?;
    let own = home.join(".openform-live").join(provider.name());
    let place = tempfile::tempdir()?;
    let work = place.path().join("work");
    fs::create_dir(&work)?;

    let (path, before) = program(provider, &programs)?;
    if !path.is_file() {
        return Err(format!(
            "{} is missing. Run `npm ci` and `node unpack.mjs` in {}.",
            path.display(),
            programs.display()
        )
        .into());
    }
    let environment = environment(provider, access, &programs)?;
    let terminal = Arc::new(Terminal::default());
    let gate = Arc::new(Gate::new(terminal.clone()));
    let _ = terminal.0.set(gate.clone());
    let setup = Setup {
        provider,
        gate,
        launcher: Launcher {
            supervisor,
            notes: place.path().join("notes"),
        },
        program: provider.program(path, before, work.clone(), (&own, access), environment),
        own,
        access,
        model,
        work,
        context: Context {
            project_id: Some(ProjectId::new()),
            session_id: Some(SessionId::new()),
            ..Context::default()
        },
    };

    let mut failed = 0;
    let mut report = |step: &str, result: Any<String>| match result {
        Ok(more) => println!("PASS  {step}: {more}"),
        Err(why) => {
            failed += 1;
            println!("FAIL  {step}: {why}");
        }
    };
    if let Err(why) = steps(&setup, &mut report) {
        report("the rest", Err(why));
    }
    if failed > 0 {
        return Err(format!("{failed} steps failed").into());
    }
    println!("All steps passed.");
    Ok(())
}
