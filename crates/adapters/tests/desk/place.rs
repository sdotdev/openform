//! The real programs, set up as on the computer of a user who lets them do everything.

use std::ffi::OsString;
use std::path::{Path, PathBuf};
use std::sync::PoisonError;
use std::sync::atomic::{AtomicU32, Ordering};
use std::{fs, io, thread};

use openform_adapters::Limits;
use openform_contracts::kinds::{AccountStatus, Body};
use openform_fake_agent::script::Protocol;
use openform_processes::Environment;
use serde_json::{Value, json};

use super::model::{self, Model};
use super::{Agent, Desk, Real, Wanted, provider};

pub struct Place {
    pub desk: Desk,
    pub model: Model,
    pub protocol: Protocol,
}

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
    pub fn new(protocol: Protocol) -> Self {
        let this = Self {
            desk: Desk::new(),
            model: Model::start(),
            protocol,
        };
        let (home, work) = (this.desk.home(), this.desk.work());
        match protocol {
            Protocol::Codex => write(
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
            Protocol::Acp => {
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
        }
        this
    }

    pub fn open(&self, resume: Option<String>) -> Agent {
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
        if self.protocol == Protocol::Acp {
            environment = environment.with("PATH", path_with_ripgrep(&modules));
        }
        if self.protocol == Protocol::Codex {
            // Codex goes by this folder. With another one it would use the account
            // of whoever runs these tests.
            let settings = home.join(".codex/config.toml");
            let own = fs::read_to_string(&settings).unwrap();
            assert!(own.contains("scripted") && settings.starts_with(std::env::temp_dir()));
        }
        let (path, before, model) = match self.protocol {
            Protocol::Codex => {
                let script = modules.join("@openai/codex/bin/codex.js");
                (node(), vec![script.into()], None)
            }
            Protocol::Acp => (
                modules.join("opencode-ai/bin/opencode.exe"),
                vec![],
                Some(format!("scripted/{}", model::NAME)),
            ),
        };
        let mut wanted = Wanted::new(self.protocol);
        wanted.resume = resume;
        wanted.limits = Limits::default();
        wanted.real = Some(Real {
            path,
            before,
            environment,
            model,
        });
        let agent = self.desk.open(wanted);
        // The same once more, by the program's own word, before any prompt.
        let signed_in =
            self.desk.bodies().iter().any(
                |b| matches!(b, Body::AccountChanged(a) if a.status == AccountStatus::SignedIn),
            );
        assert!(!signed_in, "this is somebody's real account");
        agent
    }

    pub fn name(&self) -> &'static str {
        provider(self.protocol).title()
    }

    /// The names of the tools that the model was offered last.
    pub fn tools(&self) -> Vec<String> {
        let asked = self.model.asked.lock().unwrap();
        let tools = asked.last().unwrap()["tools"].as_array().unwrap().clone();
        let name = |t: &Value| t["function"]["name"].as_str().map(str::to_owned);
        tools.iter().filter_map(name).collect()
    }

    /// Whether a later request to the model holds this text.
    pub fn model_was_told(&self, text: &str) -> bool {
        let asked = self.model.asked.lock().unwrap();
        asked.last().unwrap().to_string().contains(text)
    }
}
