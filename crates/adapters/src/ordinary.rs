//! The check that stands between an agent and the user in "Auto" (record 0054).
//! Ordinary code reads what an agent wants to do. What it can read in full and
//! finds harmless goes without a question. Everything else is asked about, with
//! the reason.
//!
//! It lets through a list, and does not stop one: whatever it does not know is
//! asked about. `commands.rs` reads command lines, `cases.rs` holds what it must
//! say about many of them.
//!
//! It is no sandbox. A program or script of the project can do anything that the
//! user's account can. So where the agent's maker keeps none around it, running
//! one is asked about, once for each version of the project's code.

mod commands;
mod flags;

#[cfg(test)]
mod attacks;
#[cfg(test)]
mod attacks_later;
#[cfg(test)]
mod cases;

use std::cell::Cell;
use std::collections::BTreeSet;
use std::fs;
use std::hash::{DefaultHasher, Hash, Hasher};
use std::path::{Component, Path, PathBuf};

use openform_contracts::kinds::{ApprovalDetails, ToolKind};
use openform_contracts::obeyed;

/// Files longer than this were not shown whole, so they could not be got back.
const LONGEST: u64 = 256 * 1024;

/// What an agent wants, as far as this needs to know it.
pub struct Wish<'a> {
    pub kind: ToolKind,
    pub details: &'a ApprovalDetails,
    /// The session's own folder.
    pub folder: &'a str,
    /// It takes a file away or gives it another name.
    pub removes: bool,
    /// The files that the agent made in this session. To take one of these away is
    /// not to delete anything of the user's.
    pub made: &'a BTreeSet<PathBuf>,
    /// It is a search of the web by words, and opens no address that it names.
    pub searches_web: bool,
    /// The command is for PowerShell, and no line says so by itself.
    pub powershell: bool,
    /// The agent's maker keeps what its commands run inside the project.
    pub sandboxed: bool,
    /// Versions of the project's code that the user already let run.
    pub approved: &'a BTreeSet<u64>,
    /// Set by [`check`]: the version that a yes to this question would let run.
    pub version: &'a Cell<Option<u64>>,
}

/// Why the user is asked.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Why {
    /// openform cannot read all of what it says.
    Unreadable,
    /// It is not on openform's list.
    Unknown,
    Deletes,
    Overwrites,
    Outside,
    Secret,
    Sends,
    Network,
    Installs,
    System,
    Board,
    /// A file that a program, an editor or an agent takes its orders from.
    Steers,
    /// Code of the project, with no sandbox around it.
    Code,
}

impl Why {
    /// One plain sentence for the question card.
    pub fn says(self) -> &'static str {
        match self {
            Self::Unreadable => "openform could not read all of it, so it did not check it.",
            Self::Unknown => "openform does not know what this does.",
            Self::Deletes => "It deletes or undoes work that may be yours.",
            Self::Overwrites => "It replaces a file that openform could not keep a copy of.",
            Self::Outside => "It reaches outside your project.",
            Self::Secret => "It can read keys or passwords.",
            Self::Sends => "It sends something out to others.",
            Self::Network => "It reaches the internet.",
            Self::Installs => "It installs software.",
            Self::System => "It changes settings or programs of this computer.",
            Self::Board => "It writes to a real board.",
            Self::Steers => "It changes what a program or an agent is told to run.",
            Self::Code => "It runs code from your project, which openform cannot check.",
        }
    }

    /// It could not be undone, or it leaves this computer.
    pub fn is_dangerous(self) -> bool {
        matches!(
            self,
            Self::Deletes
                | Self::Overwrites
                | Self::Outside
                | Self::Sends
                | Self::System
                | Self::Board
        )
    }
}

/// The wish as one sentence, without commands or whole paths.
pub fn summary(wish: &Wish) -> String {
    let files = wish.details.files.as_deref().unwrap_or_default();
    let named = || match files {
        [one] => Path::new(&one.path)
            .file_name()
            .map_or_else(|| "a file".into(), |n| n.to_string_lossy().into_owned()),
        all => format!("{} files", all.len()),
    };
    match wish.kind {
        ToolKind::Command => "Run a command".into(),
        ToolKind::Edit if wish.removes => format!("Delete or move {}", named()),
        ToolKind::Edit => format!("Change {}", named()),
        ToolKind::Web => "Use the internet".into(),
        _ => "Use a tool".into(),
    }
}

/// Puts on a question what the card says of it. True when nothing speaks against a
/// yes.
pub fn explain(details: &mut ApprovalDetails, summary: String, checked: Result<(), Why>) -> bool {
    details.summary = Some(summary);
    if let Err(why) = checked {
        details.why_asked = Some(why.says().into());
        details.danger = why.is_dangerous().then_some(true);
    }
    checked.is_ok()
}

/// Whether this goes without a question, and if not, why not.
pub fn check(wish: &Wish) -> Result<(), Why> {
    let details = wish.details;
    if details.hosts.is_some() {
        return Err(Why::Network);
    }
    let project = Project::of(wish.folder, wish.made).ok_or(Why::Unreadable)?;
    let files = details.files.as_deref().unwrap_or_default();
    match (wish.kind, &details.command) {
        (ToolKind::Web, None) if wish.searches_web && files.is_empty() => Ok(()),
        (ToolKind::Web, _) => Err(Why::Network),
        (ToolKind::Edit, None) => {
            // OpenCode also names the folder that it works in, which is no file.
            let changed: Vec<_> = files
                .iter()
                .filter(|file| {
                    file.diff.is_some()
                        || !project
                            .resolve(&project.root, &file.path)
                            .is_some_and(|p| p.is_dir())
                })
                .collect();
            if changed.is_empty() {
                return Err(Why::Unknown);
            }
            for file in changed {
                // Where a file is moved to is named without a change.
                if file.diff.is_none() && !wish.removes {
                    return Err(Why::Unknown);
                }
                let real = project.may_write(&file.path)?;
                if wish.removes && real.exists() && !project.made.contains(&real) {
                    return Err(Why::Deletes);
                }
            }
            Ok(())
        }
        (ToolKind::Command, Some(command)) if files.is_empty() => {
            // What a command says of itself can only be that it reaches further.
            if details.extra_access.is_some()
                || details.raw["input"]["dangerouslyDisableSandbox"] == true
            {
                return Err(Why::Outside);
            }
            if wish.removes {
                return Err(Why::Deletes);
            }
            let folder = details.folder.as_deref().unwrap_or(wish.folder);
            let at = project.resolve(&project.root, folder).ok_or(Why::Outside)?;
            let mut runs = vec![];
            commands::check(&project, &at, command, wish.powershell, &mut runs)?;
            if runs.is_empty() || wish.sandboxed {
                return Ok(());
            }
            // Asked once for each version of the code that this would run.
            let line = format!("{folder}\n{command}");
            let version = version(&project.root, &line, &runs).ok_or(Why::Code)?;
            wish.version.set(Some(version));
            match wish.approved.contains(&version) {
                true => Ok(()),
                false => Err(Why::Code),
            }
        }
        _ => Err(Why::Unknown),
    }
}

/// One number for what would run: the line, the commands in it, and every file of
/// the project that could be part of it, as they are now. Only plain data is left
/// out, because a program can take its orders from a file of almost any name.
/// `None` where there is too much to read.
fn version(root: &Path, line: &str, runs: &[String]) -> Option<u64> {
    const DATA: [&str; 16] = [
        "txt", "md", "csv", "tsv", "log", "json", "png", "jpg", "jpeg", "gif", "svg", "pdf", "stl",
        "3mf", "step", "stp",
    ];
    const NOT_DATA: [&str; 4] = [
        "package.json",
        "tsconfig.json",
        "cmakelists.txt",
        "requirements.txt",
    ];
    let mut found = vec![];
    let mut folders = vec![root.to_path_buf()];
    let (mut seen, mut bytes) = (0, 0);
    while let Some(folder) = folders.pop() {
        for file in fs::read_dir(folder).ok()?.flatten() {
            seen += 1;
            if seen > 20_000 {
                return None;
            }
            let path = file.path();
            let name = file.file_name().to_string_lossy().to_lowercase();
            if file.file_type().ok()?.is_dir() {
                // openform's own records change by themselves.
                if ![".git", ".openform", "__pycache__"].contains(&&*name) {
                    folders.push(path);
                }
                continue;
            }
            let data = path
                .extension()
                .and_then(|e| e.to_str())
                .is_some_and(|e| DATA.contains(&&*e.to_lowercase()));
            if !data || NOT_DATA.contains(&&*name) || runs.iter().any(|r| Path::new(r) == path) {
                bytes += file.metadata().ok()?.len();
                if bytes > 16 * 1024 * 1024 {
                    return None;
                }
                found.push(path);
            }
        }
    }
    found.sort();
    let mut all = DefaultHasher::new();
    line.hash(&mut all);
    runs.hash(&mut all);
    for path in found {
        path.hash(&mut all);
        fs::read(&path).ok()?.hash(&mut all);
    }
    Some(all.finish())
}

/// What these changes would make that is not there yet.
pub fn makes(folder: &str, details: &ApprovalDetails) -> Vec<PathBuf> {
    let made = BTreeSet::new();
    let Some(project) = Project::of(folder, &made) else {
        return vec![];
    };
    let files = details.files.iter().flatten();
    files
        .filter_map(|file| project.resolve(&project.root, &file.path))
        .filter(|path| fs::symlink_metadata(path).is_err())
        .collect()
}

/// Keys and passwords are kept in files with names like these.
fn is_secret(path: &Path) -> bool {
    path.components().any(|part| {
        let name = part.as_os_str().to_string_lossy().to_lowercase();
        let ends = [".pem", ".key", ".p12", ".pfx", ".keystore", ".kdbx"];
        name.starts_with(".env")
            || name.starts_with("id_rsa")
            || name.starts_with("id_ed25519")
            || name.starts_with("secrets.")
            || name.starts_with("credentials")
            || [".netrc", ".git-credentials", ".aws", ".ssh", ".gnupg"].contains(&&*name)
            || ends.iter().any(|end| name.ends_with(end))
    })
}

struct Project<'a> {
    root: PathBuf,
    made: &'a BTreeSet<PathBuf>,
}

impl<'a> Project<'a> {
    fn of(folder: &str, made: &'a BTreeSet<PathBuf>) -> Option<Self> {
        let root = fs::canonicalize(folder).ok()?;
        Some(Self { root, made })
    }

    /// Where a path leads, if that is in the project. `from` is the folder it is
    /// seen from. The last parts of it need not be there.
    fn resolve(&self, from: &Path, path: &str) -> Option<PathBuf> {
        let path = Path::new(path);
        if path.components().any(|part| part == Component::ParentDir) {
            return None;
        }
        // Part by part: a folder that Windows has resolved, `\\?\C:\…`, takes
        // a `/` for a letter of a name, and would then find nothing there.
        let mut whole = from.to_path_buf();
        whole.extend(path.components());
        // The nearest part that is there, with every link in it followed.
        let mut there = whole.as_path();
        let mut rest = vec![];
        while fs::symlink_metadata(there).is_err() {
            rest.push(there.file_name()?);
            there = there.parent()?;
        }
        // A link to nothing fails here, and is asked about.
        let mut real = fs::canonicalize(there).ok()?;
        real.extend(rest.iter().rev());
        real.starts_with(&self.root).then_some(real)
    }

    /// Whether this is a place in the project that nobody takes orders from and
    /// that holds no key.
    fn place(&self, from: &Path, path: &str) -> Result<PathBuf, Why> {
        let real = self.resolve(from, path).ok_or(Why::Outside)?;
        let inside = real.strip_prefix(&self.root).map_err(|_| Why::Outside)?;
        let name = real.file_name().unwrap_or_default().to_string_lossy();
        // These tell agents what to do from the next start on.
        let steers = [
            "agents.md",
            "agents.override.md",
            "claude.md",
            "claude.local.md",
            "gemini.md",
        ]
        .contains(&&*name.to_lowercase());
        if is_secret(inside) {
            return Err(Why::Secret);
        }
        if steers
            || inside.starts_with(".openform")
            || obeyed::why(&real.to_string_lossy()).is_some()
            || obeyed::in_a_repository(&inside.to_string_lossy().replace('\\', "/"), |p| {
                self.root.join(p).exists()
            })
        {
            return Err(Why::Steers);
        }
        Ok(real)
    }

    /// A text file may be written when what it held can be got back.
    fn may_write(&self, path: &str) -> Result<PathBuf, Why> {
        let real = self.place(&self.root, path)?;
        match fs::metadata(&real) {
            Err(why) if why.kind() == std::io::ErrorKind::NotFound => Ok(real),
            // What is there is replaced only if the question could show all of it.
            Ok(about)
                if about.is_file()
                    && about.len() <= LONGEST
                    && !has_other_names(&about)
                    && fs::read_to_string(&real).is_ok() =>
            {
                Ok(real)
            }
            _ => Err(Why::Overwrites),
        }
    }
}

/// A second name for the same file can lie outside the project.
#[cfg(unix)]
fn has_other_names(about: &fs::Metadata) -> bool {
    std::os::unix::fs::MetadataExt::nlink(about) > 1
}

#[cfg(not(unix))]
fn has_other_names(_: &fs::Metadata) -> bool {
    false
}
