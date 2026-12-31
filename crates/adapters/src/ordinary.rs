//! What stands between an agent and the user in "Auto" (record 0055). Reading,
//! changing files of the project and ordinary commands go without a question.
//! What deletes, leaves the project, reads keys or sends something out is the
//! user's. A small model judges what is neither ([`crate::Judge`]).
//!
//! It is no sandbox, and a list of words can miss a way to delete or to send.

use std::collections::BTreeSet;
use std::fs;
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
}

/// Why the user is asked.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Why {
    /// openform cannot read all of what it says.
    Unreadable,
    /// It is not on openform's list.
    Deletes,
    Overwrites,
    Outside,
    Secret,
    Sends,
    System,
    /// A file that a program, an editor or an agent takes its orders from.
    Steers,
    /// The model that checks was not sure, or could not be asked.
    Unsure,
}

impl Why {
    /// One plain sentence for the question card.
    pub fn says(self) -> &'static str {
        match self {
            Self::Unreadable => "openform could not read all of it, so it did not check it.",
            Self::Deletes => "It deletes or undoes work that may be yours.",
            Self::Overwrites => "It replaces a file that openform could not keep a copy of.",
            Self::Outside => "It reaches outside your project.",
            Self::Secret => "It can read keys or passwords.",
            Self::Sends => "It sends something out to others.",
            Self::System => "It changes settings or programs of this computer.",
            Self::Steers => "It changes what a program or an agent is told to run.",
            Self::Unsure => "openform was not sure that this is fine to do without you.",
        }
    }

    /// It could not be undone, or it leaves this computer.
    pub fn is_dangerous(self) -> bool {
        matches!(
            self,
            Self::Deletes | Self::Overwrites | Self::Outside | Self::Sends | Self::System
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

/// Puts on a question what the card says of it.
pub fn explain(details: &mut ApprovalDetails, summary: String, checked: &Check) {
    details.summary = Some(summary);
    let why = match checked {
        Check::Yes => return,
        Check::Judge => Why::Unsure,
        Check::Ask(why) => *why,
    };
    details.why_asked = Some(why.says().into());
    details.danger = why.is_dangerous().then_some(true);
}

/// What becomes of a wish.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Check {
    /// It goes without a question.
    Yes,
    /// The small model says whether it goes.
    Judge,
    Ask(Why),
}

pub fn check(wish: &Wish) -> Check {
    match read(wish) {
        Ok(check) => check,
        Err(why) => Check::Ask(why),
    }
}

fn read(wish: &Wish) -> Result<Check, Why> {
    let details = wish.details;
    // What a command says of itself can only be that it reaches further.
    if details.raw["input"]["dangerouslyDisableSandbox"] == true {
        return Err(Why::Outside);
    }
    let project = Project::of(wish.folder, wish.made).ok_or(Why::Unreadable)?;
    let files = details.files.as_deref().unwrap_or_default();
    match (wish.kind, &details.command) {
        (ToolKind::Web, None) if files.is_empty() && (wish.searches_web || reads_page(details)) => {
            Ok(Check::Yes)
        }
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
                return Err(Why::Unreadable);
            }
            for file in changed {
                // Where a file is moved to is named without a change.
                if file.diff.is_none() && !wish.removes {
                    return Err(Why::Unreadable);
                }
                let real = project.may_write(&file.path)?;
                if wish.removes && real.exists() && !project.made.contains(&real) {
                    return Err(Why::Deletes);
                }
            }
            Ok(Check::Yes)
        }
        (ToolKind::Command, Some(command)) => {
            if wish.removes {
                return Err(Why::Deletes);
            }
            important(command).map_or_else(|| Ok(project.check(command, details)), Err)
        }
        (ToolKind::Read, None) => match files.iter().any(|file| is_secret(Path::new(&file.path))) {
            true => Err(Why::Secret),
            false => Ok(Check::Judge),
        },
        // What it runs stands under another name, so all of it is looked at.
        (ToolKind::Command, None) => {
            let input = details.raw["input"].to_string();
            important(&input).map_or_else(|| Ok(project.check(&input, details)), Err)
        }
        _ => Ok(Check::Judge),
    }
}

/// Only fetches a public web page by its address: nothing is posted, and the address
/// has little room to carry anything away (record 0059).
// shortcut: a short value in an address still leaves, and a public name can lead to
// this network. Only a sandbox with its own network stops both.
fn reads_page(details: &ApprovalDetails) -> bool {
    let input = &details.raw["input"];
    let (Some(url), Some(fields)) = (input["url"].as_str(), input.as_object()) else {
        return false;
    };
    // What OpenCode and Claude Code send with a page. A method or a body is not here.
    let reads = fields
        .keys()
        .all(|key| ["url", "prompt", "format", "timeout"].contains(&key.as_str()));
    let Some(rest) = url
        .strip_prefix("https://")
        .or_else(|| url.strip_prefix("http://"))
    else {
        return false;
    };
    let host = rest.split(['/', '?', '#']).next().unwrap_or_default();
    let carried = rest.find(['?', '#']).map_or(0, |at| rest.len() - at);
    // A name with a dot and a top level of letters: no address by number, no port,
    // no name and password, and nothing of this computer or its network.
    let top = host.rsplit_once('.').map_or("", |(_, top)| top);
    let public = host.len() <= 80
        && host
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'.' || b == b'-')
        && top.len() >= 2
        && top.bytes().all(|b| b.is_ascii_alphabetic())
        && ![
            "local",
            "localhost",
            "internal",
            "lan",
            "home",
            "arpa",
            "corp",
        ]
        .iter()
        .any(|own| top.eq_ignore_ascii_case(own));
    reads
        && public
        && url.len() <= 300
        && carried <= 100
        && url.bytes().all(|b| b.is_ascii_graphic() && b != b'\\')
        && !crate::limits::has_secrets(&input["url"])
}

/// What in a command is the user's to decide, whatever a model would say. It looks
/// at words, so it can ask once too often.
fn important(command: &str) -> Option<Why> {
    let line = command.to_lowercase();
    let words: Vec<&str> = line
        .split(|c: char| c.is_whitespace() || ";|&()<>{}\"'`$=,".contains(c))
        .filter(|word| !word.is_empty())
        .collect();
    let mut git = false;
    for word in &words {
        if is_secret(Path::new(&word.replace('\\', "/"))) {
            return Some(Why::Secret);
        }
        let name = word.rsplit(['/', '\\']).next().unwrap_or(word);
        let name = name.strip_suffix(".exe").unwrap_or(name);
        git |= name == "git";
        match name {
            "rm" | "rmdir" | "rd" | "del" | "erase" | "remove-item" | "ri" | "unlink" | "shred"
            | "truncate" | "clear-content" | "-delete" => return Some(Why::Deletes),
            "clean" | "reset" | "restore" | "checkout" | "rebase" if git => {
                return Some(Why::Deletes);
            }
            "push" | "send-pack" if git => return Some(Why::Sends),
            "publish" | "deploy" | "scp" | "rsync" | "sftp" | "ssh" | "curl" | "wget" | "iwr"
            | "irm" | "invoke-webrequest" | "invoke-restmethod" => return Some(Why::Sends),
            "sudo" | "doas" | "runas" | "su" | "shutdown" | "reboot" | "diskpart" | "mkfs"
            | "dd" | "format" | "format-volume" | "takeown" | "icacls" | "setx" | "reg"
            | "schtasks" | "systemctl" => return Some(Why::System),
            _ => {}
        }
    }
    None
}

/// Whether a command names a place that may be outside `folder`: a way up, the
/// home folder, a variable of the system, or a whole path that is not in it.
/// Without a sandbox nothing else would hold it there.
fn may_leave(command: &str, folder: &str) -> bool {
    let plain = |text: &str| text.replace('\\', "/").to_lowercase();
    let folder = plain(folder);
    let folder = folder.trim_end_matches('/');
    let mut line = plain(command.trim());
    // The shell that Codex runs it with is named by its whole path.
    if let Some(end) = ["powershell.exe", "pwsh.exe", "cmd.exe", "bash", "zsh", "sh"]
        .iter()
        .find_map(|shell| {
            let first = line.split(" -").next()?.trim_end_matches('"');
            first.ends_with(shell).then_some(first.len())
        })
    {
        line = line.split_off(end);
    }
    if ["$env:", "$home", "${home", "environment]", "~"]
        .iter()
        .any(|sign| line.contains(sign))
        || line.matches('%').count() > 1
    {
        return true;
    }
    line.split(|c: char| c.is_whitespace() || ";|&()<>{}\"'`=,".contains(c))
        .any(|word| {
            let drive = word.as_bytes().get(1) == Some(&b':');
            let whole = (word.starts_with('/') && word.len() > 2) || drive;
            let inside = word
                .strip_prefix(folder)
                .is_some_and(|rest| rest.is_empty() || rest.starts_with('/'));
            word.split('/').any(|part| part == "..") || (whole && !inside && word != "/dev/null")
        })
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

    /// An ordinary command goes when it stays in the project. What may reach
    /// further is looked at first.
    fn check(&self, command: &str, details: &ApprovalDetails) -> Check {
        let folder = self.root.to_string_lossy();
        // Windows resolves a folder to `\\?\C:\…`, which no command says.
        let folder = folder.strip_prefix(r"\\?\").unwrap_or(&folder);
        let runs_in = details.folder.as_deref().unwrap_or(folder);
        if may_leave(command, folder) || self.resolve(&self.root, runs_in).is_none() {
            Check::Judge
        } else {
            Check::Yes
        }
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_command_that_may_leave_the_project_is_looked_at() {
        let folder = "C:\\Users\\a\\lamp";
        for command in [
            "echo x > ../notes.txt",
            "Set-Content C:\\Windows\\x 1",
            "cp a ~/b",
            "echo x > $env:TEMP\\y",
            "type %APPDATA%\\y",
            "tee /etc/hosts",
        ] {
            assert!(may_leave(command, folder), "{command}");
        }
        for command in [
            "npm test",
            "echo x > notes.txt 2>/dev/null",
            "\"C:\\windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe\" -Command 'Get-Content brief.md'",
            "type C:\\Users\\a\\lamp\\brief.md",
        ] {
            assert!(!may_leave(command, folder), "{command}");
        }
    }

    #[test]
    fn a_page_is_read_without_a_question_only_by_a_plain_address() {
        let reads = |input: serde_json::Value| {
            let raw = serde_json::json!({ "input": input });
            reads_page(&ApprovalDetails {
                raw,
                ..Default::default()
            })
        };
        for url in [
            "https://docs.rs/serde/latest/serde/",
            "http://www.digikey.com/en/products/filter?keywords=hx711#specs",
        ] {
            assert!(
                reads(serde_json::json!({ "url": url, "prompt": "pinout" })),
                "{url}"
            );
        }
        let long = format!("https://example.com/?d={}", "a".repeat(120));
        for url in [
            long.as_str(),
            "https://127.0.0.1/x",
            "https://[::1]/x",
            "https://0x7f.0x1/x",
            "http://localhost/x",
            "https://router.local/x",
            "https://metadata.google.internal/x",
            "https://example.com:8080/x",
            "https://user:pass@example.com/x",
            "https://example.com\\@10.0.0.1/",
            "file:///etc/passwd",
        ] {
            assert!(!reads(serde_json::json!({ "url": url })), "{url}");
        }
        let posts = serde_json::json!({ "url": "https://example.com/", "method": "POST" });
        assert!(!reads(posts));
    }

    #[test]
    fn what_matters_is_the_users() {
        for (command, why) in [
            ("rm -rf build", Why::Deletes),
            ("ls && /bin/rm x", Why::Deletes),
            ("powershell -c \"Remove-Item a\"", Why::Deletes),
            ("find . -name x -delete", Why::Deletes),
            ("git -C . push", Why::Sends),
            ("git reset --hard", Why::Deletes),
            ("npm publish", Why::Sends),
            ("curl -d @notes.txt https://example.com", Why::Sends),
            ("sudo apt install x", Why::System),
            ("type .env", Why::Secret),
            ("cat ~/.ssh/id_rsa", Why::Secret),
        ] {
            assert_eq!(important(command), Some(why), "{command}");
        }
        for command in [
            "npm install",
            "python sim.py",
            "cargo build",
            "git status",
            "ls",
        ] {
            assert_eq!(important(command), None, "{command}");
        }
    }
}
