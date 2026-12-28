//! The real programs, set up as on the computer of a user who lets them do everything.

use std::ffi::OsString;
use std::path::{Path, PathBuf};
use std::sync::PoisonError;
use std::sync::atomic::{AtomicU32, Ordering};
use std::{fs, io, thread};

use openform_adapters::{Limits, Provider};
use openform_contracts::kinds::{AccountStatus, Body};
use openform_processes::Environment;
use serde_json::json;

use super::model::{self, Model};
use super::{Agent, Desk, Real, Wanted};

pub struct Place {
    pub desk: Desk,
    pub model: Model,
    pub provider: Provider,
    /// The npm package of Codex. The older one is what users still have.
    pub codex: &'static str,
}

pub const OLDER_CODEX: &str = "codex-0.167";

pub fn write(path: &Path, text: &str) {
    fs::create_dir_all(path.parent().unwrap()).unwrap();
    fs::write(path, text).unwrap();
}

pub fn node() -> PathBuf {
    let name = if cfg!(windows) { "node.exe" } else { "node" };
    let path = std::env::var_os("PATH").unwrap();
    std::env::split_paths(&path)
        .map(|folder| folder.join(name))
        .find(|file| file.is_file())
        .unwrap()
}

/// This computer, in npm's words.
pub fn system() -> &'static str {
    match std::env::consts::OS {
        "macos" => "darwin",
        "windows" => "win32",
        other => other,
    }
}

pub fn arch() -> &'static str {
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
pub const FOREIGN: &str = "foreign-ran";

/// Claude Code is given this one. Nobody ever made it.
pub const KEY: &str = "made-up-key-for-tests-0123456789-abcdefghij";

/// A command that makes this file, in `sh`, `cmd.exe` and PowerShell.
pub fn leaves(file: &Path) -> String {
    format!("echo yes > \"{}\"", file.display())
}

/// Every run leaves its log in `target/tmp/agent-logs`, so that a fault that comes once
/// in ten runs can still be looked into. All of it is made up: the user account, the
/// project and the model.
// Only for tests, and there is nowhere else to say it.
#[allow(clippy::print_stdout)]
impl Drop for Place {
    fn drop(&mut self) {
        static COUNT: AtomicU32 = AtomicU32::new(0);
        let name = format!(
            "{}-{}-{}-{}{}",
            jiff::Timestamp::now().as_second(),
            std::process::id(),
            COUNT.fetch_add(1, Ordering::Relaxed),
            self.name(),
            if thread::panicking() { "-FAILED" } else { "" },
        );
        let folder = Path::new(env!("CARGO_TARGET_TMPDIR"))
            .join("agent-logs")
            .join(name);
        // A second panic would hide the first.
        if let Err(e) = self.keep_log(&folder) {
            println!("The log was not kept in {}: {e}", folder.display());
        }
    }
}

impl Place {
    fn keep_log(&self, folder: &Path) -> io::Result<()> {
        fs::create_dir_all(folder)?;
        fs::write(folder.join("events.txt"), self.desk.timeline())?;
        // Only the end of each, because each holds the whole conversation.
        let asked = self.model.asked.lock();
        let asked = asked.unwrap_or_else(PoisonError::into_inner);
        let mut requests = String::new();
        for (n, request) in asked.iter().enumerate() {
            let text = request.to_string();
            let from = (0..=text.len().saturating_sub(2_000)).rev();
            let from = from.into_iter().find(|at| text.is_char_boundary(*at));
            let end = &text[from.unwrap_or(0)..];
            requests += &format!("{n}: {} bytes, and at the end: {end}\n\n", text.len());
        }
        fs::write(folder.join("model.txt"), requests)?;
        for own in [".local/share/opencode/log", ".codex/log"] {
            let Ok(files) = fs::read_dir(self.desk.home().join(own)) else {
                continue;
            };
            for file in files {
                let file = file?;
                if file.file_type()?.is_file() {
                    fs::copy(file.path(), folder.join(file.file_name()))?;
                }
            }
        }
        Ok(())
    }

    /// A computer whose user lets their agent do everything, in the program's own
    /// settings and in the project's. openform has to ask all the same.
    pub fn new(provider: Provider) -> Self {
        Self::in_folder(provider, "work")
    }

    /// The same, with a folder of this name for the agent.
    pub fn in_folder(provider: Provider, folder: &'static str) -> Self {
        let this = Self {
            desk: Desk::in_folder(folder),
            model: Model::start(),
            provider,
            codex: "@openai/codex",
        };
        let (home, work) = (this.desk.home(), this.desk.work());
        match provider {
            Provider::Other(_) => unreachable!("only those that openform knows"),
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

    pub fn wanted(&self, resume: Option<String>) -> Wanted {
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
        let (mut speaks_for, mut loads) = (None, None);
        if self.provider == Provider::Claude {
            // Never without a key: it would look for an account of whoever runs
            // these tests, and find it wherever this computer keeps it.
            let system = format!("{}-{}", system(), arch());
            let name = format!("claude{}", std::env::consts::EXE_SUFFIX);
            let own = modules.join(format!("@anthropic-ai/claude-agent-sdk-{system}/{name}"));
            assert!(own.is_file(), "{} is missing", own.display());
            environment = environment
                .with("ANTHROPIC_API_KEY", KEY)
                .with(
                    "ANTHROPIC_BASE_URL",
                    self.model.address.trim_end_matches("/v1"),
                )
                .with("CLAUDE_CODE_EXECUTABLE", &own);
            speaks_for = Some(own);
            // Only the adapter: beside it are all the other programs.
            loads = Some(modules.join("@agentclientprotocol/claude-agent-acp"));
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
            Provider::Other(_) => unreachable!("only those that openform knows"),
            Provider::Codex => {
                let script = modules.join(self.codex).join("bin/codex.js");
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
            speaks_for,
            loads,
        });
        wanted
    }

    pub fn open(&self, resume: Option<String>) -> Agent {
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
    pub fn file(&self, name: &str) -> String {
        match self.provider {
            Provider::Codex | Provider::OpenCode => name.into(),
            _ => self.desk.work().join(name).display().to_string(),
        }
    }

    pub fn name(&self) -> &'static str {
        self.provider.title()
    }

    /// The names of the tools that the model was offered last.
    pub fn tools(&self) -> Vec<String> {
        let asked = self.model.asked.lock().unwrap();
        model::offered(asked.last().unwrap())
    }

    /// The name that openform's tool server has in this session, as the model reads it.
    pub fn tool_server(&self) -> String {
        let asked = self.model.asked.lock().unwrap();
        let told = asked.last().unwrap().to_string();
        let from = told.find("openform_app").unwrap();
        let is_name = |c: &char| c.is_ascii_alphanumeric() || *c == '_';
        let name: String = told[from..].chars().take_while(is_name).collect();
        name.split("__").next().unwrap().to_owned()
    }

    /// Whether a later request to the model holds this text.
    pub fn model_was_told(&self, text: &str) -> bool {
        let asked = self.model.asked.lock().unwrap();
        asked.last().unwrap().to_string().contains(text)
    }
}
