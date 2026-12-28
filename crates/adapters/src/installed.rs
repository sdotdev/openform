//! Finds the agent programs that the user has already, and the downloads of
//! openform's engine manager that some of them need. Nothing is downloaded or
//! started here.

use std::ffi::{OsStr, OsString};
use std::path::{Path, PathBuf};

use openform_contracts::command::{CommandError, ErrorCode};
use openform_processes::Environment;

use crate::paths::known;
use crate::provider::Provider;
use crate::setup::installed_claude;
use crate::turn::error;

/// A program that is there, and what it is started with.
#[derive(Debug, Clone, PartialEq)]
pub struct Installed {
    pub path: PathBuf,
    /// What has to come first on its command line.
    pub before: Vec<OsString>,
    /// The user's own program, where `path` only speaks for it. What is behind any
    /// links, so that it is the same one until the end.
    pub speaks_for: Option<PathBuf>,
    /// The folder with what `path` loads, where it is only able to run other files.
    pub loads: Option<PathBuf>,
    /// Those of openform's own engines that it works with, which have to stay meanwhile.
    pub engines: Vec<&'static str>,
    pub environment: Environment,
}

impl Installed {
    /// Whether the program itself is openform's download, and not the user's own.
    pub fn is_openforms(&self) -> bool {
        self.engines.iter().any(|id| [CODEX, OPENCODE].contains(id))
    }
}

/// Why a program cannot be started.
#[derive(Debug, Clone, PartialEq)]
pub struct Missing {
    pub why: CommandError,
    /// With these engines it can be. Empty when openform has no download that helps.
    pub engines: Vec<&'static str>,
}

impl From<Missing> for CommandError {
    fn from(missing: Missing) -> Self {
        missing.why
    }
}

/// These engines in the engine manager's list.
pub const CODEX: &str = "codex";
pub const OPENCODE: &str = "opencode";
pub const RIPGREP: &str = "ripgrep";
pub const NODE: &str = "node";
pub const CLAUDE_ADAPTER: &str = "claude-adapter";

/// Those of openform's engines that agent programs need, when they are installed.
#[derive(Debug, Clone, Default)]
pub struct Engines {
    /// The Node program.
    pub node: Option<PathBuf>,
    /// The folder with [`ADAPTER_SCRIPT`], which Node runs to speak with Claude Code,
    /// and with all that this loads.
    pub claude_adapter: Option<PathBuf>,
    /// The folder that holds ripgrep, and nothing else.
    pub ripgrep: Option<PathBuf>,
    /// The program Codex, for a computer without one.
    pub codex: Option<PathBuf>,
    /// The same for OpenCode.
    pub opencode: Option<PathBuf>,
}

impl Provider {
    /// Looks on the `PATH`, and where the program's own installers put it: an app
    /// that was not started from a terminal gets a short `PATH`.
    pub fn installed(
        self,
        path: &OsStr,
        home: &Path,
        engines: &Engines,
    ) -> Result<Installed, Missing> {
        self.installed_in(path, home, engines, USUAL)
    }

    /// The same, where `usual` are the folders that are searched for every user, which
    /// [`USUAL`] names.
    pub fn installed_in(
        self,
        path: &OsStr,
        home: &Path,
        engines: &Engines,
        usual: &[&str],
    ) -> Result<Installed, Missing> {
        let name = self.title();
        let missing = |message: String, next: &str, engines| Missing {
            why: error(ErrorCode::NotFound, &message, next),
            engines,
        };
        let (names, places): (&[&str], &[&str]) = match self {
            // On Windows npm puts a script on the PATH, which cannot be started like
            // a program. The program is beside it.
            Self::Codex if cfg!(windows) => (
                CODEX_ON_WINDOWS,
                &[
                    "AppData/Local/Programs/OpenAI/Codex/bin",
                    "AppData/Roaming/npm",
                ],
            ),
            Self::Codex => (&["codex"], &[]),
            Self::OpenCode if cfg!(windows) => (
                &["opencode.exe", "node_modules/opencode-ai/bin/opencode.exe"],
                &[".opencode/bin", "AppData/Roaming/npm"],
            ),
            Self::OpenCode => (&["opencode"], &[".opencode/bin"]),
            Self::Claude => return claude(path, home, engines),
            Self::Gemini | Self::Grok => {
                return Err(Missing {
                    why: error(
                        ErrorCode::NotSupported,
                        &format!("This version of openform cannot start {name} yet."),
                        "Use Claude Code, Codex or OpenCode for now.",
                    ),
                    engines: vec![],
                });
            }
        };
        let (id, brought) = match self {
            Self::Codex => (CODEX, &engines.codex),
            _ => (OPENCODE, &engines.opencode),
        };
        let needs_ripgrep = self == Self::OpenCode
            && engines.ripgrep.is_none()
            && ripgrep(path, home, usual).is_none();
        let mut used = vec![];
        let program = match (find_in(path, home, names, places, usual), brought) {
            (Some(own), _) => own,
            // openform's own is for a computer that has none.
            (None, Some(brought)) => {
                used.push(id);
                brought.clone()
            }
            (None, None) => {
                let mut wanted = vec![id];
                wanted.extend(needs_ripgrep.then_some(RIPGREP));
                return Err(missing(
                    format!("openform did not find {name} on this computer."),
                    &format!(
                        "Press Get {name} under AI connections in Settings, or install it from its maker. Your project works without it."
                    ),
                    wanted,
                ));
            }
        };
        let mut environment = Environment::clean();
        if self == Self::OpenCode {
            let own = || engines.ripgrep.clone();
            let folder = ripgrep(path, home, usual).or_else(own).ok_or_else(|| {
                missing(
                    "OpenCode needs the program ripgrep to search in files, and this computer does not have it. OpenCode would download it without checking it, so openform did not start OpenCode.".into(),
                    "Download ripgrep in openform, or install it yourself, then try again.",
                    vec![RIPGREP],
                )
            })?;
            used.extend((engines.ripgrep.as_ref() == Some(&folder)).then_some(RIPGREP));
            if !std::env::split_paths(path).any(|on| on == folder) {
                let all = std::iter::once(folder).chain(std::env::split_paths(path));
                let all = std::env::join_paths(all).map_err(|why| {
                    missing(
                        format!("openform could not tell OpenCode where ripgrep is: {why}."),
                        "Install ripgrep in another folder, then try again.",
                        vec![],
                    )
                })?;
                environment = environment.with("PATH", all);
            }
        }
        Ok(Installed {
            path: program,
            before: vec![],
            speaks_for: None,
            loads: None,
            engines: used,
            environment,
        })
    }
}

/// The user's own Claude Code, by way of an adapter that runs in Node. openform
/// brings those two.
fn claude(path: &OsStr, home: &Path, engines: &Engines) -> Result<Installed, Missing> {
    let missing = |message: &str, next: &str, engines| Missing {
        why: error(ErrorCode::NotFound, message, next),
        engines,
    };
    let own = installed_claude(path, home).ok_or_else(|| {
        missing(
            "openform did not find Claude Code on this computer.",
            "Install it from Anthropic, then try again. Your project works without it.",
            vec![],
        )
    })?;
    // An update, or anyone else, can turn a link to another program.
    let own = std::fs::canonicalize(&own)
        .map(|real| PathBuf::from(known(&real)))
        .unwrap_or(own);
    let (node, adapter) = match (&engines.node, &engines.claude_adapter) {
        (Some(node), Some(adapter)) => (node, adapter),
        (node, adapter) => {
            let both = [
                (node, NODE, NODE_NAME),
                (adapter, CLAUDE_ADAPTER, ADAPTER_NAME),
            ];
            let wanted = both.into_iter().filter(|(there, ..)| there.is_none());
            let (ids, names): (Vec<_>, Vec<_>) = wanted
                .map(|(_, id, name)| (id, format!("“{name}”")))
                .unzip();
            let names = names.join(" and ");
            return Err(missing(
                &format!("openform found your Claude Code, and needs {names} to speak with it."),
                &format!("Download {names} in Settings, then try again."),
                ids,
            ));
        }
    };
    Ok(Installed {
        path: node.clone(),
        before: vec![adapter.join(ADAPTER_SCRIPT).into()],
        loads: Some(adapter.clone()),
        environment: Environment::clean().with("CLAUDE_CODE_EXECUTABLE", &own),
        speaks_for: Some(own),
        engines: vec![NODE, CLAUDE_ADAPTER],
    })
}

/// Where the script is in that engine.
pub const ADAPTER_SCRIPT: &str = "node_modules/@agentclientprotocol/claude-agent-acp/dist/index.js";

/// The names of these engines, as the engine manager shows them.
pub const NODE_NAME: &str = "Web app tools (Node and pnpm)";
pub const ADAPTER_NAME: &str = "Connection to Claude Code";

const CODEX_ON_WINDOWS: &[&str] = if cfg!(target_arch = "aarch64") {
    &[
        "codex.exe",
        "node_modules/@openai/codex/node_modules/@openai/codex-win32-arm64/vendor/aarch64-pc-windows-msvc/bin/codex.exe",
    ]
} else {
    &[
        "codex.exe",
        "node_modules/@openai/codex/node_modules/@openai/codex-win32-x64/vendor/x86_64-pc-windows-msvc/bin/codex.exe",
    ]
};

/// Where installers put programs on macOS, Linux and Windows. The first ones are in
/// the user's own folder.
const OWN: &[&str] = &[".local/bin", ".npm-global/bin", ".bun/bin"];
pub const USUAL: &[&str] = &["/opt/homebrew/bin", "/usr/local/bin"];

/// The first of these programs that is there. `places` are more folders in the user's
/// own.
pub fn find(path: &OsStr, home: &Path, names: &[&str], places: &[&str]) -> Option<PathBuf> {
    find_in(path, home, names, places, USUAL)
}

fn find_in(
    path: &OsStr,
    home: &Path,
    names: &[&str],
    places: &[&str],
    usual: &[&str],
) -> Option<PathBuf> {
    std::env::split_paths(path)
        .chain(places.iter().chain(OWN).map(|place| home.join(place)))
        .chain(usual.iter().map(PathBuf::from))
        // A relative one would lead into whatever folder openform is in.
        .filter(|folder| folder.is_absolute())
        .flat_map(|folder| names.iter().map(move |name| folder.join(name)))
        .find(|file| can_run(file))
}

/// Another file of that name is passed over, as a terminal does.
fn can_run(file: &Path) -> bool {
    let Ok(found) = file.metadata() else {
        return false;
    };
    #[cfg(unix)]
    let runs = std::os::unix::fs::PermissionsExt::mode(&found.permissions()) & 0o111 != 0;
    #[cfg(not(unix))]
    let runs = true;
    found.is_file() && runs
}

/// The folder of the first ripgrep. OpenCode 1.19.6 looks on its `PATH`, then in its
/// own cache, and then downloads.
fn ripgrep(path: &OsStr, home: &Path, usual: &[&str]) -> Option<PathBuf> {
    let name = if cfg!(windows) { "rg.exe" } else { "rg" };
    let found = find_in(path, home, &[name], &[".cache/opencode/bin"], usual)?;
    Some(found.parent()?.to_owned())
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod tests {
    use std::fs;

    use super::*;

    fn put(folder: &Path, name: &str) -> PathBuf {
        let file = folder.join(name);
        fs::create_dir_all(file.parent().unwrap()).unwrap();
        fs::write(&file, "").unwrap();
        #[cfg(unix)]
        mode(&file, 0o755);
        file
    }

    #[cfg(unix)]
    fn mode(file: &Path, mode: u32) {
        use std::os::unix::fs::PermissionsExt as _;
        fs::set_permissions(file, fs::Permissions::from_mode(mode)).unwrap();
    }

    fn exe(name: &str) -> String {
        format!("{name}{}", std::env::consts::EXE_SUFFIX)
    }

    #[test]
    fn a_program_is_found_on_the_path_and_where_its_installer_puts_it() {
        let dir = tempfile::tempdir().unwrap();
        let (home, on) = (dir.path().join("home"), dir.path().join("on"));
        let find = || Provider::Codex.installed(on.as_os_str(), &home, &Engines::default());
        assert!(
            find()
                .unwrap_err()
                .why
                .message
                .contains("did not find Codex")
        );
        let own = put(&home, &format!(".local/bin/{}", exe("codex")));
        assert_eq!(find().unwrap().path, own);
        // OpenAI's own installer for Windows.
        #[cfg(windows)]
        {
            let made = "AppData/Local/Programs/OpenAI/Codex/bin/codex.exe";
            let made = put(&home, made);
            assert_eq!(find().unwrap().path, made);
        }
        let first = put(&on, &exe("codex"));
        assert_eq!(find().unwrap().path, first);
        assert_eq!(find().unwrap().environment, Environment::clean());
        // A file that nobody may run is no program.
        #[cfg(unix)]
        {
            mode(&first, 0o644);
            assert_eq!(find().unwrap().path, own);
            mode(&first, 0o755);
        }
        // Never in a place that depends on the folder that openform happens to be in.
        #[cfg(unix)]
        {
            let up = std::env::current_dir().unwrap().components().count() - 1;
            let near = Path::new(&"../".repeat(up)).join(on.strip_prefix("/").unwrap());
            assert!(near.join("codex").is_file());
            let found = Provider::Codex.installed(near.as_os_str(), &home, &Engines::default());
            assert_eq!(found.unwrap().path, own);
        }
    }

    #[test]
    fn opencode_never_starts_without_a_ripgrep() {
        let dir = tempfile::tempdir().unwrap();
        let (home, on) = (dir.path().join("home"), dir.path().join("on"));
        put(&home, &format!(".opencode/bin/{}", exe("opencode")));
        // Without the usual folders, or this computer's own would be found as well.
        let none = Engines::default();
        let find = || Provider::OpenCode.installed_in(on.as_os_str(), &home, &none, &[]);
        assert!(find().unwrap_err().engines == [RIPGREP]);
        // Somewhere that OpenCode may not look, so it is told.
        let own = put(&home, &format!(".cache/opencode/bin/{}", exe("rg")));
        let told = std::env::join_paths([own.parent().unwrap(), &on]).unwrap();
        let expected = Environment::clean().with("PATH", told);
        assert_eq!(find().unwrap().environment, expected);
        put(&on, &exe("rg"));
        assert_eq!(find().unwrap().environment, Environment::clean());
        // openform's own is only for a computer that has none.
        let openforms = dir.path().join("openform/bin");
        let brought = Engines {
            ripgrep: Some(openforms.clone()),
            ..Engines::default()
        };
        let with =
            |on: &Path| Provider::OpenCode.installed_in(on.as_os_str(), &home, &brought, &[]);
        assert_eq!(with(&on).unwrap().environment, Environment::clean());
        assert_eq!(with(&on).unwrap().engines, [""; 0]);
        fs::remove_dir_all(home.join(".cache")).unwrap();
        let empty = dir.path().join("empty");
        let told = std::env::join_paths([&openforms, &empty]).unwrap();
        let expected = Environment::clean().with("PATH", told);
        assert_eq!(with(&empty).unwrap().environment, expected);
        assert_eq!(with(&empty).unwrap().engines, [RIPGREP]);
    }

    #[test]
    fn openforms_own_program_is_only_for_a_computer_without_one() {
        let dir = tempfile::tempdir().unwrap();
        let (home, on) = (dir.path().join("home"), dir.path().join("on"));
        let find = |provider: Provider, brought: &Engines| {
            provider.installed_in(on.as_os_str(), &home, brought, &[])
        };
        let none = Engines::default();
        let wanted = |provider| find(provider, &none).unwrap_err().engines;
        assert_eq!(wanted(Provider::Codex), [CODEX]);
        assert_eq!(wanted(Provider::OpenCode), [OPENCODE, RIPGREP]);
        // Anthropic's program is not openform's to fetch.
        assert_eq!(wanted(Provider::Claude), [""; 0]);

        let brought = Engines {
            codex: Some(dir.path().join("engines/codex")),
            opencode: Some(dir.path().join("engines/opencode")),
            ripgrep: Some(dir.path().join("engines/rg")),
            ..Engines::default()
        };
        let codex = find(Provider::Codex, &brought).unwrap();
        assert_eq!(Some(&codex.path), brought.codex.as_ref());
        assert_eq!(codex.engines, [CODEX]);
        assert!(codex.is_openforms());
        let opencode = find(Provider::OpenCode, &brought).unwrap();
        assert_eq!(Some(&opencode.path), brought.opencode.as_ref());
        assert_eq!(opencode.engines, [OPENCODE, RIPGREP]);

        // The user's own goes first from the moment it is there.
        for name in ["codex", "opencode", "rg"] {
            put(&on, &exe(name));
        }
        for provider in [Provider::Codex, Provider::OpenCode] {
            let own = find(provider, &brought).unwrap();
            assert!(own.path.starts_with(&on) && own.engines.is_empty());
            assert!(!own.is_openforms());
        }
    }
}
