//! Finds the agent programs that the user has already, and the downloads of
//! openform's engine manager that some of them need. Nothing is downloaded or
//! started here.

use std::ffi::{OsStr, OsString};
use std::path::{Path, PathBuf};

use openform_contracts::command::{CommandError, ErrorCode};
use openform_processes::Environment;

use crate::other::Agreed;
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
            // The user's own program, from its maker. openform has no download of it.
            Self::Gemini | Self::Grok => return own(self, path, home, usual),
            // See `Agreed::installed`.
            Self::Other(_) => {
                return Err(Missing {
                    why: error(
                        ErrorCode::NotSupported,
                        &format!("This version of openform cannot start {name} yet."),
                        "Add it under AI connections in Settings.",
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
            environment = with_folder(environment, path, folder).map_err(|why| {
                missing(
                    format!("openform could not tell OpenCode where ripgrep is: {why}."),
                    "Install ripgrep in another folder, then try again.",
                    vec![],
                )
            })?;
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

/// Antigravity's CLI or Grok Build, on the `PATH` or where its installer puts it.
fn own(
    provider: Provider,
    path: &OsStr,
    home: &Path,
    usual: &[&str],
) -> Result<Installed, Missing> {
    // `antigravity` on the `PATH` is the editor, so it is not looked for.
    let (names, places, from): (&[&str], &[&str], &str) = match provider {
        Provider::Gemini => (
            if cfg!(windows) {
                &["agy.exe"]
            } else {
                &["agy"]
            },
            &["AppData/Local/agy/bin"],
            "https://antigravity.google/docs/cli",
        ),
        _ => (
            if cfg!(windows) {
                &["grok.exe"]
            } else {
                &["grok"]
            },
            &[".grok/bin"],
            "https://x.ai/cli",
        ),
    };
    let found = find_in(path, home, names, places, usual).ok_or_else(|| Missing {
        why: error(
            ErrorCode::NotFound,
            &format!(
                "openform did not find {} on this computer.",
                provider.title()
            ),
            &format!("Install it from {from}, then try again. Your project works without it."),
        ),
        engines: vec![],
    })?;
    Ok(Installed {
        path: found,
        before: vec![],
        speaks_for: None,
        loads: None,
        engines: vec![],
        environment: Environment::clean(),
    })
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
/// The same for an agent that openform does not know.
#[derive(Debug, Clone, PartialEq)]
pub struct Launch {
    pub path: PathBuf,
    /// What comes before the agent's own arguments.
    pub before: Vec<OsString>,
    pub environment: Environment,
    /// Where it starts, when that must not be the folder that it works in.
    pub starts_in: Option<PathBuf>,
}

impl Launch {
    /// A program that needs nothing more.
    pub fn of(path: PathBuf) -> Self {
        Self {
            path,
            before: vec![],
            environment: Environment::clean(),
            starts_in: None,
        }
    }
}

impl Agreed {
    /// Finds what starts it. `empty` is a folder of openform's own with nothing in
    /// it.
    pub fn installed(
        &self,
        path: &OsStr,
        home: &Path,
        empty: &Path,
    ) -> Result<Launch, CommandError> {
        let name = &self.name;
        let missing = |message: String, next: &str| error(ErrorCode::NotFound, &message, next);
        let start = self.start.first().map_or("", |start| start);
        if self.listed.is_none() {
            let program = PathBuf::from(start);
            if !program.is_file() {
                return Err(missing(
                    format!("openform did not find {name} at {start}."),
                    "If it has moved, remove it here and add it again with its new path.",
                ));
            }
            // It can be npx as well, or a script that looks for `node` or `sh` in the
            // folder that it starts in. The project could have its own there.
            let mut launch = Launch::of(program);
            launch.starts_in = Some(empty.into());
            return Ok(launch);
        }
        if self.download.is_some() {
            return Err(error(
                ErrorCode::NotSupported,
                &format!(
                    "{name} comes as an archive, and this version of openform cannot install one."
                ),
                "Install it from its maker. Then add it here by the path of its program.",
            ));
        }
        if start == "uvx" {
            let found = find(path, home, &[UVX], &[]).ok_or_else(|| {
                missing(
                    format!("{name} is started with uvx, and this computer does not have it."),
                    "Install uv from its maker, then try again.",
                )
            })?;
            let mut launch = Launch::of(found);
            // The project's folder can hold settings that send it elsewhere for the
            // same package.
            launch.before.push("--no-config".into());
            launch.starts_in = Some(empty.into());
            return Ok(launch);
        }
        let no_npx = || {
            missing(
                format!("{name} is started with npx, and this computer does not have it."),
                "Install Node.js, which brings npx, then try again.",
            )
        };
        // On Windows `npx` is a script, which cannot be started like a program. What
        // it starts is beside it.
        let first = if cfg!(windows) { "node.exe" } else { "npx" };
        let found = find(path, home, &[first], &[]).ok_or_else(no_npx)?;
        let folder = found.parent().ok_or_else(no_npx)?.to_owned();
        let mut launch = Launch::of(found);
        if cfg!(windows) {
            let script = folder.join("node_modules/npm/bin/npx-cli.js");
            if !script.is_file() {
                return Err(no_npx());
            }
            launch.before.push(script.into());
        }
        // Else npx starts a package of the same name that lies in the project, in
        // the place of the one from the registry, and obeys the project's `.npmrc`.
        launch.before.extend(["--prefix".into(), empty.into()]);
        // And whatever `--prefix` says, npx puts `node_modules/.bin` of the folder that
        // it is started in first on the PATH, so a `node` from there would run the
        // agent. The agent hears by ACP which folder it works in.
        launch.starts_in = Some(empty.into());
        // npx looks for `node` there, and so does the agent.
        launch.environment = with_folder(launch.environment, path, folder).map_err(|why| {
            missing(
                format!("openform could not start npx: {why}."),
                "Install Node.js in another folder, then try again.",
            )
        })?;
        Ok(launch)
    }
}

const UVX: &str = if cfg!(windows) { "uvx.exe" } else { "uvx" };

/// Puts `folder` first on the `PATH`, unless it is there.
fn with_folder(
    environment: Environment,
    path: &OsStr,
    folder: PathBuf,
) -> Result<Environment, std::env::JoinPathsError> {
    if std::env::split_paths(path).any(|on| on == folder) {
        return Ok(environment);
    }
    let all = std::iter::once(folder).chain(std::env::split_paths(path));
    Ok(environment.with("PATH", std::env::join_paths(all)?))
}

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
    fn gemini_and_grok_are_the_users_own_programs() {
        let dir = tempfile::tempdir().unwrap();
        let home = dir.path().join("home");
        let cases = [
            (Provider::Gemini, ".local/bin", "agy"),
            (Provider::Grok, ".grok/bin", "grok"),
        ];
        for (provider, place, name) in cases {
            let find = || provider.installed_in(OsStr::new(""), &home, &Engines::default(), &[]);
            let none = find().unwrap_err();
            assert_eq!(none.why.code, ErrorCode::NotFound);
            assert!(none.why.next_step.contains("https://"), "{none:?}");
            let own = put(&home, &format!("{place}/{}", exe(name)));
            assert_eq!(find().unwrap().path, own);
        }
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

    fn agreed(start: &[&str], download: Option<&str>) -> Agreed {
        Agreed {
            id: "sample".into(),
            name: "Sample".into(),
            listed: Some(crate::other::Publisher {
                names: vec![],
                version: "1.2.3".into(),
                licence: String::new(),
            }),
            download: download.map(Into::into),
            start: start.iter().map(|&word| word.into()).collect(),
            environment: std::collections::BTreeMap::new(),
            keys: std::collections::BTreeSet::new(),
            sha256: None,
        }
    }

    #[test]
    fn a_package_starts_with_nothing_of_the_project() {
        let dir = tempfile::tempdir().unwrap();
        let (home, on) = (dir.path().join("home"), dir.path().join("on"));
        let empty = dir.path().join("empty");
        let npx = agreed(&["npx", "--yes", "sample@1.2.3", "--acp"], None);
        let find = |agent: &Agreed| agent.installed(on.as_os_str(), &home, &empty);
        // This computer's own would be found as well.
        let has = |name: &str| USUAL.iter().any(|u| Path::new(u).join(name).exists());
        if !has("npx") {
            assert!(find(&npx).unwrap_err().next_step.contains("Node.js"));
        }
        let first = put(
            &home,
            &format!(
                ".local/bin/{}",
                if cfg!(windows) { "node.exe" } else { "npx" }
            ),
        );
        let script = first
            .parent()
            .unwrap()
            .join("node_modules/npm/bin/npx-cli.js");
        if cfg!(windows) {
            assert!(find(&npx).unwrap_err().next_step.contains("Node.js"));
            put(&home, ".local/bin/node_modules/npm/bin/npx-cli.js");
        }
        let found = find(&npx).unwrap();
        assert_eq!(found.path, first);
        // Its folder comes first, so that npx finds the `node` beside it.
        let told = std::env::join_paths([first.parent().unwrap(), &on]).unwrap();
        assert_eq!(found.environment, Environment::clean().with("PATH", told));
        let program = npx.program(found, "/p".into(), &std::collections::BTreeMap::new());
        assert_eq!(program.folder, empty);
        let mut expected: Vec<OsString> = vec!["--prefix".into(), empty.clone().into()];
        expected.extend(["--yes", "sample@1.2.3", "--acp"].map(Into::into));
        if cfg!(windows) {
            expected.insert(0, script.into());
        }
        assert_eq!(program.args, expected);

        let uvx = agreed(&["uvx", "sample==1.2"], None);
        if !has(UVX) {
            assert!(find(&uvx).unwrap_err().message.contains("uvx"));
        }
        let own = put(&home, &format!(".local/bin/{UVX}"));
        let found = find(&uvx).unwrap();
        assert_eq!(
            (found.path, found.before, found.starts_in),
            (own, vec!["--no-config".into()], Some(empty.clone()))
        );
        // One that was added by its path can be npx, too.
        let by_path = Agreed::by_hand("mine", "Mine", &first, &["--yes".into()]).unwrap();
        let found = find(&by_path).unwrap();
        let program = by_path.program(found, "/p".into(), &std::collections::BTreeMap::new());
        assert_eq!((program.path, program.folder), (first, empty.clone()));
        let archive = agreed(&["sample"], Some("https://example.com/a.zip"));
        let why = find(&archive).unwrap_err();
        assert_eq!(why.code, ErrorCode::NotSupported);
        assert!(why.next_step.contains("path of its program"), "{why:?}");
    }
}
