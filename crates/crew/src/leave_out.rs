//! What an agent does not get to see: what the user's git ignores, and files that
//! probably hold a secret.
//!
//! A guess by name and content cannot find every secret. It is one layer, and
//! the user is shown what was left out.

use std::fs::{self, File};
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
}

impl Why {
    pub fn in_words(self) -> &'static str {
        match self {
            Self::Ignored => "Git ignores it.",
            Self::LooksSecret => "It looks like a password or a key.",
            Self::Link => "It is a link to somewhere else.",
            Self::NotAFile => "It is not an ordinary file.",
            Self::BadName => "Its name does not work on every system.",
            Self::OnlyOpenform => "Only openform writes there.",
        }
    }
}

/// The ignore rules that hold above and beside a project's own `.gitignore`
/// files: those of the folders above it, `.git/info/exclude`, and the user's own.
pub struct Rules {
    root: PathBuf,
    /// The strongest first.
    outer: Vec<Gitignore>,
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
                let git = match fs::read_to_string(folder.join(".git")) {
                    Ok(text) => shared_git(folder, &text),
                    Err(_) => Some(folder.join(".git")),
                };
                outer.extend(git.and_then(|git| read(folder, &git.join("info/exclude"))));
                let (own, _) = GitignoreBuilder::new(folder).build_global();
                outer.push(own);
                return Self {
                    root: root.to_owned(),
                    outer,
                };
            }
        }
        // Without a repository, the folders above it have no say.
        let (own, _) = GitignoreBuilder::new(root).build_global();
        Self {
            root: root.to_owned(),
            outer: vec![own],
        }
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

fn read(folder: &Path, file: &Path) -> Option<Gitignore> {
    if !file.is_file() {
        return None;
    }
    let mut rules = GitignoreBuilder::new(folder);
    // A line that makes no sense is passed over, as git does.
    let _ = rules.add(file);
    rules.build().ok()
}

/// Where a worktree keeps what it shares with the others.
fn shared_git(folder: &Path, text: &str) -> Option<PathBuf> {
    let own = folder.join(text.strip_prefix("gitdir:")?.trim());
    let shared = fs::read_to_string(own.join("commondir")).ok();
    Some(match shared {
        Some(shared) => own.join(shared.trim()),
        None => own,
    })
}

/// Whether a file's name says that it holds a secret.
pub fn secret_name(path: &str) -> bool {
    let lower = path.to_ascii_lowercase();
    let (folders, name) = lower.rsplit_once('/').unwrap_or(("", &lower));
    if folders
        .split('/')
        .any(|f| matches!(f, ".ssh" | ".aws" | ".gnupg" | ".azure" | ".kube"))
    {
        return true;
    }
    let (stem, ending) = name.rsplit_once('.').unwrap_or((name, ""));
    let example = ["example", "sample", "template", "dist"]
        .iter()
        .any(|word| name.split(['.', '-', '_']).any(|part| part == *word));
    if example {
        return false;
    }
    name == ".env"
        || name.starts_with(".env.")
        || matches!(
            ending,
            "pem" | "key" | "p12" | "pfx" | "jks" | "keystore" | "kdbx" | "ppk" | "tfstate" | "env"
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
                | "credentials"
                | "auth.json"
                | "kubeconfig"
        )
        || ["id_rsa", "id_dsa", "id_ecdsa", "id_ed25519"].contains(&name)
        // `arduino_secrets.h` and `secrets.yaml`, but not `secrets_test.rs`.
        || ["secret", "secrets", "credentials"]
            .iter()
            .any(|word| stem == *word || stem.ends_with(&format!("_{word}")) || stem.ends_with(&format!("-{word}")))
        || (ending == "json" && stem.starts_with("service-account"))
}

/// How much of a file is looked at. Secrets in a longer one are not found.
const LOOK: u64 = 256 * 1024;

/// Whether a file starts with something that looks like a key.
pub fn secret_inside(path: &Path) -> Result<bool, CrewError> {
    let mut start = Vec::new();
    File::open(path)
        .at(path)?
        .take(LOOK)
        .read_to_end(&mut start)
        .at(path)?;
    if start.contains(&0) {
        return Ok(false);
    }
    let text = String::from_utf8_lossy(&start);
    Ok(text.lines().any(|line| {
        (line.contains("-----BEGIN ") && line.contains("PRIVATE KEY-----")) || has_token(line)
    }))
}

/// Tokens that say what they are, and how long the rest of each is at least.
const TOKENS: &[(&str, usize)] = &[
    ("sk-ant-", 24),
    ("sk-proj-", 24),
    ("sk-or-", 24),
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
    TOKENS.iter().any(|(start, rest)| {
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
            "deploy.pem",
            "keys/id_ed25519",
            ".npmrc",
            "firmware/arduino_secrets.h",
            "secrets.yaml",
            ".aws/config",
            "Service-Account-7.json",
        ] {
            assert!(secret_name(name), "{name}");
        }
        for name in [
            ".env.example",
            "environment.ts",
            "monkey.rs",
            "keyboard.key.ts",
            "secrets_test.rs",
            "src/secretary.md",
            "parts/base.json",
        ] {
            assert!(!secret_name(name), "{name}");
        }
    }

    #[test]
    fn knows_a_token_by_its_shape() {
        // Joined here, so that no scanner takes this file for a leak.
        let made_up = format!("{}{}", "ghp_", "a1".repeat(18));
        assert!(has_token(&format!("token = \"{made_up}\"")));
        assert!(!has_token("ghp_ is how such a token starts"));
        assert!(!has_token(&format!("x{made_up}")));
        assert!(!has_token(
            "see the task-ant-hill-with-a-very-long-name-indeed"
        ));
    }
}
