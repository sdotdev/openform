//! The agent programs that openform knows, and how each is started so that it
//! asks first.

use std::collections::BTreeSet;
use std::ffi::OsString;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::{fs, io};

use openform_contracts::kinds::ProblemKind;
use openform_gate::{Sandbox, Secret};
use openform_processes::{Environment, Program};
use serde_json::json;

use crate::other::Named;
use crate::{Adapter, Files, Open, acp, claude, codex, gemini, grok};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Provider {
    Codex,
    Claude,
    OpenCode,
    Gemini,
    Grok,
    /// Any other program that speaks ACP. See [`crate::other`].
    Other(Named),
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

/// How a program gets at its AI, which decides who pays. There is no default:
/// whoever starts a program has to say it. A choice that cannot be kept is refused.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Access {
    /// The user signed in with an account, in the program's own window.
    Account,
    /// The key itself is in the program's environment, or in the user's own Codex.
    Key,
    /// Whatever the user set up in the program. For OpenCode, where each model has its
    /// own way, and for programs that openform does not know.
    AsSetUp,
}

/// Why a choice of [`Access`] cannot be kept.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) struct Refusal {
    pub kind: ProblemKind,
    pub message: &'static str,
    pub next: &'static str,
}

impl Provider {
    /// Those that openform knows.
    pub const ALL: [Self; 5] = [
        Self::Codex,
        Self::Claude,
        Self::OpenCode,
        Self::Gemini,
        Self::Grok,
    ];

    /// The short name, as in events and commands.
    pub fn name(self) -> &'static str {
        match self {
            Self::Codex => codex::NAME,
            Self::Claude => claude::HABITS.provider,
            Self::OpenCode => OPENCODE.provider,
            Self::Gemini => gemini::HABITS.provider,
            Self::Grok => grok::HABITS.provider,
            Self::Other(agent) => agent.name,
        }
    }

    pub fn named(name: &str) -> Option<Self> {
        Self::ALL.into_iter().find(|p| p.name() == name)
    }

    /// For messages to the user.
    pub fn title(self) -> &'static str {
        match self {
            Self::Codex => "Codex",
            Self::Claude => "Claude Code",
            Self::OpenCode => "OpenCode",
            // People know the one, and what runs is the other.
            Self::Gemini => "Gemini (Antigravity)",
            Self::Grok => "Grok Build",
            Self::Other(agent) => agent.title,
        }
    }

    pub fn asks(self) -> Asks {
        match self {
            Self::Codex => Asks::Confirmed,
            _ => Asks::Unproven,
        }
    }

    /// Whether it uses a settings folder of openform's own. The user signs in once
    /// more there, and signing out removes nothing of theirs.
    pub fn has_own_folder(self) -> bool {
        matches!(self, Self::Gemini | Self::Grok)
    }

    /// What keeps its commands in check on this computer, as far as openform can
    /// tell. The less good answer where it cannot.
    pub fn sandbox(self) -> Sandbox {
        match self {
            Self::Codex if codex_sandbox_works() => Sandbox::Maker,
            _ => Sandbox::None,
        }
    }

    /// Under what name a key that openform keeps is given to the program.
    pub fn key_name(self) -> Option<&'static str> {
        self.keys().first().copied()
    }

    /// The keys that the program is given. Nothing that it says may bring them into
    /// the history.
    pub(crate) fn secrets(self, environment: &Environment) -> Vec<Secret> {
        let keys = self.keys().iter().filter_map(|name| environment.get(name));
        keys.map(|key| Secret::new(key.to_string_lossy().into_owned()))
            .collect()
    }

    /// For a program that only says its version.
    pub(crate) fn without_keys(self, environment: Environment) -> Environment {
        environment.without(self.keys())
    }

    /// What decides who pays, when it is in the environment. The first one is what a
    /// key goes under.
    fn keys(self) -> &'static [&'static str] {
        match self {
            Self::Codex => &["OPENAI_API_KEY", "CODEX_API_KEY"],
            Self::Claude => &["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN"],
            Self::OpenCode | Self::Other(_) => &[],
            Self::Gemini => &["GEMINI_API_KEY", "GOOGLE_API_KEY"],
            Self::Grok => &[
                "XAI_API_KEY",
                "GROK_CODE_XAI_API_KEY",
                "GROK_DEPLOYMENT_KEY",
            ],
        }
    }

    /// Says why it cannot be used in this way, as far as that shows before a start.
    /// The adapters look once more at what the program itself says.
    pub(crate) fn refuses(
        self,
        access: Access,
        environment: &Environment,
        own: &Path,
    ) -> Option<Refusal> {
        let added = environment.added();
        let has = |name: &&str| added.iter().any(|a| a.eq_ignore_ascii_case(name));
        let (kind, message, next) = match (self, access) {
            (Self::OpenCode | Self::Other(_), Access::AsSetUp) => return None,
            (Self::Other(_), _) => (
                ProblemKind::Other,
                "openform does not know how this agent is paid for, so it cannot choose between a plan and a key there.",
                "Choose it as you set it up.",
            ),
            (Self::OpenCode, _) => (
                ProblemKind::Other,
                "OpenCode uses, for each model, whatever you set up in it, so openform cannot choose between a plan and a key there.",
                "Choose OpenCode as you set it up.",
            ),
            (_, Access::AsSetUp) => (
                ProblemKind::Other,
                "openform has to know whether to use your plan or a key.",
                "Choose one of the two.",
            ),
            // The user's own Codex has the key, or says that it has none.
            (Self::Codex, Access::Key) => return None,
            (_, Access::Key) if !self.keys().first().is_some_and(has) => (
                ProblemKind::SignInNeeded,
                "You chose to use a key, and openform has none.",
                "Add your key, or choose your plan.",
            ),
            (_, Access::Account) if self.keys().iter().any(has) => (
                ProblemKind::Other,
                "You chose your plan, and a key was given as well, which could be used in its place.",
                "Choose the key, or take it away.",
            ),
            (Self::Grok, Access::Account) if !grok::is_signed_in(&self.home(own, access)) => (
                ProblemKind::SignInNeeded,
                "Nobody is signed in to Grok Build in openform.",
                "Sign in, or choose a key.",
            ),
            _ => return None,
        };
        Some(Refusal {
            kind,
            message,
            next,
        })
    }

    /// The settings folder that the program is started with, in openform's folder
    /// for it. A key and an account never share one: what is written there for one
    /// start would else decide who pays for another that comes at the same moment.
    pub(crate) fn home(self, own: &Path, access: Access) -> PathBuf {
        own.join(match access {
            Access::Account => "account",
            Access::Key => "key",
            Access::AsSetUp => "as-set-up",
        })
    }

    /// The program with what it needs to run openform's tools without a question.
    /// Codex and Claude Code are told with each session.
    pub(crate) fn with_tools(self, mut program: Program) -> Program {
        if self == Self::OpenCode {
            let settings = opencode_content(true);
            program.environment = program
                .environment
                .with("OPENCODE_CONFIG_CONTENT", settings);
        }
        program
    }

    /// How to start it. `path` is the program itself, and `before` whatever has to
    /// come first on its command line. `own` is openform's folder for it, and
    /// `access` the same as in [`Open`].
    pub fn program(
        self,
        path: PathBuf,
        before: Vec<OsString>,
        folder: PathBuf,
        (own, access): (&Path, Access),
        environment: Environment,
    ) -> Program {
        let own = &self.home(own, access);
        let mut args = before;
        let environment = match self {
            // Its limits are sent with each session, and it confirms them.
            Self::Codex => {
                args.push("app-server".into());
                let alone = CODEX_ALONE.iter().map(|&setting| setting.into());
                for setting in alone.chain([codex_trust(&folder)]) {
                    args.extend(["--config".into(), setting.into()]);
                }
                environment
            }
            // Its rules are sent with each session as well.
            Self::Claude => claude::environment(environment, own),
            Self::OpenCode => {
                args.push("acp".into());
                environment
                    .with("OPENCODE_CONFIG_CONTENT", opencode_content(false))
                    // Settings in the project's folder can come from anyone who
                    // shared the project. See `runs_at_start` for its plugins.
                    .with("OPENCODE_DISABLE_PROJECT_CONFIG", "1")
                    // OpenCode 1.19.6 downloads about 140 MB for writing plugins,
                    // and can hang for good while it unpacks them. This address is
                    // not one, so only packages under this name cannot be found.
                    .with("npm_config_@opencode-ai:registry", "off://openform/")
            }
            Self::Gemini => {
                args.extend(gemini::args(own));
                environment
            }
            Self::Grok => {
                args.extend(grok::args(own));
                grok::environment(environment, own)
            }
            // See `Agreed::program`.
            Self::Other(_) => environment,
        };
        Program {
            path,
            args,
            folder,
            environment,
        }
    }

    /// Writes openform's rules where the program reads them. This comes before every
    /// start, so that nothing that ran in between can loosen them.
    pub(crate) fn prepare(self, own: &Path, access: Access) -> io::Result<()> {
        let own = &self.home(own, access);
        match self {
            Self::Codex | Self::OpenCode | Self::Other(_) => Ok(()),
            Self::Claude => claude::prepare(own),
            Self::Gemini => gemini::prepare(own, access),
            Self::Grok => grok::prepare(own, access),
        }
    }

    /// Whatever in the folder the program would run as soon as it starts, before it
    /// can ask for anything. A project can come from anyone.
    ///
    /// Codex runs nothing in a folder that is not trusted, and openform tells it
    /// that none is. Claude Code is told to pass over the project's settings. Grok
    /// Build does so only once the user trusts the folder, and it looks for that in
    /// openform's folder. OpenCode 1.19.6 and Antigravity 1.6.2 always run it, and no
    /// setting stops them. Fails when the folder cannot be followed to where it is.
    pub fn runs_at_start(self, folder: &Path) -> io::Result<Option<PathBuf>> {
        let runs = match self {
            Self::Codex | Self::Claude | Self::Grok => return Ok(None),
            // Nobody can tell. The user is told that openform does not know it.
            Self::Other(_) => return Ok(None),
            Self::OpenCode => plugin_in,
            Self::Gemini => gemini::runs,
        };
        // A link leads to a folder with others above it, and the program can go by
        // either way.
        let ways = [std::path::absolute(folder)?, fs::canonicalize(folder)?];
        // The user's own folder is where their own plugins are.
        let home = std::env::home_dir();
        let real = home.as_ref().and_then(|home| fs::canonicalize(home).ok());
        let homes: Vec<_> = [home, real].into_iter().flatten().collect();
        Ok(ways.iter().find_map(|way| {
            way.ancestors()
                .take_while(|above| !homes.iter().any(|home| home == above))
                .find_map(runs)
        }))
    }

    /// `files` is how it learns what a change replaces and where a link leads.
    pub fn adapter(self, open: Open, files: Arc<dyn Files>) -> Box<dyn Adapter> {
        match self {
            Self::Codex => Box::new(codex::Codex::new(open, files)),
            Self::Claude => Box::new(acp::Acp::new(claude::HABITS, open, files)),
            Self::OpenCode => Box::new(acp::Acp::new(OPENCODE, open, files)),
            Self::Gemini => Box::new(acp::Acp::new(gemini::HABITS, open, files)),
            Self::Grok => Box::new(acp::Acp::new(grok::HABITS, open, files)),
            Self::Other(agent) => {
                let habits = acp::Habits {
                    provider: agent.name,
                    ..acp::PLAIN
                };
                Box::new(acp::Acp::new(habits, open, files))
            }
        }
    }
}

const OPENCODE: acp::Habits = acp::Habits {
    provider: "opencode",
    tool_name: acp::TITLE,
    // Its list of steps, and its answer to a model that names no real tool.
    harmless: &["todowrite", "invalid"],
    own_tools: Some(acp::OwnTools::Before("openform_app_")),
    // It calls the kind of its web search "other".
    web: &["websearch"],
    must_ask: &[],
    always_is_for_session: true,
    signs_in: None,
    tells_account: false,
    error_in_reply: None,
    own_notices: None,
    title_ends_at: None,
    session: None,
    own_mode: false,
    wakes: false,
    sends_named_files: false,
    too_new: Some(2),
};

/// What Codex would do by itself. A goal goes on using the AI after its turn, after
/// Stop and after a restart. For its plugins it
/// fetches 122 MB from the internet at its first start.
const CODEX_ALONE: &[&str] = &["features.goals=false", "features.plugins=false"];

/// On macOS, Codex uses the system's own sandbox, which is always there. On Linux
/// it needs user namespaces, which Ubuntu 24.04 and most containers keep from it. On
/// Windows it depends on how the user set Codex up, which openform cannot see.
fn codex_sandbox_works() -> bool {
    let read = |name: &str| fs::read_to_string(Path::new("/proc").join(name)).ok();
    cfg!(target_os = "macos") || (cfg!(target_os = "linux") && has_namespaces(read))
}

/// By what Linux says of itself, as nothing is started to try it out. Where it
/// says nothing about a limit, that limit is not there, but for the first and the
/// last, which every Linux has.
fn has_namespaces(read: impl Fn(&str) -> Option<String>) -> bool {
    let number = |name: &str| read(name).map(|text| text.trim().parse::<u64>().ok());
    let limit = number("sys/user/max_user_namespaces").flatten();
    let is_or_absent = |name, good| number(name).is_none_or(|n| n == Some(good));
    limit.is_some_and(|n| n > 0)
        && is_or_absent("sys/kernel/unprivileged_userns_clone", 1)
        && is_or_absent("sys/kernel/apparmor_restrict_unprivileged_userns", 0)
        // A filter on system calls, such as Docker's, can forbid them too.
        && read("self/status").is_some_and(|status| {
            let filter = status.lines().find_map(|l| l.strip_prefix("Seccomp:"));
            filter.is_some_and(|f| f.trim() == "0")
        })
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

/// openform's settings, with the models that are on this computer now.
fn opencode_content(tools: bool) -> String {
    let mut settings = opencode_settings(tools);
    settings["provider"] = crate::local::providers(&crate::local::find());
    settings.to_string()
}

/// OpenCode runs everything without asking unless it is told otherwise, and joins
/// its settings from many places. These come after the user's own files, tool by
/// tool, because a rule for one tool counts for more than the one for all of them.
fn opencode_settings(tools: bool) -> serde_json::Value {
    let mut permission = json!({
        "*": "ask",
        "bash": "ask",
        "edit": "ask",
        "webfetch": "ask",
        "websearch": "ask",
        "skill": "ask",
        "doom_loop": "ask",
        // For everything outside the session's folder, reading as well.
        "external_directory": "ask",
        "read": { "*": "allow", "*.env": "ask", "*.env.*": "ask", "*.env.example": "allow",
            // openform's copies of results' files. Their names do not say what is in them.
            "*artifacts/files/*": "ask", "*artifacts\\files\\*": "ask" },
        "list": "allow",
        "glob": "allow",
        "grep": "allow",
        "todowrite": "allow",
        // Helpers of its own have their own rules, and openform would not see what
        // they do.
        "task": "deny",
    });
    // openform's own tools only read the project (decision 0035). Only when
    // openform gives the server, so that no other tool of such a name runs unasked.
    if tools {
        for tool in crate::TOOLS {
            permission[format!("{}_{tool}", crate::TOOLS_SERVER)] = json!("allow");
        }
    }
    json!({
        "autoupdate": false,
        "share": "disabled",
        "permission": permission,
        // An agent's own rules count for more than the ones above.
        "default_agent": "build",
        "agent": {
            "build": { "permission": permission, "disable": false },
            // It names each session with a small model of its own choice. For a user who
            // has a key of OpenCode's that is one that costs money, also when the model
            // in use is free. openform does not use the name.
            "title": { "disable": true },
        },
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_copy_of_a_results_file_is_not_read_unasked() {
        let settings = opencode_settings(true);
        for rules in [
            &settings["permission"],
            &settings["agent"]["build"]["permission"],
        ] {
            assert_eq!(rules["read"]["*artifacts/files/*"], "ask");
            assert_eq!(rules["read"]["*artifacts\\files\\*"], "ask");
        }
    }

    #[test]
    fn a_sandbox_is_only_claimed_where_nothing_speaks_against_it() {
        let with = |changes: &[(&str, Option<&str>)]| {
            has_namespaces(|name| {
                if let Some((_, text)) = changes.iter().find(|(n, _)| *n == name) {
                    return text.map(str::to_owned);
                }
                match name {
                    "sys/user/max_user_namespaces" => Some("64266\n".into()),
                    "self/status" => Some("Name:\tx\nSeccomp:\t0\nSeccomp_filters:\t0\n".into()),
                    _ => None,
                }
            })
        };
        let max = "sys/user/max_user_namespaces";
        let clone = "sys/kernel/unprivileged_userns_clone";
        let apparmor = "sys/kernel/apparmor_restrict_unprivileged_userns";
        assert!(with(&[]));
        assert!(with(&[(clone, Some("1\n")), (apparmor, Some("0\n"))]));
        for change in [
            (max, Some("0\n")),
            (max, None),
            (clone, Some("0\n")),
            (apparmor, Some("1\n")),
            (apparmor, Some("?")),
            ("self/status", Some("Seccomp:\t2\n")),
            ("self/status", None),
        ] {
            assert!(!with(&[change]), "{change:?}");
        }
    }

    #[test]
    fn every_folder_name_is_good_toml() {
        let trust = codex_trust(Path::new("/w/a\u{7f}\"b"));
        assert!(trust.contains(r#""/w/a\u007f\"b"={trust_level"#), "{trust}");
        assert!(trust.contains(r#""/w"={trust_level"#), "{trust}");
    }
}
