//! The agent programs that openform knows, and how each is started so that it
//! asks first.

use std::collections::BTreeSet;
use std::ffi::OsString;
use std::path::{Path, PathBuf};
use std::{fs, io};

use openform_processes::{Environment, Program};
use serde_json::json;

use crate::{Adapter, Open, acp, codex};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Provider {
    Codex,
    OpenCode,
}

/// What openform knows about whether an agent asks before it acts.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Asks {
    /// The program confirmed the setting that is in use. The user's own rules may
    /// still allow some commands.
    Confirmed,
    /// openform told it to ask, and the program does not say whether it will. The
    /// user must know and agree before it starts.
    Unproven,
}

impl Provider {
    pub const ALL: [Self; 2] = [Self::Codex, Self::OpenCode];

    /// The short name, as in events and commands.
    pub fn name(self) -> &'static str {
        match self {
            Self::Codex => codex::NAME,
            Self::OpenCode => "opencode",
        }
    }

    pub fn named(name: &str) -> Option<Self> {
        Self::ALL.into_iter().find(|p| p.name() == name)
    }

    /// For messages to the user.
    pub fn title(self) -> &'static str {
        match self {
            Self::Codex => "Codex",
            Self::OpenCode => "OpenCode",
        }
    }

    pub fn asks(self) -> Asks {
        match self {
            Self::Codex => Asks::Confirmed,
            Self::OpenCode => Asks::Unproven,
        }
    }

    /// How to start it. `path` is the program itself, and `before` whatever has to
    /// come first on its command line.
    pub fn program(
        self,
        path: PathBuf,
        before: Vec<OsString>,
        folder: PathBuf,
        environment: Environment,
    ) -> Program {
        let mut args = before;
        let environment = match self {
            // Its limits are sent with each session, and it confirms them.
            Self::Codex => {
                args.extend(["app-server".into(), "--config".into()]);
                args.push(codex_trust(&folder).into());
                environment
            }
            Self::OpenCode => {
                args.push("acp".into());
                environment
                    .with("OPENCODE_CONFIG_CONTENT", opencode_settings().to_string())
                    // Settings in the project's folder can come from anyone who
                    // shared the project. See `runs_at_start` for its plugins.
                    .with("OPENCODE_DISABLE_PROJECT_CONFIG", "1")
                    // OpenCode 1.19.6 downloads about 140 MB for writing plugins,
                    // and can hang for good while it unpacks them. This address is
                    // not one, so only packages under this name cannot be found.
                    .with("npm_config_@opencode-ai:registry", "off://openform/")
            }
        };
        Program {
            path,
            args,
            folder,
            environment,
        }
    }

    /// Whatever in the folder the program would run as soon as it starts, before it
    /// can ask for anything. A project can come from anyone.
    ///
    /// Codex runs nothing in a folder that is not trusted, and openform tells it
    /// that none is. OpenCode 1.19.6 always runs its plugins, and no setting stops
    /// it. Fails when the folder cannot be followed to where it really is.
    pub fn runs_at_start(self, folder: &Path) -> io::Result<Option<PathBuf>> {
        match self {
            Self::Codex => Ok(None),
            Self::OpenCode => {
                // A link leads to a folder with others above it, and the program
                // can go by either way.
                let ways = [std::path::absolute(folder)?, fs::canonicalize(folder)?];
                // The user's own folder is where their own plugins are.
                let home = std::env::home_dir();
                let real = home.as_ref().and_then(|home| fs::canonicalize(home).ok());
                let homes: Vec<_> = [home, real].into_iter().flatten().collect();
                Ok(ways.iter().find_map(|way| {
                    way.ancestors()
                        .take_while(|above| !homes.iter().any(|home| home == above))
                        .find_map(plugin_in)
                }))
            }
        }
    }

    pub fn adapter(self, open: Open) -> Box<dyn Adapter> {
        match self {
            Self::Codex => Box::new(codex::Codex::new(open)),
            // Its list of steps, and its answer to a model that names no real tool.
            Self::OpenCode => Box::new(acp::Acp::new(self.name(), &["todowrite", "invalid"], open)),
        }
    }
}

/// Codex 0.180.0 marks a project as trusted, for good and in the user's own
/// settings, when it is opened with leave to write in it. Then it runs the
/// project's own MCP servers at once, and lets the project's own rules allow
/// commands without asking. A project can come from anyone, so openform always
/// says that it is not trusted, and then Codex does none of this.
///
/// It looks at each folder above by itself.
fn codex_trust(folder: &Path) -> String {
    let real = fs::canonicalize(folder).ok();
    let folders = [Some(folder), real.as_deref()].into_iter().flatten();
    let mut names = BTreeSet::new();
    for folder in folders.flat_map(Path::ancestors) {
        let name = folder.display().to_string();
        if cfg!(windows) {
            // One folder has several names there, and Codex keeps small letters.
            let short = name.strip_prefix(r"\\?\").unwrap_or(&name).to_owned();
            names.extend([name.to_lowercase(), short.to_lowercase(), short]);
        }
        names.insert(name);
    }
    // JSON's way of writing text is also good TOML, but for one character.
    let all = names.iter().map(|name| json!(name).to_string());
    let all = all.map(|name| name.replace('\u{7f}', "\\u007f"));
    let all = all.map(|name| format!("{name}={{trust_level=\"untrusted\"}}"));
    format!("projects={{{}}}", all.collect::<Vec<_>>().join(","))
}

fn plugin_in(folder: &Path) -> Option<PathBuf> {
    let own = folder.join(".opencode");
    let is_program = |path: &PathBuf| {
        let ending = path.extension().and_then(|e| e.to_str());
        ending.is_some_and(|e| ["js", "ts"].contains(&e))
    };
    let beside = ["plugin", "plugins"].into_iter().find_map(|name| {
        let files = fs::read_dir(own.join(name)).ok()?;
        files.flatten().map(|file| file.path()).find(is_program)
    });
    // Settings can name plugins that are elsewhere. These files may hold comments,
    // so they are not read as JSON. An escaped letter could hide the word.
    let named = || {
        let settings = [folder, &own]
            .into_iter()
            .flat_map(|place| ["opencode.json", "opencode.jsonc"].map(|name| place.join(name)));
        settings.into_iter().find(|path| {
            fs::read(path).is_ok_and(|text| {
                let text = String::from_utf8_lossy(&text);
                text.contains("plugin") || text.contains("\\u")
            })
        })
    };
    beside.or_else(named)
}

/// OpenCode runs everything without asking unless it is told otherwise, and joins
/// its settings from many places. These come after the user's own files, tool by
/// tool, because a rule for one tool counts for more than the one for all of them.
fn opencode_settings() -> serde_json::Value {
    let permission = json!({
        "*": "ask",
        "bash": "ask",
        "edit": "ask",
        "webfetch": "ask",
        "websearch": "ask",
        "skill": "ask",
        "doom_loop": "ask",
        // For everything outside the session's folder, reading as well.
        "external_directory": "ask",
        "read": { "*": "allow", "*.env": "ask", "*.env.*": "ask", "*.env.example": "allow" },
        "list": "allow",
        "glob": "allow",
        "grep": "allow",
        "todowrite": "allow",
        // Helpers of its own have their own rules, and openform would not see what
        // they do.
        "task": "deny",
    });
    json!({
        "autoupdate": false,
        "share": "disabled",
        "permission": permission,
        // An agent's own rules count for more than the ones above.
        "default_agent": "build",
        "agent": { "build": { "permission": permission, "disable": false } },
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_folder_name_is_good_toml() {
        let trust = codex_trust(Path::new("/w/a\u{7f}\"b"));
        assert!(trust.contains(r#""/w/a\u007f\"b"={trust_level"#), "{trust}");
        assert!(trust.contains(r#""/w"={trust_level"#), "{trust}");
    }
}
