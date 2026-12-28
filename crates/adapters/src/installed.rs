//! Finds the agent programs that the user has already. openform downloads none
//! here, and starts nothing to find out.

use std::ffi::OsStr;
use std::path::{Path, PathBuf};

use openform_contracts::command::{CommandError, ErrorCode};
use openform_processes::Environment;

use crate::provider::Provider;
use crate::turn::error;

/// A program that is there, and what it is started with.
#[derive(Debug, Clone, PartialEq)]
pub struct Installed {
    pub path: PathBuf,
    pub environment: Environment,
}

/// What to do when OpenCode is there and no ripgrep is. openform can offer one then.
pub const NEEDS_RIPGREP: &str =
    "Download ripgrep in openform, or install it yourself, then try again.";

impl Provider {
    /// Looks on the `PATH`, and where the program's own installers put it: an app
    /// that was not started from a terminal gets a short `PATH`.
    pub fn installed(self, path: &OsStr, home: &Path) -> Result<Installed, CommandError> {
        self.installed_with(path, home, None, USUAL)
    }

    /// The same, with the folder of openform's own ripgrep, which is used when the
    /// computer has none. `usual` are the folders that are searched for every user,
    /// which [`USUAL`] names.
    pub fn installed_with(
        self,
        path: &OsStr,
        home: &Path,
        own_ripgrep: Option<&Path>,
        usual: &[&str],
    ) -> Result<Installed, CommandError> {
        let name = self.title();
        let missing = |message: String, next: &str| error(ErrorCode::NotFound, &message, next);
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
            Self::Claude | Self::Gemini | Self::Grok => {
                return Err(error(
                    ErrorCode::NotSupported,
                    &format!("This version of openform cannot start {name} yet."),
                    "Use OpenCode or Codex for now.",
                ));
            }
        };
        let program = find_in(path, home, names, places, usual).ok_or_else(|| {
            missing(
                format!("openform did not find {name} on this computer."),
                "Install it from its maker, then try again. Your project works without it.",
            )
        })?;
        let mut environment = Environment::clean();
        if self == Self::OpenCode {
            let own = || own_ripgrep.map(Path::to_owned);
            let folder = ripgrep(path, home, usual).or_else(own).ok_or_else(|| {
                missing(
                    "OpenCode needs the program ripgrep to search in files, and this computer does not have it. OpenCode would download it without checking it, so openform did not start OpenCode.".into(),
                    NEEDS_RIPGREP,
                )
            })?;
            if !std::env::split_paths(path).any(|on| on == folder) {
                let all = std::iter::once(folder).chain(std::env::split_paths(path));
                let all = std::env::join_paths(all).map_err(|why| {
                    missing(
                        format!("openform could not tell OpenCode where ripgrep is: {why}."),
                        "Install ripgrep in another folder, then try again.",
                    )
                })?;
                environment = environment.with("PATH", all);
            }
        }
        Ok(Installed {
            path: program,
            environment,
        })
    }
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
pub(crate) fn find(path: &OsStr, home: &Path, names: &[&str], places: &[&str]) -> Option<PathBuf> {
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
        let find = || Provider::Codex.installed(on.as_os_str(), &home);
        assert!(find().unwrap_err().message.contains("did not find Codex"));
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
            let found = Provider::Codex.installed(near.as_os_str(), &home);
            assert_eq!(found.unwrap().path, own);
        }
    }

    #[test]
    fn opencode_never_starts_without_a_ripgrep() {
        let dir = tempfile::tempdir().unwrap();
        let (home, on) = (dir.path().join("home"), dir.path().join("on"));
        put(&home, &format!(".opencode/bin/{}", exe("opencode")));
        // Without the usual folders, or this computer's own would be found as well.
        let find = || Provider::OpenCode.installed_with(on.as_os_str(), &home, None, &[]);
        assert!(find().unwrap_err().message.contains("ripgrep"));
        // Somewhere that OpenCode may not look, so it is told.
        let own = put(&home, &format!(".cache/opencode/bin/{}", exe("rg")));
        let told = std::env::join_paths([own.parent().unwrap(), &on]).unwrap();
        let expected = Environment::clean().with("PATH", told);
        assert_eq!(find().unwrap().environment, expected);
        put(&on, &exe("rg"));
        assert_eq!(find().unwrap().environment, Environment::clean());
        // openform's own is only for a computer that has none.
        let openforms = dir.path().join("openform/bin");
        let with = |on: &Path| {
            Provider::OpenCode.installed_with(on.as_os_str(), &home, Some(&openforms), &[])
        };
        assert_eq!(with(&on).unwrap().environment, Environment::clean());
        fs::remove_dir_all(home.join(".cache")).unwrap();
        let empty = dir.path().join("empty");
        let told = std::env::join_paths([&openforms, &empty]).unwrap();
        let expected = Environment::clean().with("PATH", told);
        assert_eq!(with(&empty).unwrap().environment, expected);
    }
}
