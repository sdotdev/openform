//! One thing that openform wants to do, and how the user is shown it.

use std::fmt::Write as _;
use std::fs::File;
use std::io::{self, Read as _};
use std::net::{IpAddr, Ipv4Addr, Ipv6Addr};
use std::path::{Path, PathBuf};

use openform_contracts::kinds::{Action, ApprovalDetails, ExactCommand, ExactProgram};
use openform_processes::{Environment, Program};
use serde_json::Value;
use sha2::{Digest as _, Sha256};

use crate::agent::Agent;
use crate::copies::Wide;
use crate::folder::{Folder, elsewhere};
use crate::gate::Asking;
use crate::secret::{Secret, hide};

/// Something that needs the user's yes. What cannot be shown whole cannot be
/// judged, so the gate refuses it without asking.
pub struct Wanted {
    title: String,
    reason: Option<String>,
    secrets: Vec<Secret>,
    pub(crate) asking: Asking,
    pub(crate) what: Result<What, String>,
}

pub(crate) struct What {
    pub action: Action,
    /// What the action does not say by itself, such as a missing sandbox.
    pub terms: Vec<String>,
    /// For `install` only: where the programs come from.
    pub hosts: Vec<String>,
    /// For each command, what the action does not say of it.
    pub behind: Vec<Behind>,
    pub folders: Vec<Folder>,
    /// What a yes for all agents of the run would be for.
    pub wide: Option<Wide>,
    /// The name of the agent that this starts.
    pub agent: Option<String>,
    /// The programs and folders that have to be the same at the start, each with its
    /// [`fingerprint`].
    pub contents: Vec<(PathBuf, String)>,
    /// A yes counts for this one time, and is not offered for longer.
    pub once: bool,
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
            wide: None,
            agent: None,
            contents: vec![],
            once: false,
        }
    }
}

impl Wanted {
    fn new(title: &str, what: Result<What, String>) -> Self {
        Self {
            title: plain(title),
            reason: None,
            secrets: vec![],
            asking: Asking::default(),
            what,
        }
    }

    /// Why openform wants it, for the user to read.
    #[must_use]
    pub fn because(mut self, reason: &str) -> Self {
        self.reason = Some(plain(reason));
        self
    }

    /// Only until [`crate::Gate::withdraw`] is called with the same one. A permit
    /// looks at it when it starts a program, and at nothing else.
    #[must_use]
    pub fn while_wanted(mut self, asking: &Asking) -> Self {
        self.asking = asking.clone();
        self
    }

    /// Keys and passwords that are in the command, or anywhere else in this. They
    /// are shown and recorded as "[hidden]", and still used and compared as they are.
    #[must_use]
    pub fn hiding(mut self, secrets: &[Secret]) -> Self {
        self.secrets.extend_from_slice(secrets);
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

    #[must_use]
    pub(crate) fn of_agent(mut self, agent: &Agent) -> Self {
        if let Ok(what) = &mut self.what {
            what.agent = Some(agent.name.clone());
        }
        if let (Ok(what), Some(crew)) = (&mut self.what, &agent.in_crew)
            && let Action::RunCommand { commands } = &what.action
        {
            let command = commands.first();
            what.wide = command.and_then(|c| Wide::new(crew, &agent.program, c));
        }
        self
    }

    /// The user can only allow it once. For a command whose meaning can change although
    /// it looks the same, such as one that reads a script.
    #[must_use]
    pub fn only_once(mut self) -> Self {
        if let Ok(what) = &mut self.what {
            what.once = true;
        }
        self
    }

    /// Only the program as it is now. Reading a big one takes a moment.
    #[must_use]
    pub fn with_these_contents(mut self) -> Self {
        self.what = self.what.and_then(|mut what| {
            if let Some(behind) = what.behind.first() {
                let now = contents(&behind.real)?;
                what.contents.push(now);
            }
            Ok(what)
        });
        self
    }

    /// Only with the files in this folder as they are now.
    #[must_use]
    pub(crate) fn loading(mut self, folder: Option<&Path>) -> Self {
        let Some(folder) = folder else { return self };
        self.what = self.what.and_then(|mut what| {
            what.contents.push(contents(folder)?);
            Ok(what)
        });
        self
    }

    /// A second command, for the program that the first one runs in its turn. It has
    /// to be the same as now, too.
    #[must_use]
    pub(crate) fn speaking_for(mut self, program: Option<&Program>) -> Self {
        let Some(program) = program else { return self };
        self.what = self.what.and_then(|mut what| {
            let (command, behind) = exact(program)?;
            let name = plain(&command.program);
            what.terms
                .push(format!("It runs {name} for as long as it works"));
            what.contents.push(contents(&behind.real)?);
            what.behind.push(behind);
            if let Action::RunCommand { commands } = &mut what.action {
                commands.push(command);
            }
            Ok(what)
        });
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

    /// Opening a file in a program of the user's own, which goes on without
    /// openform. The yes is for the file as it is when the question is asked.
    pub fn open_in(title: &str, program: &Program, file: &Path) -> Self {
        Self::run(title, program)
            .only_once()
            .loading(Some(file))
            .on_terms(vec![
                "It is your own program. openform does not watch it, and it stays open when openform closes.".into(),
            ])
    }

    /// To serve a project's pages with its own development server. That runs the
    /// project's code, so the question says what that means.
    pub fn preview(title: &str, program: &Program) -> Self {
        Self::run(title, program).only_once().with_these_contents().on_terms(vec![
            "It runs the project's own config and plugins, which can do anything that you can do on this computer. openform has no sandbox for them.".into(),
            "While it runs, files that they read are run again as they change, so an agent that may only edit files can get code run with your rights.".into(),
            "The page can use the network, and other programs on this computer can open it. A plugin of the project's can open it to your whole network on its own.".into(),
        ])
    }

    /// To serve a project's plain pages with openform's own script. Nothing of the
    /// project runs outside the preview's window.
    pub fn preview_pages(title: &str, program: &Program) -> Self {
        Self::run(title, program).only_once().with_these_contents().on_terms(vec![
            "openform serves the pages in the project's \"app\" folder as they are. None of the project's code runs outside the preview's window.".into(),
            "The page can use the network, and other programs on this computer can open it.".into(),
        ])
    }

    /// To write anywhere inside these folders. They must exist already.
    pub fn write(title: &str, folders: &[&Path]) -> Self {
        let open = || {
            let mut names = vec![];
            let mut opened = vec![];
            for folder in some(folders, "folder")? {
                let folder = Folder::open(folder).map_err(|e| e.to_string())?;
                names.push(text(folder.path())?);
                opened.push(folder);
            }
            let mut what = What::only(Action::WriteFiles { folders: names });
            what.folders = opened;
            Ok(what)
        };
        Self::new(title, open())
    }

    /// Each host with its port. They are shown and compared as `example.com:443`.
    pub fn network(title: &str, hosts: &[(&str, u16)]) -> Self {
        let what = checked_hosts(hosts).map(|(hosts, terms)| {
            let mut what = What::only(Action::UseNetwork { hosts });
            what.terms = terms;
            what
        });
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
    pub fn install(title: &str, programs: &[ExactProgram], hosts: &[(&str, u16)]) -> Self {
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
            (what.hosts, what.terms) = checked_hosts(hosts)?;
            Ok(what)
        };
        Self::new(title, what())
    }

    /// What the user is shown and the history keeps, and what is really wanted.
    pub(crate) fn ready(self) -> Ready {
        let hidden = |text: &str| hide(text, &self.secrets);
        let mut ready = Ready {
            title: hidden(&self.title),
            details: ApprovalDetails {
                reason: self.reason.as_deref().map(hidden),
                ..Default::default()
            },
            allows: None,
            wide: None,
            what: Err(String::new()),
        };
        let short = |s: &Secret| (1..4).contains(&s.reveal().chars().count());
        let shown = self.what.and_then(|what| {
            if self.secrets.iter().any(short) {
                // Taking it out would take out half of the text, or show where it was.
                return Err("a secret in it is too short to be hidden".into());
            }
            let clean = |action: &Action| {
                without(action, &self.secrets)
                    .ok_or("a secret in it is a part of every such question")
            };
            let shown = clean(&what.action)?;
            let wide = what.wide.as_ref().and_then(Wide::action);
            let wide = wide.as_ref().map(clean).transpose()?;
            Ok((what, shown, wide))
        });
        let (what, action, wide) = match shown {
            Ok(all) => all,
            Err(why) => {
                ready.what = Err(hidden(&plain(&why)));
                return ready;
            }
        };
        let details = &mut ready.details;
        let mut access: Vec<_> = what.terms.iter().map(|t| hidden(t)).collect();
        match &action {
            Action::RunCommand { commands } => {
                let lines: Vec<_> = commands.iter().map(shown_command).collect();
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
                details.hosts = Some(what.hosts.iter().map(|h| hidden(h)).collect());
                access.extend(programs.iter().map(|p| {
                    format!(
                        "Fetch and run {} {}, with SHA-256 {}",
                        p.name, p.version, p.sha256
                    )
                }));
            }
            // Only ever what a yes for a run is for.
            Action::StartAgents { .. } => {}
        }
        details.extra_access = (!access.is_empty()).then_some(access);
        ready.allows = Some(action);
        ready.wide = wide;
        ready.what = Ok(what);
        ready
    }
}

/// A question that can be shown.
pub(crate) struct Ready {
    pub title: String,
    pub details: ApprovalDetails,
    /// The action without its secrets. Absent when nobody will be asked.
    pub allows: Option<Action>,
    /// The same for all agents of the run.
    pub wide: Option<Action>,
    pub what: Result<What, String>,
}

/// The action with every secret taken out. Fails when that breaks its form.
fn without(action: &Action, secrets: &[Secret]) -> Option<Action> {
    fn clean(value: &mut Value, secrets: &[Secret]) {
        match value {
            Value::String(text) => *text = hide(text, secrets),
            Value::Array(all) => all.iter_mut().for_each(|v| clean(v, secrets)),
            Value::Object(all) => all.values_mut().for_each(|v| clean(v, secrets)),
            _ => {}
        }
    }
    let mut value = serde_json::to_value(action).ok()?;
    clean(&mut value, secrets);
    serde_json::from_value(value).ok()
}

fn contents(program: &Path) -> Result<(PathBuf, String), String> {
    let failed = |e| format!("{}: {e}", program.display());
    Ok((program.to_owned(), fingerprint(program).map_err(failed)?))
}

/// The SHA-256 of a file. Of a folder it is that of the names and the contents of all
/// files in it, however deep.
pub(crate) fn fingerprint(path: &Path) -> io::Result<String> {
    if !path.is_dir() {
        return sha256(path);
    }
    let mut hash = Sha256::new();
    add_folder(&mut hash, path)?;
    Ok(hex(hash))
}

fn add_folder(hash: &mut Sha256, folder: &Path) -> io::Result<()> {
    let mut all = std::fs::read_dir(folder)?.collect::<io::Result<Vec<_>>>()?;
    all.sort_by_key(std::fs::DirEntry::file_name);
    hash.update(all.len().to_le_bytes());
    for entry in all {
        let name = entry.file_name();
        let name = name.as_encoded_bytes();
        hash.update(name.len().to_le_bytes());
        hash.update(name);
        let kind = entry.file_type()?;
        if kind.is_dir() {
            hash.update("folder");
            add_folder(hash, &entry.path())?;
        } else if kind.is_file() {
            hash.update("file");
            hash.update(sha256(&entry.path())?);
        } else {
            // What it leads to could change without a sign.
            let link = format!("{} is not an ordinary file", entry.path().display());
            return Err(io::Error::other(link));
        }
    }
    Ok(())
}

fn hex(hash: Sha256) -> String {
    hash.finalize().iter().map(|b| format!("{b:02x}")).collect()
}

fn sha256(file: &Path) -> io::Result<String> {
    let (mut file, mut hash) = (File::open(file)?, Sha256::new());
    let mut piece = vec![0; 1 << 18];
    loop {
        match file.read(&mut piece)? {
            0 => break,
            read => hash.update(&piece[..read]),
        }
    }
    Ok(hex(hash))
}

/// The command as it will be, and what is behind it.
pub(crate) fn exact(program: &Program) -> Result<(ExactCommand, Behind), String> {
    let name = program.path.display();
    if !program.path.is_absolute() {
        return Err(format!("{name} is not a full path"));
    }
    if elsewhere(&program.path) || elsewhere(&program.folder) {
        return Err(format!("{name} or its folder is on another computer"));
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

pub(crate) fn text(path: &Path) -> Result<String, String> {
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

/// A name or an address, without a user or anything else around it.
fn host(name: &str) -> Result<String, String> {
    let lower = name.to_ascii_lowercase();
    let part = |p: &str| {
        !p.is_empty()
            && p.len() <= 63
            && !p.starts_with('-')
            && !p.ends_with('-')
            && p.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
    };
    let is_name = lower.len() <= 253 && lower.split('.').all(part);
    // "2130706433", "0x7f.1" and "127.1" are all addresses of this computer to most
    // programs. An address is four plain numbers here.
    let last = lower.rsplit('.').next().unwrap_or_default();
    let is_number = last.bytes().all(|b| b.is_ascii_digit())
        || last
            .strip_prefix("0x")
            .is_some_and(|hex| hex.bytes().all(|b| b.is_ascii_hexdigit()));
    if (is_name && !is_number) || lower.parse::<IpAddr>().is_ok() {
        return Ok(lower);
    }
    Err(format!("{:?} is not the name of a host", plain(name)))
}

/// How a host and a port are shown and compared.
pub(crate) fn address(name: &str, port: u16) -> Result<String, String> {
    let name = host(name)?;
    Ok(match name.contains(':') {
        true => format!("[{name}]:{port}"),
        false => format!("{name}:{port}"),
    })
}

/// The addresses, and what the user should know of them.
fn checked_hosts(hosts: &[(&str, u16)]) -> Result<(Vec<String>, Vec<String>), String> {
    let mut terms = vec![];
    let mut all = vec![];
    for (name, port) in some(hosts, "host")? {
        all.push(address(name, *port)?);
        let name = host(name)?;
        if let Some(place) = nearby(&name) {
            terms.push(format!("{name} is {place}"));
        }
    }
    Ok((all, terms))
}

/// What a host is when it is not on the internet. A name can still lead to any
/// address, so whoever connects looks at that too.
fn nearby(host: &str) -> Option<&'static str> {
    const THIS: Option<&str> = Some("this computer");
    const NEAR: Option<&str> = Some("in your own network");
    let v4 = |ip: Ipv4Addr| match ip.octets() {
        [0 | 127, ..] => THIS,
        // 100.64 to 100.127 is what some providers and private networks use.
        [100, 64..=127, ..] | [198, 18 | 19, ..] | [240..=255, ..] => NEAR,
        _ if ip.is_private() || ip.is_link_local() || ip.is_multicast() => NEAR,
        _ => None,
    };
    match host.parse() {
        Ok(IpAddr::V4(ip)) => v4(ip),
        Ok(IpAddr::V6(ip)) if ip.is_loopback() || ip.is_unspecified() => THIS,
        Ok(IpAddr::V6(ip)) => match inner(ip) {
            Some(ip) => v4(ip),
            // The old kind of private address.
            None if ip.segments()[0] & 0xffc0 == 0xfec0 => NEAR,
            None if ip.is_unique_local() || ip.is_unicast_link_local() || ip.is_multicast() => NEAR,
            None => None,
        },
        Err(_) if host == "localhost.localdomain" => THIS,
        // A name without a dot is only known in the network one is in.
        Err(_) => match host.rsplit('.').next() {
            Some("localhost") => THIS,
            Some("local" | "lan" | "internal") => NEAR,
            _ if !host.contains('.') || host.ends_with(".home.arpa") => NEAR,
            _ => None,
        },
    }
}

/// The older address that a newer one stands for, if it does.
fn inner(ip: Ipv6Addr) -> Option<Ipv4Addr> {
    let bits = ip.to_bits();
    match ip.segments() {
        [0x64, 0xff9b, 0, 0, 0, 0, ..] => Some(Ipv4Addr::from_bits(bits as u32)),
        [0x2002, ..] => Some(Ipv4Addr::from_bits((bits >> 80) as u32)),
        _ => ip.to_ipv4(),
    }
}

/// Letters that a reader cannot see, or that turn the text around them.
pub fn is_hidden(c: char) -> bool {
    c.is_control()
        || (c.is_whitespace() && c != ' ')
        || matches!(c,
            '\u{AD}' | '\u{34F}' | '\u{61C}' | '\u{115F}' | '\u{1160}' | '\u{17B4}' | '\u{17B5}'
            | '\u{180B}'..='\u{180F}' | '\u{200B}'..='\u{200F}' | '\u{202A}'..='\u{202E}'
            | '\u{2060}'..='\u{206F}' | '\u{2800}' | '\u{3164}' | '\u{FE00}'..='\u{FE0F}'
            | '\u{FEFF}' | '\u{FFA0}' | '\u{FFF0}'..='\u{FFFB}' | '\u{E0000}'..='\u{E0FFF}')
}

fn visible(name: &str) -> Result<String, String> {
    if name.trim().is_empty() || name.contains(is_hidden) {
        return Err(format!("{:?} has letters that cannot be seen", plain(name)));
    }
    Ok(name.to_owned())
}

/// Writes out what cannot be seen, so that no text can hide a part of itself.
pub fn plain(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    for c in text.chars() {
        if is_hidden(c) {
            // Writing to a string cannot fail.
            let _ = write!(out, "\\u{{{:x}}}", u32::from(c));
        } else {
            out.push(c);
        }
    }
    out
}

/// The command on one line. Two different commands never look the same.
fn shown_command(command: &ExactCommand) -> String {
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
        shown_command(&ExactCommand {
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
            assert!(!one.contains(is_hidden), "{one:?}");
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
            "3com.example",
            "a.0xy",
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
            "2130706433",
            "0x7f.1",
            "0x7f000001",
            "127.1",
            "0177.0.0.1",
            "1.2.3.4.5",
            "ex\u{E4}mple.com",
            "example.com.",
            "a..b",
            "-a.com",
            "a b",
        ] {
            assert!(host(bad).is_err(), "{bad:?}");
        }
    }

    #[test]
    fn the_user_is_told_what_is_not_on_the_internet() {
        for (host, place) in [
            ("localhost", "this computer"),
            ("api.localhost", "this computer"),
            ("127.8.0.1", "this computer"),
            ("0.0.0.0", "this computer"),
            ("::1", "this computer"),
            ("::", "this computer"),
            ("::ffff:127.0.0.1", "this computer"),
            ("10.0.0.1", "in your own network"),
            ("192.168.1.1", "in your own network"),
            ("169.254.169.254", "in your own network"),
            ("100.100.0.1", "in your own network"),
            ("fd00::1", "in your own network"),
            ("fe80::1", "in your own network"),
            ("64:ff9b::7f00:1", "this computer"),
            ("2002:7f00:1::", "this computer"),
            ("2002:a00:1::", "in your own network"),
            ("localhost.localdomain", "this computer"),
            ("198.18.0.1", "in your own network"),
            ("240.0.0.1", "in your own network"),
            ("fec0::1", "in your own network"),
            ("nas.lan", "in your own network"),
            ("vault.internal", "in your own network"),
            ("nas.home.arpa", "in your own network"),
            ("printer", "in your own network"),
            ("printer.local", "in your own network"),
        ] {
            assert_eq!(nearby(host), Some(place), "{host}");
        }
        for host in [
            "example.com",
            "8.8.8.8",
            "100.1.1.1",
            "2002:808:808::",
            "2606:4700::1111",
        ] {
            assert_eq!(nearby(host), None, "{host}");
        }
        assert_eq!(address("::1", 80).unwrap(), "[::1]:80");
    }
}
