//! What an agent does not get to see: what the user's git ignores, and files that
//! probably hold a secret.
//!
//! A guess by name and content cannot find every secret. It is one layer, and
//! the user is shown what was left out.

use std::collections::HashMap;
use std::fs;
use std::io::{self, Read as _};
use std::ops::Range;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, PoisonError};

use ignore::gitignore::{Gitignore, GitignoreBuilder};
use serde::{Deserialize, Serialize};

use crate::error::{At as _, ProjectError};
use crate::files;
use crate::folder::locate;

/// Something that is not in a copy, or that was not taken from one.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct LeftOut {
    /// A folder ends with `/`, and stands for everything in it.
    pub path: String,
    pub why: Why,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Why {
    /// A `.gitignore` or the user's own git settings say so.
    Ignored,
    /// Only the agent said so, so it may be a part of its work.
    IgnoredByAgent,
    /// They said so when the run began, and an agent may have changed that.
    WasIgnored,
    /// Its name or its first lines look like a password or a key.
    LooksSecret,
    /// openform does not follow links.
    Link,
    /// Such as a pipe or a device.
    NotAFile,
    /// Its name cannot be used on every system.
    BadName,
    /// An agent changed a file that only openform writes.
    OnlyOpenform,
    /// An agent wrote over a file of the user that it was not shown.
    NotShown,
    /// A folder with a Git repository of its own.
    OwnHistory,
    /// They said so until now, and the user has not agreed to anything else.
    IgnoredUntilNow,
    /// A `.gitignore` that lets in what was ignored, in the same case.
    ShowsMore,
    /// A copy that openform made of a file, and no record says of which.
    Unnamed,
    /// The same, when a record that cannot be read may say more of it.
    Unsure,
    /// A record of a result that cannot be read.
    Unread,
    /// An earlier attempt changed what another program obeys, and the user has not
    /// agreed to it.
    Obeyed,
    /// An agent chose what to buy. What it proposes is taken.
    Shopping,
}

impl Why {
    /// Whether it can become a part of the work after all.
    pub fn can_be_taken(self) -> bool {
        matches!(
            self,
            Self::LooksSecret | Self::WasIgnored | Self::IgnoredByAgent
        )
    }

    pub fn in_words(self) -> &'static str {
        match self {
            Self::Ignored => "Git ignores it.",
            Self::IgnoredByAgent => "The agent told git to ignore it.",
            Self::WasIgnored => "Git ignored it when the run began.",
            Self::IgnoredUntilNow => {
                "Git ignored it until now. To let it in, save a state yourself from here on."
            }
            Self::ShowsMore => {
                "It lets in what Git ignored until now. If you want that, save a state yourself from here on."
            }
            Self::LooksSecret => "It looks like a password or a key.",
            Self::Unnamed => "openform keeps it, and no record says what it is.",
            Self::Unsure => {
                "openform keeps it for a result, and a record that cannot be read may say that it is private."
            }
            Self::Unread => {
                "openform cannot read this record, so new files of results stay out until it is whole again."
            }
            Self::Link => "It is a link to somewhere else.",
            Self::NotAFile => "It is not an ordinary file.",
            Self::BadName => "Its name does not work on every system.",
            Self::OnlyOpenform => "Only openform writes there.",
            Self::NotShown => "The project has one that agents are not shown.",
            Self::OwnHistory => "It has a Git history of its own.",
            Self::Obeyed => "Another program obeys it, and you have not agreed to it.",
            Self::Shopping => {
                "The agent changed something in your shopping list that only you choose. openform took over what it proposes, and left your choices as they are."
            }
        }
    }
}

/// The ignore rules that hold above and beside a project's own `.gitignore`
/// files: those of the folders above it, `.git/info/exclude`, and the user's own.
pub struct Rules {
    root: PathBuf,
    /// The strongest first.
    outer: Vec<Gitignore>,
    /// Those of the project itself when the run began, by their folder. The deepest
    /// first.
    began: Vec<(String, Gitignore)>,
    /// Those that were read inside a project, by folder, with the text they are made of.
    /// Many of them take a second to make, and each file asks again.
    made: Mutex<HashMap<PathBuf, (String, Gitignore)>>,
}

/// Where a walk through the folders goes next, the last one first. It keeps a list of its
/// own, because folders can be deeper than the stack of a thread.
pub enum Step {
    Into(String),
    /// Out of a folder that has rules.
    Out,
}

/// The text of a `.gitignore`, and the folder that it is in.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct IgnoreFile {
    pub folder: String,
    pub text: String,
}

impl Rules {
    pub fn of(root: &Path) -> Self {
        let mut outer = Vec::new();
        for folder in root.ancestors() {
            if folder != root {
                outer.extend(read(folder, &folder.join(".gitignore")));
            }
            if folder.join(".git").exists() {
                // In a second worktree `.git` is a file, and says where to look.
                let git = match read_text(&folder.join(".git")) {
                    Ok(text) => shared_git(folder, &text),
                    Err(_) => Some(folder.join(".git")),
                };
                outer.extend(git.and_then(|git| read(folder, &git.join("info/exclude"))));
                let (own, _) = GitignoreBuilder::new(folder).build_global();
                outer.push(own);
                return Self {
                    root: root.to_owned(),
                    outer,
                    began: vec![],
                    made: Mutex::default(),
                };
            }
        }
        // Without a repository, the folders above it have no say.
        let (own, _) = GitignoreBuilder::new(root).build_global();
        Self {
            root: root.to_owned(),
            outer: vec![own],
            began: vec![],
            made: Mutex::default(),
        }
    }

    /// The same, and what the project ignored when the run began holds as well.
    /// Otherwise an agent could edit a `.gitignore`, and the next one would be shown
    /// what the user keeps to themselves.
    pub fn since(root: &Path, began: &[IgnoreFile]) -> Self {
        let mut all = Self::of(root);
        for file in began {
            let rules = all.made_of(&locate(root, &file.folder), &file.text);
            all.began.push((file.folder.clone(), rules));
        }
        all.began
            .sort_by_key(|(folder, _)| std::cmp::Reverse(folder.len()));
        all
    }

    /// Every `.gitignore` of the project as it is now.
    pub fn now(&self) -> Result<Vec<IgnoreFile>, ProjectError> {
        let mut found = Vec::new();
        let mut inner = vec![];
        let mut next = vec![Step::Into(String::new())];
        while let Some(step) = next.pop() {
            match step {
                Step::Into(path) => self.collect(&path, &mut inner, &mut found, &mut next)?,
                Step::Out => drop(inner.pop()),
            }
        }
        Ok(found)
    }

    fn collect(
        &self,
        path: &str,
        inner: &mut Vec<Gitignore>,
        found: &mut Vec<IgnoreFile>,
        next: &mut Vec<Step>,
    ) -> Result<(), ProjectError> {
        let here = locate(&self.root, path);
        if let Some(rules) = self.inside(&self.root, path) {
            let file = here.join(".gitignore");
            found.push(IgnoreFile {
                folder: path.into(),
                text: read_text(&file).unwrap_or_else(|_| ALL.into()),
            });
            inner.push(rules);
            next.push(Step::Out);
        }
        for entry in fs::read_dir(&here).at(&here)? {
            let entry = entry.at(&here)?;
            let name = entry.file_name();
            let Some(name) = name.to_str().filter(|n| !n.eq_ignore_ascii_case(".git")) else {
                continue;
            };
            if !entry.file_type().at(&here)?.is_dir() {
                continue;
            }
            let path = if path.is_empty() {
                name.to_owned()
            } else {
                format!("{path}/{name}")
            };
            if !self.ignores(&self.root, inner, &path, true) {
                next.push(Step::Into(path));
            }
        }
        Ok(())
    }

    /// Whether this was ignored when the run began.
    pub fn ignored_before(&self, path: &str, folder: bool) -> bool {
        let there = locate(&self.root, path);
        let own = self.began.iter().filter(|(folder, _)| {
            folder.is_empty()
                || path
                    .strip_prefix(folder.as_str())
                    .is_some_and(|rest| rest.starts_with('/'))
        });
        own.map(|(_, rules)| rules)
            .chain(&self.outer)
            .map(|rules| rules.matched(&there, folder))
            .find(|found| !found.is_none())
            .is_some_and(|found| found.is_ignore())
    }

    /// Whether the rules in an agent's copy hide something there that the user's own
    /// rules do not.
    pub fn by_the_agent(&self, root: &Path, path: &str, folder: bool) -> bool {
        root != self.root && !self.ignored_before(path, folder)
    }

    /// The rules in one folder that is being read. `path` is empty for the
    /// project itself.
    pub fn inside(&self, root: &Path, path: &str) -> Option<Gitignore> {
        let folder = if path.is_empty() {
            root.to_owned()
        } else {
            locate(root, path)
        };
        let found = folder.join(".gitignore");
        // A link could lead anywhere, and git does not follow it either.
        let plain = fs::symlink_metadata(&found).is_ok_and(|f| f.is_file());
        plain.then(|| {
            let text = read_text(&found).unwrap_or_else(|_| ALL.into());
            self.made_of(&folder, &text)
        })
    }

    /// The text is read each time, but the same one is not made into rules again.
    fn made_of(&self, folder: &Path, text: &str) -> Gitignore {
        let made = || self.made.lock().unwrap_or_else(PoisonError::into_inner);
        if let Some((of, rules)) = made().get(folder)
            && of == text
        {
            return rules.clone();
        }
        let rules = made_of(folder, text);
        made().insert(folder.to_owned(), (text.to_owned(), rules.clone()));
        rules
    }

    /// Asks about each folder on the way to a file, and then about the file, until there
    /// is an answer. None of them has to be there. `says` gets the rules so far, the
    /// outermost first, and whether it is a folder.
    pub fn on_the_way<T>(
        &self,
        root: &Path,
        path: &str,
        says: impl Fn(&[Gitignore], &str, bool) -> Option<T>,
    ) -> Option<T> {
        let mut inner = vec![];
        let ends = path.match_indices('/').map(|(end, _)| end);
        for end in ends.chain([path.len()]) {
            let here = &path[..end];
            let above = here.rsplit_once('/').map_or("", |(above, _)| above);
            inner.extend(self.inside(root, above));
            let said = says(&inner, here, end < path.len());
            if said.is_some() {
                return said;
            }
        }
        None
    }

    /// `inner` holds the rules of the folders on the way, the outermost first.
    pub fn ignores(&self, root: &Path, inner: &[Gitignore], path: &str, folder: bool) -> bool {
        let here = locate(root, path);
        for rules in inner.iter().rev() {
            let found = rules.matched(&here, folder);
            if !found.is_none() {
                return found.is_ignore();
            }
        }
        // The project may be a copy in another place, and its outer rules are not.
        let there = locate(&self.root, path);
        for rules in &self.outer {
            let found = rules.matched(&there, folder);
            if !found.is_none() {
                return found.is_ignore();
            }
        }
        false
    }
}

/// Whether a change to a `.gitignore` can make git, and the agents of the next run,
/// see what was ignored. Only new lines that ignore more are sure not to.
pub fn shows_more(before: &str, after: &str) -> bool {
    fn rules(text: &str) -> impl Iterator<Item = &str> {
        let lines = text.lines().map(str::trim_end);
        lines.filter(|l| !l.is_empty() && !l.starts_with('#'))
    }
    let mut old = rules(before).peekable();
    for line in rules(after) {
        if old.next_if_eq(&line).is_none() && line.starts_with('!') {
            return true;
        }
    }
    old.next().is_some()
}

/// What cannot be read may say to keep anything secret, so it counts as if it named all.
pub const ALL: &str = "*";
/// Far more than any `.gitignore` takes.
pub const MOST_RULES: u64 = 1 << 20;

fn read_text(path: &Path) -> io::Result<String> {
    let mut text = Vec::new();
    let file = files::open(path)?;
    file.take(MOST_RULES + 1).read_to_end(&mut text)?;
    if text.len() as u64 > MOST_RULES {
        return Err(io::Error::other("it is larger than 1 MB"));
    }
    Ok(String::from_utf8_lossy(&text).into_owned())
}

fn read(folder: &Path, file: &Path) -> Option<Gitignore> {
    if !file.is_file() {
        return None;
    }
    match read_text(file) {
        Ok(text) => Some(made_of(folder, &text)),
        // Those above the project can belong to somebody else, and Git goes without them.
        Err(e)
            if matches!(
                e.kind(),
                io::ErrorKind::NotFound | io::ErrorKind::PermissionDenied
            ) =>
        {
            None
        }
        Err(_) => Some(made_of(folder, ALL)),
    }
}

/// Rules that are too much to be used count as if they named all.
fn made_of(folder: &Path, text: &str) -> Gitignore {
    #[cfg(test)]
    MADE.set(MADE.get() + 1);
    let made = |text: &str| {
        let mut rules = GitignoreBuilder::new(folder);
        for line in text.lines() {
            // A line that makes no sense is passed over, as git does.
            let _ = rules.add_line(None, line);
        }
        rules.build()
    };
    let made = made(text).or_else(|_| made(ALL));
    made.unwrap_or_else(|_| Gitignore::empty())
}

#[cfg(test)]
thread_local! {
    /// How often text was made into rules.
    static MADE: std::cell::Cell<usize> = const { std::cell::Cell::new(0) };
}

/// Whether openform can obey such a `.gitignore`.
pub fn can_be_used(text: &str) -> bool {
    let mut rules = GitignoreBuilder::new("");
    for line in text.lines() {
        let _ = rules.add_line(None, line);
    }
    text.len() as u64 <= MOST_RULES && rules.build().is_ok()
}

/// Where a worktree keeps what it shares with the others.
fn shared_git(folder: &Path, text: &str) -> Option<PathBuf> {
    let own = folder.join(text.strip_prefix("gitdir:")?.trim());
    let shared = read_text(&own.join("commondir")).ok();
    Some(match shared {
        Some(shared) => own.join(shared.trim()),
        None => own,
    })
}

/// Whether a file probably holds a secret, by its name and by how it starts.
pub fn looks_secret(path: &str, at: &Path) -> Result<bool, ProjectError> {
    if matches!(name_says(path), Says::Secret) {
        return Ok(true);
    }
    let mut start = Vec::new();
    let file = files::open(at).at(at)?;
    file.take(LOOK + 1).read_to_end(&mut start).at(at)?;
    Ok(holds_secret(path, &start))
}

/// The same for a file whose beginning was read. It has to be longer than [`LOOK`], or
/// all there is.
pub fn holds_secret(path: &str, start: &[u8]) -> bool {
    let long = start.len() as u64 > LOOK;
    let text = || in_letters(&start[..start.len().min(LOOK as usize)]);
    match name_says(path) {
        Says::Secret => true,
        // A wrong guess costs one question, so only what is clear goes along.
        Says::Perhaps => {
            let ending = path.rsplit('.').next().unwrap_or_default();
            let clear = |text: String| holds_none(&text, &ending.to_ascii_lowercase());
            long || !text().is_some_and(clear)
        }
        Says::Nothing => text().is_some_and(|text| has_secret(&text)),
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Says {
    Secret,
    /// Code about secrets is named after them as well, so its contents decide.
    Perhaps,
    Nothing,
}

/// Code, where a value stands in quotes, or is a number.
const SOURCE: &[&str] = &[
    "ts", "tsx", "mts", "cts", "js", "jsx", "mjs", "cjs", "rs", "py", "go", "c", "h", "cc", "cpp",
    "cxx", "hpp", "hh", "ino", "java", "kt", "swift", "m", "cs", "rb", "php", "lua", "dart",
    "scala", "ex", "exs", "zig",
];
/// Where a value needs no quotes. Named after secrets, they say nothing clear.
const TEXT: &[&str] = &[
    "html", "css", "scss", "md", "mdx", "rst", "sql", "vue", "svelte", "sh", "ps1", "bat",
];

fn name_says(path: &str) -> Says {
    let lower = path.to_ascii_lowercase();
    let (folders, name) = lower.rsplit_once('/').unwrap_or(("", &lower));
    if folders
        .split('/')
        .any(|f| matches!(f, ".ssh" | ".aws" | ".gnupg" | ".azure" | ".kube"))
        || (folders.rsplit('/').next() == Some(".docker") && name == "config.json")
    {
        return Says::Secret;
    }
    let (stem, ending) = name.rsplit_once('.').unwrap_or((name, ""));
    let words = ["secret", "secrets", "credential", "credentials"];
    let named = words.iter().any(|word| {
        stem == *word
            || stem.ends_with(&format!("_{word}"))
            || stem.ends_with(&format!("-{word}"))
            || stem.ends_with(&format!(".{word}"))
    });
    let code = SOURCE.contains(&ending);
    if (code || TEXT.contains(&ending)) && !name.starts_with(".env") {
        // `arduino_secrets.h` and `credentials.ts`, but not `secrets_test.rs`.
        return match named {
            true if code => Says::Perhaps,
            true => Says::Secret,
            false => Says::Nothing,
        };
    }
    let example = ["example", "sample", "template", "dist"]
        .iter()
        .any(|word| name.split(['.', '-', '_']).any(|part| part == *word));
    if example {
        return Says::Nothing;
    }
    let secret = named
        || name.contains(".tfstate")
        || matches!(name, ".env" | ".envrc")
        || [".env.", ".env-", ".env_"]
            .iter()
            .any(|start| name.starts_with(start))
        || matches!(
            ending,
            "pem"
                | "key"
                | "p8"
                | "p12"
                | "pfx"
                | "jks"
                | "keystore"
                | "kdbx"
                | "ppk"
                | "tfvars"
                | "env"
        )
        || matches!(
            name,
            ".npmrc"
                | ".pypirc"
                | ".netrc"
                | "_netrc"
                | ".git-credentials"
                | ".pgpass"
                | ".htpasswd"
                | "auth.json"
                | "kubeconfig"
        )
        || ["id_rsa", "id_dsa", "id_ecdsa", "id_ed25519"].contains(&name)
        || (ending == "json"
            && (stem.starts_with("service-account") || stem.starts_with("service_account")));
    if secret { Says::Secret } else { Says::Nothing }
}

/// How much of a file is looked at. Secrets in a longer one are not found.
pub const LOOK: u64 = 256 * 1024;

/// How a file starts, when it is text.
fn in_letters(start: &[u8]) -> Option<String> {
    // Notepad and PowerShell write two bytes for each letter.
    let pairs = |from: fn([u8; 2]) -> u16| {
        let units: Vec<u16> = start.as_chunks().0.iter().map(|b| from(*b)).collect();
        Some(String::from_utf16_lossy(&units))
    };
    let zeros = |at: usize| {
        let all = start.iter().skip(at).step_by(2);
        all.filter(|b| **b == 0).count() * 4 > start.len()
    };
    if start.starts_with(&[0xff, 0xfe]) || zeros(1) && !zeros(0) {
        pairs(u16::from_le_bytes)
    } else if start.starts_with(&[0xfe, 0xff]) || zeros(0) && !zeros(1) {
        pairs(u16::from_be_bytes)
    } else if start.contains(&0) {
        None
    } else {
        Some(String::from_utf8_lossy(start).into_owned())
    }
}

/// Whether there is something in a text that looks like a key.
fn has_secret(text: &str) -> bool {
    text.lines()
        .any(|line| starts_key(line) || has_token(line) || !aws_secrets(line).is_empty())
}

fn starts_key(line: &str) -> bool {
    line.contains("-----BEGIN ") && line.contains("PRIVATE KEY-----")
}

/// Whether code that is named after secrets clearly holds none: no text in quotes, no
/// long number, and no comment that could give one away. Only what is understood
/// counts, because a wrong yes shows a secret, and a wrong no costs one question.
fn holds_none(text: &str, ending: &str) -> bool {
    // In these, a single quote is for one letter, or names a lifetime.
    let one_letter = [
        "rs", "go", "c", "h", "cc", "cpp", "cxx", "hpp", "hh", "ino", "java", "kt", "swift", "m",
        "cs", "scala", "zig",
    ]
    .contains(&ending);
    let quotes: &[char] = if one_letter {
        &['"', '`']
    } else {
        &['"', '\'', '`']
    };
    let marks: &[&str] = match ending {
        "py" | "rb" | "ex" | "exs" => &["#"],
        "php" => &["//", "#"],
        "lua" => &["--"],
        _ => &["//"],
    };
    // Text of many lines, each language in its own way.
    let long: &[&str] = match ending {
        "php" | "rb" => &["<<", "%q", "%w", "%Q", "%W", "=begin", "__END__"],
        "ex" | "exs" => &["~"],
        "lua" => &["[[", "[="],
        "zig" => &["\\\\"],
        _ => &[],
    };
    if has_secret(text) || long.iter().any(|start| text.contains(start)) {
        return false;
    }
    let mut inside = false;
    text.lines().all(|line| {
        let mut line = line.trim();
        if inside {
            let Some((said, after)) = line.split_once("*/") else {
                return says_nothing(line);
            };
            inside = false;
            return says_nothing(said) && after.is_empty();
        }
        if says_where(line) {
            return true;
        }
        let first = marks.iter().filter_map(|mark| line.find(mark)).min();
        if let Some(at) = first {
            if !says_nothing(&line[at..]) {
                return false;
            }
            line = &line[..at];
        }
        if let Some((code, said)) = line.split_once("/*") {
            line = code;
            let said = match said.split_once("*/") {
                Some((_, after)) if !after.is_empty() => return false,
                Some((said, _)) => said,
                None => {
                    inside = first.is_none();
                    said
                }
            };
            if !says_nothing(said) {
                return false;
            }
        }
        no_text(line, quotes) && !(one_letter && has_letters(line)) && no_number(line)
    })
}

/// Whether a comment is only words. A value that was put aside is more than that.
fn says_nothing(comment: &str) -> bool {
    let mut words = comment.split_whitespace();
    let mixed = |w: &str| {
        w.contains(|c: char| c.is_ascii_digit()) && w.contains(|c: char| c.is_ascii_alphabetic())
    };
    !comment.contains(['=', ':', '"', '`']) && !words.any(mixed) && no_number(comment)
}

/// Whether a line does nothing but say where other code is.
fn says_where(line: &str) -> bool {
    let line = line.trim_end_matches(';');
    let Some(at) = line.find(['"', '\'']) else {
        return false;
    };
    let (before, quoted) = line.split_at(at);
    let quote = &quoted[..1];
    let path = quoted[1..].strip_suffix(quote);
    let before = before.trim_end();
    let starts = |words: &[&str]| words.iter().any(|w| before.starts_with(w));
    path.is_some_and(|p| !p.contains(quote) && !p.contains(char::is_whitespace))
        && (matches!(before, "import" | "#include" | "#import" | "require")
            || (before.ends_with(" from") && starts(&["import ", "export ", "}"])))
}

/// Whether letters stand there one by one, as `'h', 'u'`.
fn has_letters(line: &str) -> bool {
    let all: Vec<char> = line.chars().collect();
    all.windows(3)
        .any(|w| w[0] == '\'' && (w[1] == '\\' || w[2] == '\''))
}

/// Whether every text in quotes is empty, only stands for a value, or names where the
/// value comes from.
fn no_text(line: &str, quotes: &[char]) -> bool {
    let mut rest = line;
    while let Some(at) = rest.find(quotes) {
        let (before, quoted) = rest.split_at(at);
        let quote = quoted.chars().next().unwrap_or_default();
        let Some((value, after)) = quoted[quote.len_utf8()..].split_once(quote) else {
            // It goes on in the next line.
            return false;
        };
        // Three of them begin a text of many lines.
        if value.is_empty() && after.starts_with(quote) {
            return false;
        }
        let looked_up = [
            "env[",
            "environ[",
            "env(",
            "getenv(",
            "env!(",
            "env.get(",
            "environ.get(",
            "var(",
            "require(",
        ];
        let before = before.trim_end().to_ascii_lowercase();
        let stands_for = value.starts_with('<') && value.ends_with('>');
        if !value.trim().is_empty()
            && !stands_for
            && !looked_up.iter().any(|call| before.ends_with(call))
        {
            return false;
        }
        rest = after;
    }
    true
}

/// A PIN, or a key that is written as a list of bytes, maybe one on each line.
fn no_number(line: &str) -> bool {
    let words = line.split(|c: char| !(c.is_alphanumeric() || c == '_'));
    let numbers: Vec<&str> = words
        .filter(|w| w.starts_with(|c: char| c.is_ascii_digit()))
        .collect();
    let alone = line.trim_end_matches(',');
    numbers.len() < 4 && numbers.iter().all(|w| w.len() < 4 && *w != alone)
}

/// Amazon's has no name of its own, only a length, so the words before it count.
fn aws_secrets(line: &str) -> Vec<Range<usize>> {
    let lower = line.to_ascii_lowercase();
    let Some(at) = lower
        .find("aws")
        .filter(|at| lower[*at..].contains("secret"))
    else {
        return vec![];
    };
    line[at..]
        .split(|c: char| !(c.is_ascii_alphanumeric() || c == '/' || c == '+'))
        .filter(|word| word.len() == 40)
        .map(|word| {
            let start = word.as_ptr() as usize - line.as_ptr() as usize;
            start..start + word.len()
        })
        .collect()
}

/// Tokens that say what they are, and how long the rest of each is at least.
const TOKENS: &[(&str, usize)] = &[
    ("sk-ant-", 24),
    ("sk-proj-", 24),
    ("sk-svcacct-", 24),
    ("sk-or-", 24),
    ("sk_live_", 20),
    ("rk_live_", 20),
    ("hf_", 30),
    ("ASIA", 16),
    ("xai-", 40),
    ("ghp_", 36),
    ("gho_", 36),
    ("ghs_", 36),
    ("github_pat_", 40),
    ("glpat-", 20),
    ("npm_", 36),
    ("xoxb-", 24),
    ("xoxp-", 24),
    ("AKIA", 16),
    ("AIza", 35),
];

fn has_token(line: &str) -> bool {
    !tokens(line).is_empty()
}

/// Where in a line there are tokens.
fn tokens(line: &str) -> Vec<Range<usize>> {
    let find = |start: &str, least: usize, more: &[u8]| -> Vec<Range<usize>> {
        line.match_indices(start)
            .filter_map(|(at, _)| {
                let before = line[..at].chars().next_back();
                let tail = &line.as_bytes()[at + start.len()..];
                let length = tail
                    .iter()
                    .take_while(|b| b.is_ascii_alphanumeric() || more.contains(b))
                    .count();
                (!before.is_some_and(|c| c.is_ascii_alphanumeric()) && length >= least)
                    .then(|| at..at + start.len() + length)
            })
            .collect()
    };
    // The oldest kind has nothing but its length, and `sk-` starts words too.
    let mut found = find("sk-", 32, b"");
    for (start, least) in TOKENS {
        found.extend(find(start, *least, b"-_"));
    }
    found
}

/// A text without what looks like a key, for somebody who must not have it.
pub fn hide_keys(text: &str) -> String {
    let mut inside = false;
    let mut lines = Vec::new();
    for line in text.split('\n') {
        let ends = line.contains("-----END ");
        if std::mem::take(&mut inside) {
            inside = !ends;
            continue;
        }
        if starts_key(line) {
            inside = !ends;
            lines.push(HIDDEN.to_owned());
            continue;
        }
        let mut spans = tokens(line);
        spans.extend(aws_secrets(line));
        spans.sort_by_key(|span| span.start);
        let (mut out, mut to) = (String::new(), 0);
        for span in spans {
            if span.start >= to {
                out += &line[to..span.start];
                out += HIDDEN;
            }
            to = to.max(span.end);
        }
        out += &line[to..];
        lines.push(out);
    }
    lines.join("\n")
}

const HIDDEN: &str = "[hidden]";

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn knows_a_secret_by_its_name() {
        for name in [
            ".env",
            "server/.env.production",
            ".env-production",
            ".envrc",
            "deploy.pem",
            "AuthKey_1.p8",
            "keys/id_ed25519",
            ".npmrc",
            "secrets.yaml",
            ".aws/config",
            "home/.docker/config.json",
            "infra/terraform.tfvars",
            "Service-Account-7.json",
            "service_account.json",
        ] {
            assert_eq!(name_says(name), Says::Secret, "{name}");
        }
        for name in ["firmware/arduino_secrets.h", "src/credentials.ts"] {
            assert_eq!(name_says(name), Says::Perhaps, "{name}");
        }
        for name in [
            ".env.example",
            "environment.ts",
            "monkey.rs",
            "keyboard.key.ts",
            "secrets_test.rs",
            "src/secretary.md",
            "parts/base.json",
            "docker/config.json",
        ] {
            assert_eq!(name_says(name), Says::Nothing, "{name}");
        }
    }

    #[test]
    fn code_about_secrets_is_code_only_when_it_clearly_holds_none() {
        for (ending, code) in [
            ("ts", "import { Token } from \"./token\";"),
            ("ts", "export const load = (key: string) => read(key);"),
            (
                "h",
                "#pragma once\n#include \"wifi.h\"\n#define SECRET_SSID \"\"",
            ),
            ("ts", "const secret = process.env[\"SECRET\"];"),
            ("ts", "const o = { password: \"<your password>\" };"),
            (
                "py",
                "import os\n# Where it comes from.\nTOKEN = os.environ['TOKEN']",
            ),
            (
                "rs",
                "pub fn key<'a>(all: &'a Keys) -> &'a Key { all.first() }",
            ),
            (
                "ts",
                "import a from './a';\nexport { b } from \"@b/c\"\nimport './d';",
            ),
            ("ts", "import {\n  a, // The first one.\n} from './a';"),
            (
                "ts",
                "/**\n * Reads them from the system's own store.\n */\nload();",
            ),
            ("c", "int n = 100; /* tries */\nfoo(n);"),
            ("rs", "fn a<'a, 'b>(x: &'a str, y: &'b str) {}"),
        ] {
            assert!(holds_none(code, ending), "{code}");
        }
        for (ending, code) in [
            ("h", "#define SECRET_PASS \"hunter2\""),
            ("h", "#define SECRET_PASS \"correct horse battery\""),
            ("h", "#define SECRET_PASS \"pa$$word\""),
            ("h", "const uint8_t KEY[] = {0x2b, 0x7e, 0x15, 0x16};"),
            ("h", "#define PIN 4711"),
            ("h", "// #define SECRET_PASS = hunter2"),
            ("ts", "const password = 'hunter2';"),
            ("ts", "  apiKey: \"0123456789\","),
            ("ts", "const all = [\n  \"hunter2\",\n];"),
            ("ts", "const pem = `\nabc\n`;"),
            ("py", "LOGIN = {'user': 'me', 'password': 'hunter2'}"),
            ("py", "KEY = \"\"\"\nabc\n\"\"\""),
            ("php", "define('DB_PASSWORD', 'hunter2');"),
            (
                "ts",
                "export const TOKEN = 'hunter2'; // from the dashboard",
            ),
            ("ts", "export const TOKEN = load(); // hunter2"),
            ("ts", "import a from './a'; const b = 'hunter2'"),
            ("ts", "import a from 'correct horse battery';"),
            ("ts", "/*\nwifi: hunter\n*/"),
            ("ts", "/*\nabc\n*/ const w = \"hunter\";"),
            ("py", "from os import environ; PASSWORD = 'hunter2'"),
            ("py", "import os; PASSWORD = 'hunter2'"),
            ("py", "#PASSWORD=hunter"),
            ("js", "require('dotenv').config({ password: 'hunter2' })"),
            ("h", "/* wifi */ const char* w = \"hunter2\";"),
            ("h", "*w = \"hunter2\";"),
            ("h", "# define W \"hunter2\""),
            ("h", "const char W[] = {'h','u','n','t','e','r'};"),
            ("h", "const char W[] = {\n'h',\n'\\x75'};"),
            ("h", "const char W[] = {104, 117, 110, 116};"),
            ("h", "const char W[] = {\n104,\n117,\n};"),
            ("php", "$w = <<<EOT\nhunter\nEOT;"),
            ("lua", "w = [[hunter]]"),
        ] {
            assert!(!holds_none(code, ending), "{code}");
        }
        for name in [
            "docs/secrets.md",
            "secrets.sh",
            "secrets.ps1",
            "secrets.bat",
        ] {
            assert_eq!(name_says(name), Says::Secret, "{name}");
        }
        assert_eq!(name_says("infra/terraform.tfstate.backup"), Says::Secret);
    }

    #[test]
    fn a_rule_that_shows_more_is_known() {
        for (before, after, more) in [
            ("", "build/\n", false),
            ("", "!x\n", true),
            ("a\nb\n", "a\r\n\n# why\nc\nb\n", false),
            ("a\nb\n", "b\na\n", true),
            ("a\nb\n", "a\n", true),
            ("a\n", "", true),
            ("a\n!b\n", "a\n!b\nc\n", false),
            ("a\n!b\n", "a\n!b\n!c\n", true),
            ("# why\n", "", false),
        ] {
            assert_eq!(shows_more(before, after), more, "{before:?} {after:?}");
        }
    }

    #[test]
    fn rules_are_made_once_and_again_when_they_change() {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path();
        let write = |text| fs::write(root.join(".gitignore"), text).unwrap();
        write("a\n");
        let began = IgnoreFile {
            folder: String::new(),
            text: "a\n".into(),
        };
        let rules = Rules::since(root, &[began]);
        let before = MADE.get();
        let hides = |path: &str| {
            let says = |inner: &[Gitignore], path: &str, is_folder| {
                rules.ignores(root, inner, path, is_folder).then_some(())
            };
            rules.on_the_way(root, path, says).is_some()
        };
        for n in 0..50 {
            assert!(!hides(&format!("one/two/{n}")));
        }
        assert!(hides("a") && !hides("b"));
        assert_eq!(MADE.get(), before);
        write("b\n");
        assert!(!hides("a") && hides("b"));
        assert_eq!(MADE.get(), before + 1);
    }

    #[test]
    fn rules_that_cannot_be_used_ignore_everything() {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path();
        let many: String = (0..4000)
            .map(|n| format!("zz{n}{}q\n", "?".repeat(60)))
            .collect();
        assert!(!can_be_used(&many));
        assert!(
            made_of(root, &many)
                .matched(root.join("x"), false)
                .is_ignore()
        );
        // One that is too long to be read is kept as if it said so, for those who begin.
        let long = "#".repeat(MOST_RULES as usize + 1);
        fs::write(root.join(".gitignore"), long).unwrap();
        let now = Rules::of(root).now().unwrap();
        let all = [(String::new(), ALL.to_owned())];
        assert_eq!(
            now.into_iter()
                .map(|f| (f.folder, f.text))
                .collect::<Vec<_>>(),
            all
        );
    }

    #[test]
    fn what_a_file_holds_counts_in_every_encoding() {
        let temp = tempfile::tempdir().unwrap();
        let file = temp.path().join("notes.txt");
        let text = format!("token {}{}", "ghp_", "a1".repeat(18));
        let units = || text.encode_utf16();
        for bytes in [
            units().flat_map(u16::to_le_bytes).collect::<Vec<u8>>(),
            units().flat_map(u16::to_be_bytes).collect(),
            [0xff, 0xfe]
                .into_iter()
                .chain(units().flat_map(u16::to_le_bytes))
                .collect(),
        ] {
            fs::write(&file, bytes).unwrap();
            assert!(looks_secret("notes.txt", &file).unwrap());
        }
        // Arduino's own place for a password, which is code by its ending.
        for (text, secret) in [
            ("#define SECRET_PASS \"hunter2\"\n", true),
            ("#define SECRET_PASS \"\"\n", false),
        ] {
            fs::write(&file, text).unwrap();
            assert_eq!(looks_secret("arduino_secrets.h", &file).unwrap(), secret);
        }
        // Clear as far as it is looked at, and nobody knows what comes after.
        for (more, secret) in [(0, false), (1, true)] {
            fs::write(&file, "\n".repeat(LOOK as usize + more)).unwrap();
            assert_eq!(looks_secret("arduino_secrets.h", &file).unwrap(), secret);
        }
        // The name alone is enough.
        fs::write(&file, "nothing").unwrap();
        assert!(looks_secret("firmware/.env", &file).unwrap());
        fs::write(&file, [0, 1, 2, 3, 0, 0]).unwrap();
        assert!(!looks_secret("notes.txt", &file).unwrap());
    }

    #[test]
    fn knows_a_token_by_its_shape() {
        // Joined here, so that no scanner takes this file for a leak.
        let made_up = format!("{}{}", "ghp_", "a1".repeat(18));
        assert!(has_token(&format!("token = \"{made_up}\"")));
        for (start, rest) in [
            ("sk_live_", 24),
            ("sk-", 48),
            ("sk-svcacct-", 40),
            ("hf_", 34),
            ("ASIA", 16),
        ] {
            assert!(
                has_token(&format!("{start}{}", "X".repeat(rest))),
                "{start}"
            );
        }
        assert!(!has_token(
            ".sk-fading-circle-with-many-dots-in-it-and-more"
        ));
        let amazon = "Ab1/".repeat(10);
        assert_eq!(
            aws_secrets(&format!("aws_secret_access_key = {amazon}")),
            std::slice::from_ref(&(24..64))
        );
        assert!(aws_secrets(&format!("sha1 = {amazon}")).is_empty());
        assert!(!has_token("ghp_ is how such a token starts"));
        assert!(!has_token(&format!("x{made_up}")));
        assert!(!has_token(
            "see the task-ant-hill-with-a-very-long-name-indeed"
        ));
    }
}
