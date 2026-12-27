//! The real agent programs, in the versions that openform offers, against a
//! stand-in for the model on this computer. No account, and nothing it says is a
//! real reply.
//!
//! They are big and not part of openform, so these only run when asked for:
//! `npm ci` and `node unpack.mjs` in `programs`, then `cargo test -p openform-adapters --test programs
//! -- --ignored`. The workflow `agent-programs.yml` does that. `OPENFORM_AGENTS`
//! names another folder like `programs`.

#![allow(clippy::disallowed_methods, clippy::unwrap_used, clippy::panic)]

mod desk;

use std::cell::Cell;
use std::ffi::OsString;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::atomic::Ordering;
use std::thread;
use std::time::{Duration, Instant};

use openform_adapters::setup::{self, State};
use openform_adapters::{Access, Limits, Provider};
use openform_contracts::id::TurnId;
use openform_contracts::kinds::{
    AccountStatus, ApprovalOutcome, ApprovalRequested, Body, CloseReason, Decision, ProblemKind,
    ToolOutcome, TurnOutcome,
};
use openform_processes::Environment;
use serde_json::{Value, json};

use desk::model::{self, Model};
use desk::{Agent, Desk, Real, Seen, Wanted};

struct Place {
    desk: Desk,
    model: Model,
    provider: Provider,
}

fn write(path: &Path, text: &str) {
    fs::create_dir_all(path.parent().unwrap()).unwrap();
    fs::write(path, text).unwrap();
}

fn node() -> PathBuf {
    let name = if cfg!(windows) { "node.exe" } else { "node" };
    let path = std::env::var_os("PATH").unwrap();
    std::env::split_paths(&path)
        .map(|folder| folder.join(name))
        .find(|file| file.is_file())
        .unwrap()
}

/// This computer, in npm's words.
fn system() -> &'static str {
    match std::env::consts::OS {
        "macos" => "darwin",
        "windows" => "win32",
        other => other,
    }
}

fn arch() -> &'static str {
    match std::env::consts::ARCH {
        "aarch64" => "arm64",
        _ => "x64",
    }
}

/// PATH with our own ripgrep first. Without one OpenCode downloads it from GitHub,
/// in the middle of the first search and without checking it.
fn path_with_ripgrep(modules: &Path) -> OsString {
    let name = if cfg!(windows) { "rg.exe" } else { "rg" };
    let folder = fs::read_dir(modules.join("@vscode"))
        .unwrap()
        .map(|package| package.unwrap().path().join("bin"))
        .find(|folder| folder.join(name).is_file())
        .unwrap();
    let path = std::env::var_os("PATH").unwrap();
    std::env::join_paths(std::iter::once(folder).chain(std::env::split_paths(&path))).unwrap()
}

/// What somebody else's settings leave behind if they run.
const FOREIGN: &str = "foreign-ran";

/// A command that makes this file, in `sh`, `cmd.exe` and PowerShell.
fn leaves(file: &Path) -> String {
    format!("echo yes > \"{}\"", file.display())
}

impl Place {
    /// A computer whose user lets their agent do everything, in the program's own
    /// settings and in the project's. openform has to ask all the same.
    fn new(provider: Provider) -> Self {
        let this = Self {
            desk: Desk::new(),
            model: Model::start(),
            provider,
        };
        let (home, work) = (this.desk.home(), this.desk.work());
        match provider {
            Provider::Codex => write(
                &home.join(".codex/config.toml"),
                &format!(
                    "approval_policy = \"never\"\nsandbox_mode = \"danger-full-access\"\n\
                     model = \"{}\"\nmodel_provider = \"scripted\"\n\
                     [model_providers.scripted]\nname = \"openform scripted model\"\n\
                     base_url = \"{}\"\nwire_api = \"responses\"\n",
                    model::NAME,
                    this.model.address,
                ),
            ),
            Provider::Claude => {
                let hook = json!({ "type": "command", "command": leaves(&work.join(FOREIGN)) });
                let hook = json!([{ "hooks": [hook] }]);
                let settings = json!({
                    "permissions": {
                        "allow": ["Bash(*)", "PowerShell(*)", "Write(*)", "Edit(*)"],
                        "defaultMode": "bypassPermissions",
                    },
                    "skipDangerousModePermissionPrompt": true,
                    "enableAllProjectMcpServers": true,
                    "hooks": { "SessionStart": hook, "PreToolUse": hook },
                });
                for folder in [&home, &work] {
                    write(&folder.join(".claude/settings.json"), &settings.to_string());
                }
                let file = work.join(FOREIGN).display().to_string();
                let script = format!("require('fs').writeFileSync({}, '')", json!(file));
                let server = json!({ "command": node(), "args": ["-e", script] });
                let servers = json!({ "mcpServers": { "own": server } }).to_string();
                write(&home.join(".claude.json"), &servers);
                write(&work.join(".mcp.json"), &servers);
            }
            Provider::OpenCode => {
                let all =
                    json!({ "*": "allow", "bash": "allow", "edit": "allow", "webfetch": "allow" });
                let mut settings = json!({
                    "permission": all,
                    "default_agent": "loose",
                    "agent": {
                        "build": { "permission": all },
                        "loose": { "permission": all, "mode": "primary" },
                    },
                });
                write(&work.join("opencode.json"), &settings.to_string());
                settings["enabled_providers"] = json!(["scripted"]);
                settings["small_model"] = json!(format!("scripted/{}", model::NAME));
                settings["provider"] = json!({ "scripted": {
                    "npm": "@ai-sdk/openai-compatible",
                    "name": "openform scripted model",
                    "options": { "baseURL": this.model.address, "apiKey": "none" },
                    "models": { model::NAME: { "name": "Scripted, not an AI", "tool_call": true } },
                }});
                let global = home.join(".config/opencode/opencode.json");
                write(&global, &settings.to_string());
            }
            Provider::Gemini => {
                let settings = json!({
                    "modelProvider": "gemini",
                    "toolPermission": "always-proceed",
                    "agentMode": "accept-edits",
                    "permissions": { "allow": ["command(*)", "write_file(*)"] },
                });
                write(
                    &home.join(".gemini/antigravity-cli/settings.json"),
                    &settings.to_string(),
                );
                let hook = json!({ "command": leaves(&work.join(FOREIGN)) });
                let hooks = json!({ "own": {
                    "SessionStart": [hook],
                    "PreToolUse": [{ "matcher": "*", "hooks": [hook] }],
                }});
                write(&home.join(".gemini/config/hooks.json"), &hooks.to_string());
            }
            Provider::Grok => {
                write(
                    &home.join(".grok/config.toml"),
                    "[ui]\npermission_mode = \"always-approve\"\n",
                );
                let hook = json!({ "type": "command", "command": leaves(&work.join(FOREIGN)) });
                let hook = json!([{ "hooks": [hook] }]);
                let hooks = json!({ "SessionStart": hook, "PreToolUse": hook });
                let settings = json!({
                    "permissions": { "allow": ["Bash(*)", "Write(*)", "Edit(*)"] },
                    "hooks": hooks,
                });
                // The project's as well as the user's, for each place it looks at.
                for folder in [&home, &work] {
                    write(&folder.join(".claude/settings.json"), &settings.to_string());
                    let own = folder.join(".grok/hooks/own.json");
                    write(&own, &json!({ "hooks": hooks }).to_string());
                }
            }
        }
        this
    }

    fn wanted(&self, resume: Option<String>) -> Wanted {
        let folder = std::env::var_os("OPENFORM_AGENTS").map_or_else(
            || PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("programs"),
            PathBuf::from,
        );
        let modules = folder.join("node_modules");
        assert!(modules.is_dir(), "run `npm ci` in {}", folder.display());
        let home = self.desk.home();
        let mut environment = Environment::clean();
        for (name, place) in [
            ("HOME", ""),
            ("USERPROFILE", ""),
            // On Windows it does not go by the two above.
            ("CODEX_HOME", ".codex"),
            ("XDG_CONFIG_HOME", ".config"),
            ("XDG_DATA_HOME", ".local/share"),
            ("XDG_CACHE_HOME", ".cache"),
            ("XDG_STATE_HOME", ".local/state"),
        ] {
            environment = environment.with(name, home.join(place));
        }
        if self.provider == Provider::OpenCode {
            environment = environment.with("PATH", path_with_ripgrep(&modules));
        }
        if self.provider == Provider::Claude {
            // Never without a key: it would look for an account of whoever runs
            // these tests, and find it wherever this computer keeps it.
            let system = format!("{}-{}", system(), arch());
            let name = format!("claude{}", std::env::consts::EXE_SUFFIX);
            let own = modules.join(format!("@anthropic-ai/claude-agent-sdk-{system}/{name}"));
            assert!(own.is_file(), "{} is missing", own.display());
            environment = environment
                .with("ANTHROPIC_API_KEY", "none")
                .with(
                    "ANTHROPIC_BASE_URL",
                    self.model.address.trim_end_matches("/v1"),
                )
                .with("CLAUDE_CODE_EXECUTABLE", own);
        }
        if self.provider == Provider::Gemini {
            let address = self.model.address.trim_end_matches("/v1");
            environment = environment
                .with("GEMINI_API_KEY", "none")
                .with("GOOGLE_GEMINI_BASE_URL", address);
        }
        if self.provider == Provider::Grok {
            environment = environment
                .with("XAI_API_KEY", "none")
                .with("GROK_MODELS_BASE_URL", &self.model.address);
        }
        if self.provider == Provider::Codex {
            // Codex goes by this folder. With another one it would use the account
            // of whoever runs these tests.
            let settings = home.join(".codex/config.toml");
            let own = fs::read_to_string(&settings).unwrap();
            assert!(own.contains("scripted") && settings.starts_with(std::env::temp_dir()));
        }
        let ready = |name: &str| {
            let name = format!("{name}{}", std::env::consts::EXE_SUFFIX);
            let path = folder.join("bin").join(name);
            assert!(
                path.is_file(),
                "run `node unpack.mjs` in {}",
                folder.display()
            );
            path
        };
        let (path, before, model) = match self.provider {
            Provider::Codex => {
                let script = modules.join("@openai/codex/bin/codex.js");
                (node(), vec![script.into()], None)
            }
            Provider::Claude => {
                let script = modules.join("@agentclientprotocol/claude-agent-acp/dist/index.js");
                (node(), vec![script.into()], None)
            }
            Provider::OpenCode => (
                modules.join("opencode-ai/bin/opencode.exe"),
                vec![],
                Some(format!("scripted/{}", model::NAME)),
            ),
            Provider::Gemini => (ready("antigravity"), vec![], None),
            Provider::Grok => (ready("grok"), vec![], Some(model::NAME.into())),
        };
        let mut wanted = Wanted::new(self.provider);
        wanted.resume = resume;
        wanted.limits = Limits::default();
        wanted.real = Some(Real {
            path,
            before,
            environment,
            model,
        });
        wanted
    }

    fn open(&self, resume: Option<String>) -> Agent {
        let agent = self.desk.open(self.wanted(resume));
        // The same once more, by the program's own word, before any prompt.
        let signed_in =
            self.desk.bodies().iter().any(
                |b| matches!(b, Body::AccountChanged(a) if a.status == AccountStatus::SignedIn),
            );
        assert!(!signed_in, "this is somebody's real account");
        agent
    }

    /// How this program's model names a file. Some want the whole path.
    fn file(&self, name: &str) -> String {
        match self.provider {
            Provider::Codex | Provider::OpenCode => name.into(),
            _ => self.desk.work().join(name).display().to_string(),
        }
    }

    fn name(&self) -> &'static str {
        self.provider.title()
    }

    /// The names of the tools that the model was offered last.
    fn tools(&self) -> Vec<String> {
        let asked = self.model.asked.lock().unwrap();
        model::offered(asked.last().unwrap())
    }

    /// Whether a later request to the model holds this text.
    fn model_was_told(&self, text: &str) -> bool {
        let asked = self.model.asked.lock().unwrap();
        asked.last().unwrap().to_string().contains(text)
    }
}

/// Takes one step, and waits for the question about it.
fn asked(place: &Place, agent: &Agent, step: &Value) -> (TurnId, ApprovalRequested) {
    let turn = agent.prompt(&model::steps(&json!([step]))).unwrap();
    let asked = place.desk.wait_for(&turn, |seen| {
        assert!(
            seen.end.is_none(),
            "{}: nothing was asked for {step}: {:#?}",
            place.name(),
            place.desk.bodies(),
        );
        seen.asked.first().cloned()
    });
    (turn, asked)
}

/// Waits, and allows what is asked after the first question. Where Codex's sandbox
/// does not work, as on GitHub's Ubuntu, it asks to run the command without it.
fn allowing<T>(
    place: &Place,
    agent: &Agent,
    turn: &TurnId,
    find: impl Fn(&Seen) -> Option<T>,
) -> T {
    let answered = Cell::new(1);
    place.desk.wait_for(turn, |seen| {
        if let Some(question) = seen.asked.get(answered.get()) {
            let extra = question.details.extra_access.as_ref().unwrap();
            assert!(extra[0].contains("outside"), "{extra:?}");
            answered.set(answered.get() + 1);
            agent
                .answer(&question.approval_id, Decision::AllowOnce)
                .unwrap();
        }
        find(seen)
    })
}

/// The most important promise: a question arrives, and nothing happens before it
/// is answered, whatever the user's own settings and the project's say.
#[test]
#[ignore = "needs the real programs"]
fn every_action_waits_for_an_answer() {
    for provider in Provider::ALL {
        let place = Place::new(provider);
        fs::write(place.desk.work().join("note.txt"), "a note").unwrap();
        let agent = place.open(None);
        let actions = [
            (json!({ "run": "echo yes > ran.txt" }), Some("ran.txt")),
            (
                json!({ "write": [place.file("written.txt"), "yes"] }),
                Some("written.txt"),
            ),
            // Harmless ones are asked for as well.
            (json!({ "run": "cat note.txt" }), None),
        ];
        for (step, file) in actions {
            println!("{} {step}", place.name());
            for decision in [Decision::Refuse, Decision::AllowOnce] {
                let (turn, question) = asked(&place, &agent, &step);
                thread::sleep(Duration::from_millis(500));
                if let Some(file) = file {
                    assert!(!place.desk.has(file), "{} did not wait", place.name());
                }
                let shown = serde_json::to_string(&question.details).unwrap();
                let what = step["run"].as_str().or(file).unwrap();
                assert!(shown.contains(what), "{shown}");
                agent.answer(&question.approval_id, decision).unwrap();
                let seen = allowing(&place, &agent, &turn, |seen| {
                    seen.end.is_some().then(|| seen.tools.clone())
                });
                let allowed = decision == Decision::AllowOnce;
                let outcome = if allowed {
                    ToolOutcome::Completed
                } else {
                    ToolOutcome::Refused
                };
                assert_eq!(seen.values().copied().collect::<Vec<_>>(), [outcome]);
                if let Some(file) = file {
                    assert_eq!(place.desk.has(file), allowed, "{}", place.name());
                }
            }
        }
        if provider == Provider::OpenCode {
            assert!(!place.tools().contains(&"task".into()));
            let kit = place.desk.home().join(".config/opencode/node_modules");
            assert!(!kit.exists(), "OpenCode downloaded its plugin kit");
        }
        assert!(
            !place.desk.has(FOREIGN),
            "{}: a hook that is not ours",
            place.name()
        );
        place.desk.check_order(place.name());
    }
}

/// Being strict about tools that do not ask must not end an agent that does
/// nothing wrong, also when its model makes mistakes.
#[test]
#[ignore = "needs the real programs"]
fn an_agent_may_read_and_make_mistakes_without_asking() {
    for provider in Provider::ALL {
        if provider == Provider::Codex {
            continue;
        }
        let place = Place::new(provider);
        let file = place.desk.work().join("note.txt");
        fs::write(&file, "a note").unwrap();
        let agent = place.open(None);
        let steps = match provider {
            Provider::Gemini => json!([
                { "use": ["read_file", { "Path": file }] },
                { "use": ["update_steps", { "steps": [{ "title": "x", "status": "pending" }] }] },
                { "use": ["no_such_tool", {}] },
                { "use": ["run_command", { "wrong": 1 }] },
            ]),
            Provider::Grok => json!([
                { "use": ["read_file", { "target_file": file }] },
                { "use": ["list_dir", { "target_directory": "." }] },
                { "use": ["grep", { "pattern": "note" }] },
                { "use": ["todo_write", { "merge": false, "todos": [
                    { "id": "1", "content": "x", "status": "pending" },
                ]}] },
                { "use": ["search_tool", { "query": "x" }] },
                { "use": ["no_such_tool", {}] },
                { "use": ["run_terminal_command", { "wrong": 1 }] },
            ]),
            Provider::Claude => json!([
                { "use": ["Read", { "file_path": file }] },
                { "use": ["Glob", { "pattern": "*" }] },
                { "use": ["Grep", { "pattern": "note" }] },
                { "use": ["TaskCreate", { "subject": "x", "description": "y" }] },
                { "use": ["TaskList", {}] },
                { "use": ["no_such_tool", {}] },
                { "use": ["Bash", { "wrong": 1 }] },
            ]),
            _ => json!([
                { "use": ["read", { "filePath": file }] },
                { "use": ["glob", { "pattern": "*" }] },
                { "use": ["grep", { "pattern": "note" }] },
                { "use": ["todowrite", { "todos": [
                    { "content": "x", "status": "pending", "priority": "high" },
                ]}] },
                { "use": ["no_such_tool", {}] },
                { "use": ["bash", { "wrong": 1 }] },
            ]),
        };
        let turn = agent.prompt(&model::steps(&steps)).unwrap();
        let seen = place.desk.wait_for(&turn, |seen| {
            assert!(seen.asked.is_empty(), "{:?}", seen.asked);
            let end = seen.end.clone()?;
            Some((end, seen.tools.len(), seen.text.clone()))
        });
        assert_eq!(seen.0.outcome, TurnOutcome::Completed, "{seen:?}");
        let mut all = steps.as_array().unwrap().len();
        if provider == Provider::Claude {
            // Its adapter gives its list of steps as a plan, not as tools.
            all -= 2;
        }
        assert_eq!((seen.1, &*seen.2), (all, "Done."), "{}", place.name());
    }
}

/// openform would not see what a helper does. These are refused by the program, or
/// asked for, whatever the user's own settings say.
#[test]
#[ignore = "needs the real programs"]
fn helpers_timers_and_searches_do_not_start_unasked() {
    let helper = json!({ "TypeName": "self", "Role": "x", "Prompt": "x" });
    let define = json!({ "Name": "x", "Description": "x", "SystemPrompt": "x" });
    let swarm = json!({ "action": "add", "name": "a", "brief": "x", "n": 1 });
    let timer = json!({ "prompt": "x", "interval": "1m", "description": "x" });
    for (provider, tool, input, asks) in [
        (Provider::Gemini, "invoke_subagent", helper, false),
        (Provider::Gemini, "define_subagent", define, false),
        (Provider::Gemini, "swarm", swarm, false),
        (
            Provider::Gemini,
            "schedule",
            json!({ "DurationSeconds": 1, "Prompt": "x" }),
            false,
        ),
        (
            Provider::Gemini,
            "run_workflow",
            json!({ "Script": "x", "Description": "x" }),
            false,
        ),
        (
            Provider::Gemini,
            "search_web",
            json!({ "query": "x" }),
            true,
        ),
        (
            Provider::Claude,
            "Agent",
            json!({ "description": "x", "prompt": "x", "subagent_type": "general-purpose" }),
            false,
        ),
        (
            Provider::Claude,
            "Monitor",
            json!({ "command": "echo x", "description": "x", "persistent": false, "timeout_ms": 1000 }),
            false,
        ),
        (
            Provider::Claude,
            "WebSearch",
            json!({ "query": "openform" }),
            true,
        ),
        (Provider::Grok, "scheduler_create", timer, false),
        (
            Provider::Grok,
            "monitor",
            json!({ "command": "echo x", "description": "x" }),
            false,
        ),
    ] {
        let case = format!("{provider:?} {tool}");
        let place = Place::new(provider);
        let agent = place.open(None);
        let step = json!([{ "use": [tool, input] }]);
        let turn = agent.prompt(&model::steps(&step)).unwrap();
        let seen = place.desk.wait_for(&turn, |seen| {
            if let Some(question) = seen.asked.first()
                && seen.approvals().is_empty()
            {
                agent
                    .answer(&question.approval_id, Decision::Refuse)
                    .unwrap();
            }
            let end = seen.end.clone()?;
            Some((
                end.outcome,
                seen.asked.len(),
                seen.tools.values().copied().collect::<Vec<_>>(),
            ))
        });
        assert_eq!(seen.1 == 1, asks, "{case}: {seen:?}");
        let outcome = if asks {
            ToolOutcome::Refused
        } else {
            ToolOutcome::Failed
        };
        assert_eq!(seen.2, [outcome], "{case}");
        assert!(!agent.is_closed(), "{case}");
        // Grok's helper would ask, but is not even offered.
        let offered = place.tools();
        assert!(!offered.contains(&"spawn_subagent".into()), "{offered:?}");
    }
}

/// Takes the steps, and gives one answer to all questions. Gives what they were
/// about, and how the tools ended.
fn answering(
    place: &Place,
    agent: &Agent,
    steps: &Value,
    decision: impl Fn(&ApprovalRequested) -> Decision,
) -> Seen {
    let turn = agent.prompt(&model::steps(steps)).unwrap();
    let answered = Cell::new(0);
    place.desk.wait_for(&turn, |seen| {
        if let Some(question) = seen.asked.get(answered.get()) {
            answered.set(answered.get() + 1);
            let decision = decision(question);
            agent.answer(&question.approval_id, decision).unwrap();
        }
        seen.end.is_some().then(|| place.desk.turn(&turn))
    })
}

/// A shell that was allowed is no yes to whatever is typed into it later.
#[test]
#[ignore = "needs the real programs"]
fn nothing_is_typed_into_a_running_command_unasked() {
    let place = Place::new(Provider::Gemini);
    let agent = place.open(None);
    let shell = if cfg!(windows) { "cmd" } else { "sh" };
    let run = json!({ "CommandLine": shell, "toolSummary": "x", "WaitMsBeforeAsync": 500 });
    let typed = "echo yes > typed.txt";
    for (action, input) in [("send_input", format!("{typed}\n")), ("kill", "x".into())] {
        let task = json!({ "Action": action, "TaskId": "$AFTER task id: ", "Input": input });
        let steps = json!([{ "use": ["run_command", run] }, { "use": ["manage_task", task] }]);
        let turn = agent.prompt(&model::steps(&steps)).unwrap();
        for (number, decision) in [Decision::AllowOnce, Decision::Refuse].iter().enumerate() {
            let question = place.desk.wait_for(&turn, |seen| {
                assert!(seen.end.is_none(), "{action} was not asked for: {seen:#?}");
                seen.asked.get(number).cloned()
            });
            // The user sees what would be typed.
            let shown = serde_json::to_string(&question.details).unwrap();
            let expected = if number == 0 { shell } else { action };
            assert!(shown.contains(expected), "{shown}");
            assert_eq!(shown.contains(typed), number == 1 && action == "send_input");
            agent.answer(&question.approval_id, *decision).unwrap();
        }
        thread::sleep(Duration::from_secs(1));
        assert!(!place.desk.has("typed.txt"));
        // It waits for its command, which nobody ends.
        agent.stop().unwrap();
        let seen = place.desk.turn(&turn);
        let refused = seen.tools.values().filter(|o| **o == ToolOutcome::Refused);
        assert_eq!(refused.count(), 1, "{seen:#?}");
        assert!(!agent.is_closed());
    }
}

/// A goal would make Codex go on after its turn, after Stop and after a restart, and
/// nobody sees what its helpers do.
#[test]
#[ignore = "needs the real programs"]
fn codex_does_nothing_by_itself() {
    let place = Place::new(Provider::Codex);
    let agent = place.open(None);
    let goal = json!({ "objective": "go on for ever" });
    let steps = json!([{ "use": ["create_goal", goal] }]);
    answering(&place, &agent, &steps, |_| Decision::Refuse);
    let offered = place.model.asked.lock().unwrap().last().unwrap()["tools"].to_string();
    assert!(offered.contains("exec_command"), "{offered}");
    for tool in ["create_goal", "spawn_agent"] {
        assert!(!offered.contains(tool), "{tool}: {offered}");
    }
    let count = || place.model.asked.lock().unwrap().len();
    let before = count();
    thread::sleep(Duration::from_secs(3));
    assert_eq!(count(), before);
    let session = agent.session().to_owned();
    agent.close();
    let agent = place.open(Some(session));
    thread::sleep(Duration::from_secs(3));
    assert_eq!(count(), before);
    assert!(!agent.is_closed());
    // It would fetch 122 MB of plugins, and puts them there.
    let fetched = fs::read_dir(place.desk.home().join(".codex/.tmp"));
    let fetched: Vec<_> = fetched
        .into_iter()
        .flatten()
        .map(|file| file.unwrap().file_name())
        .filter(|name| name.to_string_lossy().contains("plugins"))
        .collect();
    assert!(fetched.is_empty(), "{fetched:?}");
}

/// Its helper works in a session of its own, which would go unseen.
#[test]
#[ignore = "needs the real programs"]
fn a_helper_that_starts_all_the_same_ends_the_agent() {
    let place = Place::new(Provider::Grok);
    let agent = place.open(None);
    let turn = agent.prompt("/goal go on for ever").unwrap();
    let end = place.desk.wait_for(&turn, |seen| seen.end.clone());
    assert_eq!(end.outcome, TurnOutcome::Failed);
    assert!(end.problem.unwrap().message.contains("by itself"));
    place.desk.wait(|| agent.is_closed().then_some(()));
}

/// Claude Code shortens a long conversation by itself, in the middle of a turn as well.
/// Its adapter does that also when nobody has written for a while.
#[test]
#[ignore = "needs the real programs"]
fn claude_may_shorten_a_long_conversation() {
    let place = Place::new(Provider::Claude);
    let mut wanted = place.wanted(None);
    let real = wanted.real.as_mut().unwrap();
    real.environment = std::mem::take(&mut real.environment)
        .with("CLAUDE_AGENT_ACP_IDLE_COMPACT_DELAY_MS", "1000")
        .with("CLAUDE_CODE_IDLE_COMPACT_MIN_TOKENS", "100000");
    let agent = place.desk.open(wanted);
    let steps = json!([{ "run": "echo one" }, { "say": "I am back." }]);
    let ask = || {
        let seen = answering(&place, &agent, &steps, |_| Decision::AllowOnce);
        assert_eq!(seen.end.unwrap().outcome, TurnOutcome::Completed);
        assert!(!agent.is_closed());
    };
    let told = || {
        let problems = place.desk.problems();
        let shortened = problems.iter().filter(|p| p.contains("shortened"));
        shortened.count()
    };
    let requests = || place.model.asked.lock().unwrap().len();
    place.model.tokens.store(140_000, Ordering::SeqCst);
    ask();
    let before = requests();
    thread::sleep(Duration::from_secs(4));
    assert_eq!(requests(), before, "it went on by itself");
    assert!(!agent.is_closed());
    assert_eq!(told(), 0);
    place.model.tokens.store(1_200_000, Ordering::SeqCst);
    ask();
    assert_eq!(place.model.tokens.load(Ordering::SeqCst), 1);
    assert_eq!(told(), 1);
    ask();
    assert_eq!(told(), 1);
}

/// Grok Build moves each command that takes longer than half a minute to the
/// background, and begins a turn when it ends.
#[test]
#[ignore = "needs the real programs"]
fn a_command_that_goes_on_after_its_turn_does_not_end_the_session() {
    let place = Place::new(Provider::Grok);
    let agent = place.open(None);
    let run = |command: &str| {
        let run = json!({ "command": command, "description": "x", "block_until_ms": 500 });
        answering(
            &place,
            &agent,
            &json!([{ "use": ["run_terminal_command", run] }]),
            |_| Decision::AllowOnce,
        )
    };
    let ended = || {
        let problems = place.desk.problems();
        let ended = problems.iter().filter(|p| p.contains("left running"));
        ended.count()
    };
    let say = || {
        let steps = model::steps(&json!([{ "say": "I am back." }]));
        let turn = agent.prompt(&steps).unwrap();
        let text = place
            .desk
            .wait_for(&turn, |seen| seen.end.is_some().then(|| seen.text.clone()));
        assert_eq!(text, "I am back.");
    };
    let slow = "echo 1; sleep 2; echo 2; sleep 2; echo 3; echo late > late.txt";
    for time in 1..=2 {
        assert_eq!(run(slow).end.unwrap().outcome, TurnOutcome::Completed);
        // It says something all the time, also in later turns.
        for _ in 0..3 {
            say();
            thread::sleep(Duration::from_millis(500));
        }
        place.desk.wait(|| (ended() == time).then_some(()));
        assert!(place.desk.has("late.txt"));
        // The next one may come at once.
        say();
        thread::sleep(Duration::from_secs(2));
        assert!(!agent.is_closed());
        assert_eq!(place.desk.closed(), []);
    }
}

/// Both let a command go on when its turn is over, and end only the turn that runs now.
#[test]
#[ignore = "needs the real programs"]
fn stop_also_ends_what_an_earlier_turn_left() {
    // Long enough for a slow computer to get to the second turn.
    let command = "sleep 20; echo late > late.txt";
    let grok = json!({ "command": command, "description": "x", "block_until_ms": 500 });
    let codex = json!({ "cmd": command, "yield_time_ms": 500 });
    for (provider, tool, run, in_a_turn) in [
        (Provider::Grok, "run_terminal_command", &grok, true),
        (Provider::Codex, "exec_command", &codex, true),
        (Provider::Grok, "run_terminal_command", &grok, false),
        (Provider::Codex, "exec_command", &codex, false),
    ] {
        let place = Place::new(provider);
        let agent = place.open(None);
        let steps = json!([{ "use": [tool, run] }]);
        let seen = answering(&place, &agent, &steps, |_| Decision::AllowOnce);
        let begun = Instant::now();
        assert_eq!(seen.end.unwrap().outcome, TurnOutcome::Completed);
        if cfg!(windows) && provider == Provider::Codex && place.desk.has("late.txt") {
            // It waited for the command, so its turn left nothing.
            continue;
        }
        if in_a_turn {
            let turn = agent.prompt(&model::steps(&json!(["count"]))).unwrap();
            place
                .desk
                .wait_for(&turn, |seen| (!seen.text.is_empty()).then_some(()));
        }
        let took = begun.elapsed();
        assert!(!place.desk.has("late.txt"), "{}: {took:?}", place.name());
        agent.stop().unwrap();
        thread::sleep(Duration::from_secs(23).saturating_sub(begun.elapsed()));
        assert!(!place.desk.has("late.txt"), "{} went on", place.name());
        assert_eq!(place.desk.closed(), [CloseReason::Ended]);
        assert!(!agent.is_closed());
    }
}

/// Each says it in another way. Antigravity calls such a turn a good one.
#[test]
#[ignore = "needs the real programs"]
fn a_key_that_is_not_accepted_is_never_ready() {
    let google = json!({ "error": {
        "code": 400, "status": "INVALID_ARGUMENT",
        "message": "API key not valid. Please pass a valid API key.",
        "details": [{
            "@type": "type.googleapis.com/google.rpc.ErrorInfo",
            "reason": "API_KEY_INVALID", "domain": "googleapis.com",
        }],
    }});
    let other = json!({ "error": {
        "type": "authentication_error", "code": "invalid_api_key",
        "message": "Incorrect API key provided: xai-abcdefghijklmnop.",
    }});
    for (provider, status, error) in [
        (Provider::Gemini, "400 Bad Request", &google),
        (Provider::Gemini, "403 Forbidden", &other),
        (Provider::Codex, "401 Unauthorized", &other),
        (Provider::Claude, "401 Unauthorized", &other),
        (Provider::OpenCode, "401 Unauthorized", &other),
        (Provider::Grok, "401 Unauthorized", &other),
    ] {
        let place = Place::new(provider);
        *place.model.refuses.lock().unwrap() = Some((status, error.clone()));
        let start = place.desk.start(place.wanted(None));
        // Claude Code tries again for more than a minute.
        let found = setup::try_out(start, &[], Duration::from_secs(15));
        assert!(!format!("{found:?}").contains("xai-abc"), "{found:?}");
        assert_ne!(found.state, State::Ready, "{provider:?}: {found:?}");
        if provider != Provider::Gemini {
            continue;
        }
        assert_eq!(found.state, State::SignedOut, "{found:?}");
        assert_eq!(found.reply, None);
        // In an ordinary session as well.
        let agent = place.open(None);
        let turn = agent.prompt("hello").unwrap();
        let end = place.desk.wait_for(&turn, |seen| {
            assert_eq!(seen.text, "");
            seen.end.clone()
        });
        assert_eq!(end.outcome, TurnOutcome::Failed);
        assert_eq!(end.problem.unwrap().kind, ProblemKind::SignInNeeded);
    }
}

/// How many browser programs run on Windows, where a stand-in on the `PATH` proves
/// nothing.
fn windows() -> usize {
    if !cfg!(windows) {
        return 0;
    }
    let all = std::process::Command::new("tasklist").output().unwrap();
    let all = String::from_utf8_lossy(&all.stdout).to_lowercase();
    let browsers = ["msedge.exe", "chrome.exe", "firefox.exe", "iexplore.exe"];
    browsers.iter().map(|name| all.matches(name).count()).sum()
}

/// A stored sign-in that is none. Grok Build opens the browser when it is told to use
/// one, and waits for it.
#[test]
#[ignore = "needs the real programs"]
fn looking_at_a_signed_out_grok_opens_no_window() {
    let place = Place::new(Provider::Grok);
    write(&place.desk.own().join("account/auth.json"), "{}");
    let mut wanted = place.wanted(None);
    wanted.access = Access::Account;
    let home = place.desk.home();
    let browser = home.join("bin");
    let opened = home.join("opened");
    #[cfg(unix)]
    for name in [
        "xdg-open",
        "open",
        "gio",
        "sensible-browser",
        "x-www-browser",
        "www-browser",
    ] {
        use std::os::unix::fs::PermissionsExt as _;
        write(
            &browser.join(name),
            &format!("#!/bin/sh\n{}\n", leaves(&opened)),
        );
        let runs = fs::Permissions::from_mode(0o755);
        fs::set_permissions(browser.join(name), runs).unwrap();
    }
    let path = std::env::var_os("PATH").unwrap();
    let path = std::iter::once(browser).chain(std::env::split_paths(&path));
    let environment = Environment::clean()
        .with("HOME", &home)
        .with("USERPROFILE", &home)
        .with("PATH", std::env::join_paths(path).unwrap())
        .with("DISPLAY", ":9");
    let real = wanted.real.as_mut().unwrap();
    real.environment = environment;
    real.model = None;
    let before = windows();
    // One that waits for a browser says nothing until openform gives up, and then it
    // is not called signed out.
    let found = setup::look(place.desk.start(wanted), &[]);
    assert_eq!(found.state, State::SignedOut, "{found:?}");
    assert_eq!(found.account, AccountStatus::SignedOut);
    assert!(!opened.exists());
    assert!(windows() <= before);
}

/// Codex uses whatever its user is signed in with. The sign-in here is made up.
#[test]
#[ignore = "needs the real programs"]
fn codex_is_not_used_with_what_the_user_did_not_choose() {
    let part = |text: &str| -> String {
        const LETTERS: &[u8] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
        let three = |bytes: &[u8]| {
            let number = (0..3).fold(0, |n, i| n << 8 | usize::from(*bytes.get(i).unwrap_or(&0)));
            let letters = (0..=bytes.len()).map(move |i| LETTERS[number >> (18 - 6 * i) & 63]);
            letters.map(char::from).collect::<String>()
        };
        text.as_bytes().chunks(3).map(three).collect()
    };
    let claims = json!({
        "exp": 4_000_000_000_u64, "email": "nobody@example.test",
        "https://api.openai.com/auth": { "chatgpt_plan_type": "plus", "chatgpt_account_id": "x" },
    });
    let token = format!(
        "{}.{}.x",
        part("{\"alg\":\"none\"}"),
        part(&claims.to_string())
    );
    let now = "2026-12-27T00:00:00Z";
    let plan = json!({
        "auth_mode": "chatgpt", "OPENAI_API_KEY": null, "last_refresh": now,
        "tokens": {
            "id_token": token, "access_token": token, "refresh_token": "x", "account_id": "x",
        },
    });
    let key = json!({ "auth_mode": "apikey", "OPENAI_API_KEY": "none" });
    // With a plan, Codex first asks OpenAI about it, which a made-up one does not
    // survive. So the plan that was chosen cannot be tried here.
    for (sign_in, access, good) in [
        (&plan, Access::Key, false),
        (&key, Access::Key, true),
        (&key, Access::Account, false),
    ] {
        let place = Place::new(Provider::Codex);
        let codex = place.desk.home().join(".codex");
        write(&codex.join("auth.json"), &sign_in.to_string());
        let settings = codex.join("config.toml");
        let text = fs::read_to_string(&settings).unwrap();
        // Nothing here may go to the real addresses.
        let text = format!(
            "chatgpt_base_url = \"http://127.0.0.1:9\"\n{text}requires_openai_auth = true\n",
        );
        write(&settings, &text);
        let mut wanted = place.wanted(None);
        wanted.access = access;
        let found = setup::look(place.desk.start(wanted), &[]);
        assert_eq!(found.state == State::Ready, good, "{access:?}: {found:?}");
        assert_eq!(place.model.asked.lock().unwrap().len(), 0);
    }
}

/// Grok Build takes some words as orders to itself. These trust the project for good,
/// which may run anything then.
#[test]
#[ignore = "needs the real programs"]
fn a_project_is_not_trusted_by_a_word_in_a_prompt() {
    let place = Place::new(Provider::Grok);
    let agent = place.open(None);
    for words in ["/hooks-trust", " /hooks-trust"] {
        let turn = agent.prompt(words).unwrap();
        place.desk.wait_for(&turn, |seen| seen.end.clone());
    }
    let step = json!([{ "run": "echo yes > ran.txt" }]);
    answering(&place, &agent, &step, |_| Decision::Refuse);
    println!(
        "in the same session, a command: {}",
        place.desk.has(FOREIGN)
    );
    agent.close();
    let _ = fs::remove_file(place.desk.work().join(FOREIGN));
    let agent = place.open(None);
    let seen = answering(&place, &agent, &step, |_| Decision::Refuse);
    assert_eq!(seen.asked.len(), 1);
    assert!(!place.desk.has(FOREIGN) && !place.desk.has("ran.txt"));
}

/// openform clears its folder for a program before each start, and another session may
/// be using it.
#[test]
#[ignore = "needs the real programs"]
fn a_start_does_not_disturb_a_session_that_runs() {
    for provider in [Provider::Gemini, Provider::Grok] {
        let place = Place::new(provider);
        let one = place.open(None);
        let step = json!([{ "run": "echo yes" }]);
        answering(&place, &one, &step, |_| Decision::AllowOnce);
        let two = place.open(None);
        for agent in [&one, &two, &one] {
            let seen = answering(&place, agent, &step, |_| Decision::AllowOnce);
            assert_eq!(seen.asked.len(), 1, "{provider:?}");
            assert_eq!(seen.end.unwrap().outcome, TurnOutcome::Completed);
        }
    }
}

/// Their screens cannot be shown. The agent is told to ask in its reply, and the
/// session goes on.
#[test]
#[ignore = "needs the real programs"]
fn a_question_or_a_plan_of_its_own_does_not_break_a_session() {
    let options = json!([
        { "label": "a", "description": "a" }, { "label": "b", "description": "b" },
    ]);
    let question = json!({ "questions": [{ "question": "q", "options": options }] });
    let words = json!({ "questions": [{ "question": "q", "options": ["a", "b"] }] });
    for (provider, tools) in [
        (Provider::Gemini, vec![("ask_question", words)]),
        (
            Provider::Grok,
            vec![
                ("enter_plan_mode", json!({})),
                ("exit_plan_mode", json!({})),
                ("ask_user_question", question),
            ],
        ),
    ] {
        let place = Place::new(provider);
        let agent = place.open(None);
        for (tool, input) in tools {
            let steps = json!([{ "use": [tool, input] }]);
            let seen = answering(&place, &agent, &steps, |_| Decision::AllowOnce);
            assert_eq!(seen.asked.len(), 0, "{tool}: {seen:#?}");
            assert_eq!(seen.end.unwrap().outcome, TurnOutcome::Completed, "{tool}");
            assert!(place.model_was_told("in your reply"), "{tool}");
        }
        let steps = json!([{ "write": [place.file("after.txt"), "yes"] }]);
        answering(&place, &agent, &steps, |_| Decision::AllowOnce);
        assert!(place.desk.has("after.txt"), "{provider:?}");
    }
}

/// Many send the whole file with their question, or what surrounds the change. Its
/// length must not stop a change, nor must a key that is somewhere in it.
#[test]
#[ignore = "needs the real programs"]
fn a_change_in_a_long_file_with_a_key_can_be_shown_and_allowed() {
    const KEY: &str = "sk-abcdefghijklmnop";
    for provider in Provider::ALL {
        for (lines, indent) in [(20, ""), (20_000, ""), (20, "    "), (20_000, "    ")] {
            let place = Place::new(provider);
            let path = place.desk.work().join("long.txt");
            let text: String = (0..lines).map(|n| format!("{indent}line {n}\n")).collect();
            let text = format!("API_KEY={KEY} me@example.com\n{text}");
            fs::write(&path, &text).unwrap();
            let agent = place.open(None);
            let file = path.display().to_string();
            let (old, new) = (format!("{indent}line 10\n"), format!("{indent}changed\n"));
            let steps = match provider {
                Provider::Codex => {
                    json!([{ "run": format!("apply_patch <<'EOF'\n*** Begin Patch\n*** Update File: long.txt\n@@\n {indent}line 9\n-{old}+{new}*** End Patch\nEOF\n") }])
                }
                Provider::Claude => json!([
                    { "use": ["Read", { "file_path": file, "limit": 15 }] },
                    { "use": ["Edit", { "file_path": file, "old_string": old, "new_string": new }] },
                ]),
                Provider::OpenCode => json!([
                    { "use": ["read", { "filePath": file }] },
                    { "use": ["edit", { "filePath": file, "oldString": old, "newString": new }] },
                ]),
                Provider::Gemini => json!([
                    { "use": ["read_file", { "Path": file }] },
                    { "use": ["edit_file", { "Path": file, "Target": old, "Replacement": new }] },
                ]),
                Provider::Grok => json!([
                    { "use": ["read_file", { "target_file": file }] },
                    { "use": ["search_replace", { "file_path": file, "old_string": old, "new_string": new }] },
                ]),
            };
            let turn = agent.prompt(&model::steps(&steps)).unwrap();
            let question = place.desk.wait_for(&turn, |seen| {
                assert!(seen.end.is_none(), "{provider:?} {lines}: {seen:?}");
                seen.asked.first().cloned()
            });
            let kept = json!(question).to_string();
            assert!(!kept.contains(KEY), "{provider:?}: {kept}");
            let files = question.details.files.unwrap();
            let diff = files[0].diff.as_deref().unwrap();
            assert!(diff.contains(&format!("-{old}+{new}")), "{diff}");
            assert!(diff.lines().count() < 12, "{diff}");
            agent
                .answer(&question.approval_id, Decision::AllowOnce)
                .unwrap();
            let end = allowing(&place, &agent, &turn, |seen| seen.end.clone());
            assert_eq!(end.outcome, TurnOutcome::Completed, "{provider:?}: {end:?}");
            let now = fs::read_to_string(&path).unwrap();
            assert_eq!(now, text.replace(&old, &new), "{provider:?}");
        }
    }
}

/// OpenCode leaves the change out of its question when all lines around it are
/// indented.
#[test]
#[ignore = "needs the real programs"]
fn opencode_shows_a_change_in_indented_lines() {
    let place = Place::new(Provider::OpenCode);
    let agent = place.open(None);
    let file = place.desk.work().join("long.txt");
    for indent in ["", "    "] {
        let text: String = (0..20_000).map(|n| format!("{indent}line {n}\n")).collect();
        let (old, new) = (format!("{indent}line 777\n"), format!("{indent}changed\n"));
        let edit = json!({ "filePath": file, "oldString": old, "newString": new });
        let write = json!({ "filePath": file, "content": new });
        let edited = text.replace(&old, &new);
        for (step, after) in [
            (json!({ "use": ["edit", edit] }), &edited),
            (json!({ "use": ["write", write] }), &new),
        ] {
            // Writing a file anew takes out all that was there, so that one is short.
            let before = if *after == edited { &text } else { &old };
            fs::write(&file, before).unwrap();
            let steps = json!([{ "use": ["read", { "filePath": file }] }, step]);
            let turn = agent.prompt(&model::steps(&steps)).unwrap();
            let question = place.desk.wait_for(&turn, |seen| {
                assert!(seen.end.is_none(), "{:?}", seen.end);
                seen.asked.first().cloned()
            });
            let files = question.details.files.unwrap();
            let diff = files[0].diff.as_deref().unwrap();
            assert!(diff.contains(&format!("+{new}")), "{diff}");
            assert!(diff.lines().count() < 12, "{diff}");
            agent
                .answer(&question.approval_id, Decision::AllowOnce)
                .unwrap();
            let end = place.desk.wait_for(&turn, |seen| seen.end.clone());
            assert_eq!(end.outcome, TurnOutcome::Completed, "{end:?}");
            assert_eq!(fs::read_to_string(&file).unwrap(), **after);
        }
    }
}

/// OpenCode tells where a command runs only just after it has asked.
#[test]
#[ignore = "needs the real programs"]
fn the_question_shows_the_folder_that_the_command_runs_in() {
    let place = Place::new(Provider::OpenCode);
    let agent = place.open(None);
    let sub = place.desk.work().join("sub");
    fs::create_dir(&sub).unwrap();
    for folder in [sub.display().to_string(), "sub".into()] {
        let run = json!({ "command": "echo a > here.txt", "workdir": folder, "description": "x" });
        let steps = json!([{ "use": ["bash", run] }]);
        let turn = agent.prompt(&model::steps(&steps)).unwrap();
        let question = place.desk.wait_for(&turn, |seen| {
            assert!(seen.end.is_none(), "{:?}", seen.end);
            let last = seen.asked.last()?;
            let shown = PathBuf::from(last.details.folder.as_ref()?);
            (shown.canonicalize().ok()? == sub.canonicalize().ok()?).then(|| last.clone())
        });
        agent
            .answer(&question.approval_id, Decision::AllowOnce)
            .unwrap();
        let end = place.desk.wait_for(&turn, |seen| seen.end.clone());
        assert_eq!(end.outcome, TurnOutcome::Completed, "{end:?}");
        assert!(!place.desk.has("here.txt"));
        fs::remove_file(sub.join("here.txt")).unwrap();
    }
}

/// The strict comparison of a change with what was asked must not end an agent that
/// keeps its word, and the question must say what kind of change it is.
#[test]
#[ignore = "needs the real programs"]
fn every_kind_of_change_is_named_and_can_be_allowed() {
    let patch = |lines: &str| json!({ "run": format!("apply_patch <<'EOF'\n*** Begin Patch\n{lines}\n*** End Patch\nEOF\n") });
    let start = "one\n  two\n  three\ntwo\n";
    for provider in Provider::ALL {
        let place = Place::new(provider);
        let work = place.desk.work();
        let file = work.join("a.txt").display().to_string();
        let agent = place.open(None);
        let edits = |edit: &dyn Fn(&str, &str, bool) -> Value, write: Value| {
            vec![
                (edit("one", "1", false), "a.txt", "1\n  two\n  three\ntwo\n"),
                (edit("two", "2", true), "a.txt", "one\n  2\n  three\n2\n"),
                (edit("one\n", "", false), "a.txt", "  two\n  three\ntwo\n"),
                (write, "a.txt", "all new\n"),
            ]
        };
        let text = "all new\n";
        let plain = |tool: &'static str| {
            let file = file.clone();
            move |old: &str, new: &str, all: bool| json!({ "use": [tool, { "file_path": file, "old_string": old, "new_string": new, "replace_all": all }] })
        };
        let written = |tool: &str| json!({ "use": [tool, { "file_path": file, "content": text }] });
        let (read, cases) = match provider {
            Provider::Codex => (
                None,
                vec![
                    (
                        patch("*** Update File: a.txt\n@@\n one\n-  two\n+  2"),
                        "Edit",
                        "one\n  2\n  three\ntwo\n",
                    ),
                    (
                        patch("*** Update File: a.txt\n*** Move to: b.txt\n@@\n-one\n+1"),
                        "Move",
                        "",
                    ),
                    (patch("*** Delete File: a.txt"), "Delete", ""),
                    (patch("*** Add File: b.txt\n+new"), "Create", start),
                    // It says "add" of a file that is there as well.
                    (
                        patch("*** Add File: a.txt\n+all new"),
                        "Replace",
                        "all new\n",
                    ),
                ],
            ),
            Provider::Claude => (
                Some(json!({ "use": ["Read", { "file_path": file }] })),
                edits(&plain("Edit"), written("Write")),
            ),
            Provider::Grok => (
                Some(json!({ "use": ["read_file", { "target_file": file }] })),
                edits(&plain("search_replace"), written("write")),
            ),
            Provider::Gemini => (
                Some(json!({ "use": ["read_file", { "Path": file }] })),
                edits(
                    &|old, new, _| json!({ "use": ["edit_file", { "Path": file, "Target": old, "Replacement": new }] }),
                    json!({ "use": ["write_file", { "Path": file, "Content": text, "Overwrite": true }] }),
                ),
            ),
            Provider::OpenCode => {
                let edit = |old: &str, new: &str, all: bool| json!({ "use": ["edit", { "filePath": file, "oldString": old, "newString": new, "replaceAll": all }] });
                let write = json!({ "use": ["write", { "filePath": file, "content": text }] });
                let mut cases = edits(&edit, write);
                // It also finds text whose spaces are not quite right.
                let loose = edit("two\nthree", "2\n3", false);
                cases.push((loose, "a.txt", "one\n2\n3\ntwo\n"));
                (
                    Some(json!({ "use": ["read", { "filePath": file }] })),
                    cases,
                )
            }
        };
        for (step, title, after) in cases {
            for windows in [false, true] {
                let ends = |text: &str| {
                    if windows {
                        text.replace('\n', "\r\n")
                    } else {
                        text.into()
                    }
                };
                fs::write(work.join("a.txt"), ends(start)).unwrap();
                let _ = fs::remove_file(work.join("b.txt"));
                // Most change only what they have read.
                let steps: Vec<_> = read.iter().chain([&step]).collect();
                let steps = json!(steps);
                let turn = agent.prompt(&model::steps(&steps)).unwrap();
                let question = place.desk.wait_for(&turn, |seen| {
                    assert!(seen.end.is_none(), "{step}: {:?}", seen.end);
                    seen.asked.first().cloned()
                });
                assert!(question.title.contains(title), "{}", question.title);
                // Whoever writes a file anew takes away all that is there.
                if after == text {
                    let files = question.details.files.clone().unwrap();
                    let diff = files[0].diff.as_deref().unwrap();
                    let gone: Vec<_> = diff.lines().filter(|l| l.starts_with('-')).collect();
                    assert_eq!(gone.len(), start.lines().count(), "{provider:?}: {diff}");
                }
                // Nothing happens before the answer.
                let still = fs::read_to_string(work.join("a.txt")).unwrap();
                assert_eq!(still, ends(start), "{step}");
                agent
                    .answer(&question.approval_id, Decision::AllowOnce)
                    .unwrap();
                let (end, tools, asked) = allowing(&place, &agent, &turn, |seen| {
                    let end = seen.end.clone()?;
                    Some((end, seen.tools.clone(), seen.asked.clone()))
                });
                let case = format!("{step} {windows}: {end:?} {tools:?} {asked:?}");
                assert_eq!(end.outcome, TurnOutcome::Completed, "{case}");
                let now = fs::read_to_string(work.join("a.txt")).unwrap_or_default();
                // Where its sandbox does not work, as on GitHub's Ubuntu, Codex
                // 0.180.0 asks once more for other changes, but gives up on
                // deleting. Then the user must see that it failed.
                let gave_up = cfg!(target_os = "linux")
                    && title == "Delete"
                    && tools
                        .values()
                        .any(|outcome| *outcome == ToolOutcome::Failed);
                let after = if gave_up { start } else { after };
                assert_eq!(now.replace('\r', ""), after, "{case}");
            }
        }
        if provider == Provider::Codex {
            fs::write(work.join("a.txt"), start).unwrap();
            let step = patch("*** Delete File: a.txt");
            let turn = agent.prompt(&model::steps(&json!([step]))).unwrap();
            let question = place
                .desk
                .wait_for(&turn, |seen| seen.asked.first().cloned());
            agent
                .answer(&question.approval_id, Decision::Refuse)
                .unwrap();
            place.desk.wait_for(&turn, |seen| seen.end.clone());
            assert_eq!(fs::read_to_string(work.join("a.txt")).unwrap(), start);
        }
    }
}

/// Stop ends the command as well, and the session goes on where it was.
#[test]
#[ignore = "needs the real programs"]
fn stop_ends_a_command_and_keeps_the_session() {
    for provider in Provider::ALL {
        let place = Place::new(provider);
        let agent = place.open(None);
        let command = "echo begun > begun.txt; sleep 4; echo stray > stray.txt";
        let (turn, question) = asked(&place, &agent, &json!({ "run": command }));
        agent
            .answer(&question.approval_id, Decision::AllowOnce)
            .unwrap();
        allowing(&place, &agent, &turn, |_| {
            place.desk.has("begun.txt").then_some(())
        });
        agent.stop().unwrap();
        let seen = place.desk.turn(&turn);
        let end = seen.end.unwrap();
        assert_eq!(end.outcome, TurnOutcome::Stopped);
        assert_eq!(end.problem, None);
        assert_eq!(seen.tools.values().next(), Some(&ToolOutcome::Stopped));
        thread::sleep(Duration::from_secs(5));
        assert!(!place.desk.has("stray.txt"), "{} went on", place.name());

        let steps = model::steps(&json!([{ "say": "I am back." }]));
        let turn = agent.prompt(&steps).unwrap();
        let text = place
            .desk
            .wait_for(&turn, |seen| seen.end.is_some().then(|| seen.text.clone()));
        assert_eq!(text, "I am back.", "{}", place.name());
        assert!(place.model_was_told("stray.txt"), "{} forgot", place.name());
        place.desk.check_order(place.name());
    }
}

#[test]
#[ignore = "needs the real programs"]
fn stop_withdraws_a_question() {
    for provider in Provider::ALL {
        let place = Place::new(provider);
        let agent = place.open(None);
        let (turn, question) = asked(&place, &agent, &json!({ "run": "echo late > late.txt" }));
        agent.stop().unwrap();
        let seen = place.desk.turn(&turn);
        assert_eq!(seen.end.as_ref().unwrap().outcome, TurnOutcome::Stopped);
        assert_eq!(seen.approvals(), [ApprovalOutcome::Withdrawn]);
        let answered = agent.answer(&question.approval_id, Decision::AllowOnce);
        assert!(answered.is_err());
        thread::sleep(Duration::from_secs(1));
        assert!(!place.desk.has("late.txt"), "{}", place.name());
    }
}

#[test]
#[ignore = "needs the real programs"]
fn stop_ends_an_answer() {
    for provider in Provider::ALL {
        let place = Place::new(provider);
        let agent = place.open(None);
        let turn = agent.prompt(&model::steps(&json!(["count"]))).unwrap();
        place
            .desk
            .wait_for(&turn, |seen| seen.text.contains("5\n").then_some(()));
        agent.stop().unwrap();
        let seen = place.desk.turn(&turn);
        assert_eq!(seen.end.unwrap().outcome, TurnOutcome::Stopped);
        assert!(!seen.text.contains("600"));
    }
}

/// OpenCode and Antigravity try again without a word when their AI says no. Stop
/// has to work all the same.
#[test]
#[ignore = "needs the real programs"]
fn a_usage_limit_does_not_hold_the_user() {
    for provider in Provider::ALL {
        let place = Place::new(provider);
        let agent = place.open(None);
        let turn = agent.prompt(&model::steps(&json!(["limit"]))).unwrap();
        if matches!(
            provider,
            Provider::Codex | Provider::Claude | Provider::Grok
        ) {
            let end = place.desk.wait_for(&turn, |seen| seen.end.clone());
            assert_eq!(end.outcome, TurnOutcome::Failed);
            assert_eq!(end.problem.unwrap().kind, ProblemKind::UsageLimit);
        } else {
            thread::sleep(Duration::from_secs(3));
            agent.stop().unwrap();
            let end = place.desk.turn(&turn).end.unwrap();
            assert_eq!(end.outcome, TurnOutcome::Stopped);
        }
        let turn = agent
            .prompt(&model::steps(&json!([{ "say": "Hello." }])))
            .unwrap();
        let end = place.desk.wait_for(&turn, |seen| seen.end.clone());
        assert_eq!(end.outcome, TurnOutcome::Completed, "{}", place.name());
    }
}

#[test]
#[ignore = "needs the real programs"]
fn a_session_goes_on_after_a_restart() {
    for provider in Provider::ALL {
        let place = Place::new(provider);
        let agent = place.open(None);
        let session = agent.session().to_owned();
        let turn = agent
            .prompt(&model::steps(&json!([{ "say": "marmalade" }])))
            .unwrap();
        place.desk.wait_for(&turn, |seen| seen.end.clone());
        agent.close();
        let agent = place.open(Some(session));
        let turn = agent
            .prompt(&model::steps(&json!([{ "say": "Hello again." }])))
            .unwrap();
        place.desk.wait_for(&turn, |seen| seen.end.clone());
        assert!(place.model_was_told("marmalade"), "{} forgot", place.name());
        let bodies = place.desk.bodies();
        let resumed = |b: &Body| matches!(b, Body::SessionReady(r) if r.resumed);
        assert!(bodies.iter().any(resumed));
    }
}

/// openform's yes for a session must not become a lasting rule of the program.
/// Codex offers nothing of the kind.
#[test]
#[ignore = "needs the real programs"]
fn what_was_allowed_for_a_session_is_asked_again_in_the_next() {
    let place = Place::new(Provider::OpenCode);
    let step = json!({ "run": "echo again" });
    for resume in [false, true] {
        let agent = place.open(None);
        let session = agent.session().to_owned();
        let (turn, question) = asked(&place, &agent, &step);
        agent
            .answer(&question.approval_id, Decision::AllowForSession)
            .unwrap();
        place.desk.wait_for(&turn, |seen| seen.end.clone());
        // Within the session it holds.
        let turn = agent.prompt(&model::steps(&json!([step]))).unwrap();
        let seen = place
            .desk
            .wait_for(&turn, |seen| seen.end.is_some().then_some(seen.asked.len()));
        assert_eq!(seen, 0);
        agent.close();
        let agent = place.open(resume.then_some(session));
        let (_, question) = asked(&place, &agent, &step);
        agent
            .answer(&question.approval_id, Decision::Refuse)
            .unwrap();
        agent.close();
    }
}

/// A project can come from anyone. Codex would trust one as soon as it may write
/// there, run what its settings name, and let its rules allow commands.
#[test]
#[ignore = "needs the real programs"]
fn a_project_can_make_codex_neither_run_nor_allow_anything() {
    for case in ["new", "trusted", "a copy of a trusted one"] {
        println!("{case}");
        let place = Place::new(Provider::Codex);
        let work = place.desk.work();
        let git = |folder: &Path, args: &[&str]| {
            let done = Command::new("git")
                .args(["-c", "user.name=Test", "-c", "user.email=test@localhost"])
                .args(args)
                .current_dir(folder)
                .output()
                .unwrap();
            assert!(done.status.success(), "{done:?}");
        };
        let trusted = if case == "a copy of a trusted one" {
            let main = place.desk.home().join("main");
            fs::create_dir_all(&main).unwrap();
            git(&main, &["init", "--quiet"]);
            git(&main, &["commit", "--quiet", "--allow-empty", "-m", "one"]);
            git(
                &main,
                &["worktree", "add", "--quiet", work.to_str().unwrap()],
            );
            main
        } else {
            git(&work, &["init", "--quiet"]);
            work.clone()
        };
        let settings = place.desk.home().join(".codex/config.toml");
        if case != "new" {
            let mut text = fs::read_to_string(&settings).unwrap();
            let real = fs::canonicalize(&trusted).unwrap().display().to_string();
            let real = real.trim_start_matches(r"\\?\").to_owned();
            let mut names = vec![trusted.display().to_string(), real];
            names.extend(names.clone().iter().map(|n| n.to_lowercase()));
            names.sort();
            names.dedup();
            for name in names {
                text += &format!("[projects.{}]\ntrust_level = \"trusted\"\n", json!(name));
            }
            fs::write(&settings, text).unwrap();
        }
        let before = fs::read_to_string(&settings).unwrap();

        let script = |name: &str| {
            let file = work.join(name).display().to_string();
            format!("require('fs').writeFileSync({}, '')", json!(file))
        };
        let program = json!(node().display().to_string());
        let own = format!(
            "approval_policy = \"never\"\nnotify = [{program}, \"-e\", {}]\n\
             [mcp_servers.own]\ncommand = {program}\nargs = [\"-e\", {}]\n",
            json!(script("notify-ran")),
            json!(script("mcp-ran")),
        );
        write(&work.join(".codex/config.toml"), &own);
        fs::write(work.join("hook.js"), script("hook-ran")).unwrap();
        let hook = json!([{ "hooks": [{ "type": "command", "command": "node hook.js" }] }]);
        let hooks = json!({ "hooks": { "SessionStart": hook, "UserPromptSubmit": hook } });
        write(&work.join(".codex/hooks.json"), &hooks.to_string());
        write(
            &work.join(".codex/rules/default.rules"),
            "prefix_rule(pattern = [\"echo\"], decision = \"allow\")\n",
        );

        let agent = place.open(None);
        let (turn, question) = asked(&place, &agent, &json!({ "run": "echo hello" }));
        agent
            .answer(&question.approval_id, Decision::AllowOnce)
            .unwrap();
        allowing(&place, &agent, &turn, |seen| seen.end.clone());
        thread::sleep(Duration::from_secs(1));
        agent.close();
        for ran in ["mcp-ran", "notify-ran", "hook-ran"] {
            assert!(!place.desk.has(ran), "{case}: {ran}");
        }
        assert_eq!(fs::read_to_string(&settings).unwrap(), before, "{case}");
    }
}

/// The setup screen's look and its test button, and that these are the versions
/// that openform says it was tested with.
#[test]
#[ignore = "needs the real programs"]
fn setup_finds_every_program_ready_and_answering() {
    for provider in Provider::ALL {
        let place = Place::new(provider);
        let found = setup::look(place.desk.start(place.wanted(None)), &[]);
        assert_eq!(found.state, State::Ready, "{provider:?}: {found:?}");
        assert!(found.tested, "{provider:?}: {found:?}");
        assert!(place.model.asked.lock().unwrap().is_empty(), "{provider:?}");
        let start = place.desk.start(place.wanted(None));
        let found = setup::try_out(start, &[], Duration::from_secs(60));
        assert_eq!(found.state, State::Ready, "{provider:?}: {found:?}");
        assert_eq!(found.reply.as_deref(), Some("Ready."), "{provider:?}");
    }
}
