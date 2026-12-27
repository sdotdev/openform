//! One thing that openform wants to do, and how the user is shown it.

use std::fmt::Write as _;
use std::path::{Path, PathBuf};
use std::sync::Arc;

use openform_contracts::kinds::{Action, ApprovalDetails, ExactCommand, ExactProgram};
use openform_processes::{Environment, Program};

use crate::folder::Folder;

/// Something that needs the user's yes. What cannot be shown whole cannot be
/// judged, so the gate refuses it without asking.
#[derive(Debug)]
pub struct Wanted {
    pub(crate) title: String,
    pub(crate) reason: Option<String>,
    pub(crate) what: Result<What, String>,
}

#[derive(Debug, Clone)]
pub(crate) struct What {
    pub action: Action,
    /// What the action does not say by itself, such as a missing sandbox.
    pub terms: Vec<String>,
    /// For `install` only: where the programs come from.
    pub hosts: Vec<String>,
    /// For each command, what the action does not say of it.
    pub behind: Vec<Behind>,
    pub folders: Vec<Arc<Folder>>,
}

/// What a command really runs. It may hold a key, so it is only compared, and its
/// values never reach the history or the screen.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct Behind {
    /// Where the program is, behind any links.
    pub real: PathBuf,
    pub environment: Environment,
}

impl What {
    fn only(action: Action) -> Self {
        Self {
            action,
            terms: vec![],
            hosts: vec![],
            behind: vec![],
            folders: vec![],
        }
    }
}

impl Wanted {
    fn new(title: &str, what: Result<What, String>) -> Self {
        Self {
            title: plain(title),
            reason: None,
            what,
        }
    }

    /// Why openform wants it, for the user to read.
    #[must_use]
    pub fn because(mut self, reason: &str) -> Self {
        self.reason = Some(plain(reason));
        self
    }

    /// Something else the user must know before saying yes.
    #[must_use]
    pub(crate) fn on_terms(mut self, terms: Vec<String>) -> Self {
        if let Ok(what) = &mut self.what {
            what.terms.extend(terms.iter().map(|t| plain(t)));
        }
        self
    }

    pub fn run(title: &str, program: &Program) -> Self {
        let what = exact(program).map(|(command, behind)| {
            let mut what = What::only(Action::RunCommand {
                commands: vec![command],
            });
            if behind.real != program.path {
                what.terms.push(format!(
                    "{} is a link to {}",
                    plain(&program.path.to_string_lossy()),
                    plain(&behind.real.to_string_lossy())
                ));
            }
            let added = program.environment.added();
            if !added.is_empty() {
                let names: Vec<_> = added.iter().map(|n| plain(&n.to_string_lossy())).collect();
                what.terms
                    .push(format!("It is given its own {}", names.join(", ")));
            }
            what.behind.push(behind);
            what
        });
        Self::new(title, what)
    }

    /// To write anywhere inside these folders. They must exist already.
    pub fn write(title: &str, folders: &[&Path]) -> Self {
        let open = || {
            let mut names = vec![];
            let mut opened = vec![];
            for folder in some(folders, "folder")? {
                let folder = Folder::open(folder).map_err(|e| e.to_string())?;
                names.push(text(folder.path())?);
                opened.push(Arc::new(folder));
            }
            let mut what = What::only(Action::WriteFiles { folders: names });
            what.folders = opened;
            Ok(what)
        };
        Self::new(title, open())
    }

    pub fn network(title: &str, hosts: &[&str]) -> Self {
        let what = checked_hosts(hosts).map(|hosts| What::only(Action::UseNetwork { hosts }));
        Self::new(title, what)
    }

    /// Such as a serial port, with the board's own number.
    pub fn device(title: &str, devices: &[&str]) -> Self {
        let what = || {
            let devices = some(devices, "device")?
                .iter()
                .map(|d| visible(d))
                .collect::<Result<_, _>>()?;
            Ok(What::only(Action::UseDevice { devices }))
        };
        Self::new(title, what())
    }

    /// To fetch these programs from these hosts, and to run them later.
    pub fn install(title: &str, programs: &[ExactProgram], hosts: &[&str]) -> Self {
        let what = || {
            for program in some(programs, "program")? {
                visible(&program.name)?;
                visible(&program.version)?;
                let sha = &program.sha256;
                if sha.len() != 64 || !sha.bytes().all(|b| b.is_ascii_hexdigit()) {
                    return Err(format!("{} has no usable SHA-256", program.name));
                }
            }
            let mut what = What::only(Action::Install {
                programs: programs.to_vec(),
            });
            what.hosts = checked_hosts(hosts)?;
            Ok(what)
        };
        Self::new(title, what())
    }

    pub(crate) fn details(&self) -> ApprovalDetails {
        let mut details = ApprovalDetails {
            reason: self.reason.clone(),
            ..Default::default()
        };
        let Ok(what) = &self.what else {
            return details;
        };
        let mut access = what.terms.clone();
        match &what.action {
            Action::RunCommand { commands } => {
                let lines: Vec<_> = commands.iter().map(shown).collect();
                details.command = Some(lines.join("\n"));
                details.folder = commands.first().map(|c| c.folder.clone());
            }
            Action::WriteFiles { folders } => {
                access.extend(folders.iter().map(|f| format!("Write anywhere in {f}")));
            }
            Action::UseNetwork { hosts } => details.hosts = Some(hosts.clone()),
            Action::UseDevice { devices } => {
                access.extend(devices.iter().map(|d| format!("Use the device {d}")));
            }
            Action::Install { programs } => {
                details.hosts = Some(what.hosts.clone());
                access.extend(programs.iter().map(|p| {
                    format!(
                        "Fetch and run {} {}, with SHA-256 {}",
                        p.name, p.version, p.sha256
                    )
                }));
            }
        }
        details.extra_access = (!access.is_empty()).then_some(access);
        details
    }
}

/// The command as it will be, and what is behind it.
pub(crate) fn exact(program: &Program) -> Result<(ExactCommand, Behind), String> {
    let name = program.path.display();
    if !program.path.is_absolute() {
        return Err(format!("{name} is not a full path"));
    }
    let real = std::fs::canonicalize(&program.path).map_err(|e| format!("{name}: {e}"))?;
    let folder = std::fs::canonicalize(&program.folder)
        .map_err(|e| format!("{}: {e}", program.folder.display()))?;
    let arguments = program
        .args
        .iter()
        .map(|a| a.to_str().map(str::to_owned))
        .collect::<Option<Vec<_>>>()
        .ok_or("an argument of the command is not text, so nobody could check it")?;
    let command = ExactCommand {
        program: text(&program.path)?,
        arguments,
        folder: text(&folder)?,
    };
    let behind = Behind {
        real,
        environment: program.environment.clone(),
    };
    Ok((command, behind))
}

fn text(path: &Path) -> Result<String, String> {
    let name = path
        .to_str()
        .ok_or_else(|| format!("{} is not text", path.display()))?;
    // Windows writes a resolved path as \\?\C:\. Without the start it is the
    // same place, and what the user knows.
    let short = name.strip_prefix(r"\\?\").filter(|n| {
        let mut letters = n.chars();
        letters.next().is_some_and(|c| c.is_ascii_alphabetic()) && letters.next() == Some(':')
    });
    visible(short.unwrap_or(name))
}

fn some<'a, T>(all: &'a [T], what: &str) -> Result<&'a [T], String> {
    if all.is_empty() {
        return Err(format!("it names no {what}"));
    }
    Ok(all)
}

/// A name or an address, without a port, a user or anything else around it.
pub(crate) fn host(name: &str) -> Result<String, String> {
    let lower = name.to_ascii_lowercase();
    let part = |p: &str| {
        !p.is_empty()
            && p.len() <= 63
            && !p.starts_with('-')
            && !p.ends_with('-')
            && p.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
    };
    let is_name = lower.len() <= 253 && lower.split('.').all(part);
    if is_name || lower.parse::<std::net::Ipv6Addr>().is_ok() {
        return Ok(lower);
    }
    Err(format!("{:?} is not the name of a host", plain(name)))
}

fn checked_hosts(hosts: &[&str]) -> Result<Vec<String>, String> {
    some(hosts, "host")?.iter().map(|h| host(h)).collect()
}

/// Letters that a reader cannot see, or that turn the text around them.
fn hidden(c: char) -> bool {
    c.is_control()
        || (c.is_whitespace() && c != ' ')
        || matches!(c,
            '\u{AD}' | '\u{34F}' | '\u{61C}' | '\u{115F}' | '\u{1160}' | '\u{17B4}' | '\u{17B5}'
            | '\u{180B}'..='\u{180F}' | '\u{200B}'..='\u{200F}' | '\u{202A}'..='\u{202E}'
            | '\u{2060}'..='\u{206F}' | '\u{2800}' | '\u{3164}' | '\u{FE00}'..='\u{FE0F}'
            | '\u{FEFF}' | '\u{FFA0}' | '\u{FFF0}'..='\u{FFFB}' | '\u{E0000}'..='\u{E0FFF}')
}

fn visible(name: &str) -> Result<String, String> {
    if name.trim().is_empty() || name.contains(hidden) {
        return Err(format!("{:?} has letters that cannot be seen", plain(name)));
    }
    Ok(name.to_owned())
}

/// Writes out what cannot be seen, so that no text can hide a part of itself.
fn plain(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    for c in text.chars() {
        if hidden(c) {
            // Writing to a string cannot fail.
            let _ = write!(out, "\\u{{{:x}}}", u32::from(c));
        } else {
            out.push(c);
        }
    }
    out
}

/// The command on one line. Two different commands never look the same.
fn shown(command: &ExactCommand) -> String {
    let one = |text: &String| {
        let bare = |c: char| c.is_ascii_alphanumeric() || "_-./:=@%+,\\~".contains(c);
        if !text.is_empty() && text.chars().all(bare) {
            return text.clone();
        }
        // A backslash is doubled only here, where it could also start a code.
        let quoted = text.replace('\\', "\\\\").replace('"', "\\\"");
        format!("\"{}\"", plain(&quoted))
    };
    std::iter::once(&command.program)
        .chain(&command.arguments)
        .map(one)
        .collect::<Vec<_>>()
        .join(" ")
}

#[cfg(test)]
mod tests {
    use super::*;

    fn command(arguments: &[&str]) -> String {
        shown(&ExactCommand {
            program: "/bin/x".into(),
            arguments: arguments.iter().map(|a| (*a).into()).collect(),
            folder: "/".into(),
        })
    }

    #[test]
    fn different_commands_look_different() {
        let all = [
            command(&["a b"]),
            command(&["a", "b"]),
            command(&["\"a", "b\""]),
            command(&["a\nb"]),
            command(&["a\\nb"]),
            command(&["a\\u{a}b"]),
            command(&["a \\u{a}b"]),
            command(&["a \nb"]),
            command(&["ab"]),
            command(&["a\u{200B}b"]),
            command(&["a\u{202E}b"]),
            command(&["a", "", "b"]),
            command(&["a", "b", ""]),
            command(&["a !", "b !"]),
            command(&["a !\" \"b !"]),
            command(&["a !\\\" \"b !"]),
        ];
        for (n, one) in all.iter().enumerate() {
            assert!(!one.contains(hidden), "{one:?}");
            assert!(!all[..n].contains(one), "{one}");
        }
        assert_eq!(all[1], "/bin/x a b");
    }

    #[test]
    fn a_host_is_only_a_host() {
        for good in [
            "Example.com",
            "localhost",
            "127.0.0.1",
            "::1",
            "xn--bcher-kva.example",
        ] {
            assert_eq!(host(good), Ok(good.to_ascii_lowercase()));
        }
        for bad in [
            "",
            ".",
            "example.com:80",
            "good.example@bad.example",
            "https://example.com",
            "example.com/x",
            "*.example.com",
            "ex\u{E4}mple.com",
            "example.com.",
            "a..b",
            "-a.com",
            "a b",
        ] {
            assert!(host(bad).is_err(), "{bad:?}");
        }
    }
}
