//! What an agent does not get to see: what the user's git ignores, and files that
//! probably hold a secret.
//!
//! A guess by name and content cannot find every secret. It is one layer, and
//! the user is shown what was left out.

use std::fs;
use std::io::Read as _;
use std::path::{Path, PathBuf};

use ignore::gitignore::{Gitignore, GitignoreBuilder};
use serde::{Deserialize, Serialize};

use crate::error::{At as _, CrewError};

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
    /// An earlier attempt changed what another program obeys, and the user has not
    /// agreed to it.
    Obeyed,
}

impl Why {
    pub fn in_words(self) -> &'static str {
        match self {
            Self::Ignored => "Git ignores it.",
            Self::IgnoredByAgent => "The agent told git to ignore it.",
            Self::WasIgnored => "Git ignored it when the run began.",
            Self::LooksSecret => "It looks like a password or a key.",
            Self::Link => "It is a link to somewhere else.",
            Self::NotAFile => "It is not an ordinary file.",
            Self::BadName => "Its name does not work on every system.",
            Self::OnlyOpenform => "Only openform writes there.",
            Self::NotShown => "The project has one that agents are not shown.",
            Self::Obeyed => "Another program obeys it, and you have not agreed to it.",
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
                let git = match crate::disk::read_text(&folder.join(".git")) {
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
                };
            }
        }
        // Without a repository, the folders above it have no say.
        let (own, _) = GitignoreBuilder::new(root).build_global();
        Self {
            root: root.to_owned(),
            outer: vec![own],
            began: vec![],
        }
    }

    /// The same, and what the project ignored when the run began holds as well.
    /// Otherwise an agent could edit a `.gitignore`, and the next one would be shown
    /// what the user keeps to themselves.
    pub fn since(root: &Path, began: &[IgnoreFile]) -> Self {
        let mut all = Self::of(root);
        for file in began {
            let mut rules = GitignoreBuilder::new(crate::disk::locate(root, &file.folder));
            for line in file.text.lines() {
                let _ = rules.add_line(None, line);
            }
            if let Ok(rules) = rules.build() {
                all.began.push((file.folder.clone(), rules));
            }
        }
        all.began
            .sort_by_key(|(folder, _)| std::cmp::Reverse(folder.len()));
        all
    }

    /// Every `.gitignore` of the project as it is now.
    pub fn now(&self) -> Result<Vec<IgnoreFile>, CrewError> {
        let mut found = Vec::new();
        self.collect("", &mut vec![], &mut found)?;
        Ok(found)
    }

    fn collect(
        &self,
        path: &str,
        inner: &mut Vec<Gitignore>,
        found: &mut Vec<IgnoreFile>,
    ) -> Result<(), CrewError> {
        let here = crate::disk::locate(&self.root, path);
        let rules = Self::inside(&self.root, path);
        let deeper = rules.is_some();
        if deeper {
            let file = here.join(".gitignore");
            found.push(IgnoreFile {
                folder: path.into(),
                text: crate::disk::read_text(&file).unwrap_or_default(),
            });
        }
        inner.extend(rules);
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
                self.collect(&path, inner, found)?;
            }
        }
        if deeper {
            inner.pop();
        }
        Ok(())
    }

    /// Whether this was ignored when the run began.
    pub fn ignored_before(&self, path: &str, folder: bool) -> bool {
        let there = crate::disk::locate(&self.root, path);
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
    pub fn inside(root: &Path, path: &str) -> Option<Gitignore> {
        let folder = if path.is_empty() {
            root.to_owned()
        } else {
            crate::disk::locate(root, path)
        };
        let found = folder.join(".gitignore");
        // A link could lead anywhere, and git does not follow it either.
        let plain = fs::symlink_metadata(&found).is_ok_and(|f| f.is_file());
        plain.then(|| read(&folder, &found)).flatten()
    }

    /// `inner` holds the rules of the folders on the way, the outermost first.
    pub fn ignores(&self, root: &Path, inner: &[Gitignore], path: &str, folder: bool) -> bool {
        let here = crate::disk::locate(root, path);
        for rules in inner.iter().rev() {
            let found = rules.matched(&here, folder);
            if !found.is_none() {
                return found.is_ignore();
            }
        }
        // The project may be a copy in another place, and its outer rules are not.
        let there = crate::disk::locate(&self.root, path);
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

fn read(folder: &Path, file: &Path) -> Option<Gitignore> {
    if !file.is_file() {
        return None;
    }
    let mut rules = GitignoreBuilder::new(folder);
    for line in crate::disk::read_text(file).ok()?.lines() {
        // A line that makes no sense is passed over, as git does.
        let _ = rules.add_line(None, line);
    }
    rules.build().ok()
}

/// Where a worktree keeps what it shares with the others.
fn shared_git(folder: &Path, text: &str) -> Option<PathBuf> {
    let own = folder.join(text.strip_prefix("gitdir:")?.trim());
    let shared = crate::disk::read_text(&own.join("commondir")).ok();
    Some(match shared {
        Some(shared) => own.join(shared.trim()),
        None => own,
    })
}

/// Whether a file probably holds a secret, by its name and by how it starts.
pub fn looks_secret(path: &str, at: &Path) -> Result<bool, CrewError> {
    Ok(match name_says(path) {
        Says::Secret => true,
        // A wrong guess costs one question, so only what is clear goes along.
        Says::Perhaps => {
            let long = fs::metadata(at).at(at)?.len() > LOOK;
            let ending = path.rsplit('.').next().unwrap_or_default();
            let clear = |text: String| holds_none(&text, &ending.to_ascii_lowercase());
            long || !start(at)?.is_some_and(clear)
        }
        Says::Nothing => start(at)?.is_some_and(|text| has_secret(&text)),
    })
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
    "ts", "tsx", "mts", "cts", "js", "jsx", "mjs", "cjs", "vue", "svelte", "rs", "py", "go", "c",
    "h", "cc", "cpp", "cxx", "hpp", "hh", "ino", "java", "kt", "swift", "m", "cs", "rb", "php",
    "lua", "dart", "scala", "ex", "exs", "zig",
];
/// Where a value needs no quotes.
const SCRIPT: &[&str] = &["sh", "ps1", "bat"];
/// Text that people write by hand. Named after secrets, it says nothing clear.
const TEXT: &[&str] = &["html", "css", "scss", "md", "mdx", "rst", "sql"];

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
    let code = SOURCE.contains(&ending) || SCRIPT.contains(&ending);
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
const LOOK: u64 = 256 * 1024;

/// How a file starts, when it is text.
fn start(path: &Path) -> Result<Option<String>, CrewError> {
    let mut start = Vec::new();
    crate::disk::open(path)
        .at(path)?
        .take(LOOK)
        .read_to_end(&mut start)
        .at(path)?;
    // Notepad and PowerShell write two bytes for each letter.
    let pairs = |from: fn([u8; 2]) -> u16| {
        let units: Vec<u16> = start.as_chunks().0.iter().map(|b| from(*b)).collect();
        Some(String::from_utf16_lossy(&units))
    };
    let zeros = |at: usize| {
        let all = start.iter().skip(at).step_by(2);
        all.filter(|b| **b == 0).count() * 4 > start.len()
    };
    Ok(
        if start.starts_with(&[0xff, 0xfe]) || zeros(1) && !zeros(0) {
            pairs(u16::from_le_bytes)
        } else if start.starts_with(&[0xfe, 0xff]) || zeros(0) && !zeros(1) {
            pairs(u16::from_be_bytes)
        } else if start.contains(&0) {
            None
        } else {
            Some(String::from_utf8_lossy(&start).into_owned())
        },
    )
}

/// Whether there is something in a text that looks like a key.
fn has_secret(text: &str) -> bool {
    text.lines().any(|line| {
        (line.contains("-----BEGIN ") && line.contains("PRIVATE KEY-----"))
            || has_token(line)
            || has_aws_secret(line)
    })
}

/// Whether code that is named after secrets clearly holds none: no text in quotes, no
/// long number, and in a script no value at all.
fn holds_none(text: &str, ending: &str) -> bool {
    // In these, a single quote is for one letter, or names a lifetime.
    let one_letter = [
        "rs", "go", "c", "h", "cc", "cpp", "cxx", "hpp", "hh", "ino", "java", "kt", "swift", "m",
        "cs", "scala", "zig",
    ];
    let quotes: &[char] = if one_letter.contains(&ending) {
        &['"', '`']
    } else {
        &['"', '\'', '`']
    };
    let script = SCRIPT.contains(&ending);
    !has_secret(text)
        && text.lines().all(|line| {
            let line = line.trim();
            let lower = line.to_ascii_lowercase();
            let starts = |words: &[&str]| words.iter().any(|w| lower.starts_with(w));
            if starts(&["//", "/*", "*", "# ", "#!", "--", "rem ", "::"]) || lower == "#" {
                // Unless it is a value that was put aside.
                return !(names_one(&lower) && lower.contains(['=', ':']));
            }
            // These say where other code is.
            let elsewhere = starts(&["import ", "from ", "use ", "#include", "#import", "require"])
                || (starts(&["export ", "}"]) && lower.contains(" from "));
            let sets = script && line.contains('=');
            elsewhere
                || ((sets || no_text(line, quotes))
                    && no_number(line)
                    && !(script && gives_a_value(line)))
        })
}

fn names_one(lower: &str) -> bool {
    [
        "pass", "pwd", "secret", "token", "key", "pin", "auth", "cred",
    ]
    .iter()
    .any(|word| lower.contains(word))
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

/// A PIN, or a key that is written as a list of bytes.
fn no_number(line: &str) -> bool {
    let mut words = line.split(|c: char| !(c.is_alphanumeric() || c == '_'));
    let long = |w: &str| w.len() >= 4 && w.chars().all(|c| c.is_ascii_digit() || c == '_');
    !words.any(long) && line.matches("0x").count() < 4
}

/// Whether a line of a script sets something to more than another variable.
fn gives_a_value(line: &str) -> bool {
    let Some((_, value)) = line.split_once('=') else {
        // Such as `setx NAME value`.
        return names_one(&line.to_ascii_lowercase());
    };
    let value = value.trim().trim_matches(['"', '\'']);
    let another = value.strip_prefix('$').is_some_and(|name| {
        let name = name.trim_start_matches('{').trim_end_matches('}');
        name.chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '_' || c == ':')
    });
    !value.is_empty() && !another
}

/// Amazon's has no name of its own, only a length, so the words before it count.
fn has_aws_secret(line: &str) -> bool {
    let lower = line.to_ascii_lowercase();
    lower.find("aws").is_some_and(|at| {
        lower[at..].contains("secret")
            && line[at..]
                .split(|c: char| !(c.is_ascii_alphanumeric() || c == '/' || c == '+'))
                .any(|word| word.len() == 40)
    })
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
    // The oldest kind has nothing but its length, and `sk-` starts words too.
    let old = line.match_indices("sk-").any(|(at, start)| {
        let before = line[..at].chars().next_back();
        let tail = &line.as_bytes()[at + start.len()..];
        let length = tail.iter().take_while(|b| b.is_ascii_alphanumeric());
        !before.is_some_and(|c| c.is_ascii_alphanumeric()) && length.count() >= 32
    });
    old || TOKENS.iter().any(|(start, rest)| {
        line.match_indices(start).any(|(at, _)| {
            let before = line[..at].chars().next_back();
            let tail = &line.as_bytes()[at + start.len()..];
            let length = tail
                .iter()
                .take_while(|b| b.is_ascii_alphanumeric() || **b == b'-' || **b == b'_')
                .count();
            !before.is_some_and(|c| c.is_ascii_alphanumeric()) && length >= *rest
        })
    })
}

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
            ("sh", "#!/bin/sh\nset -e\nexport A=$B\nT=\"${C}\"\nN="),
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
            ("sh", "export DB_PASSWORD=hunter2"),
            ("sh", "export DB_PASSWORD=$abc!x"),
            ("bat", "setx DB_PASSWORD hunter2"),
        ] {
            assert!(!holds_none(code, ending), "{code}");
        }
        assert_eq!(name_says("docs/secrets.md"), Says::Secret);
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
        assert!(has_aws_secret(&format!("aws_secret_access_key = {amazon}")));
        assert!(!has_aws_secret(&format!("sha1 = {amazon}")));
        assert!(!has_token("ghp_ is how such a token starts"));
        assert!(!has_token(&format!("x{made_up}")));
        assert!(!has_token(
            "see the task-ant-hill-with-a-very-long-name-indeed"
        ));
    }
}
