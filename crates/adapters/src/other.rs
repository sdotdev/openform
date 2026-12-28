//! Agents that openform knows only by what their publisher or the user says of
//! them. They all speak ACP, and openform has tried none of them.

use std::collections::{BTreeMap, BTreeSet};
use std::ffi::OsString;
use std::fs::File;
use std::io::{self, Read as _};
use std::path::{Path, PathBuf};
use std::sync::{Mutex, PoisonError};

use openform_contracts::command::{CommandError, ErrorCode};
use openform_processes::Program;
use serde::{Deserialize, Serialize};
use sha2::{Digest as _, Sha256};

use crate::installed::Launch;
use crate::provider::Provider;
use crate::registry::{From, LONGEST_NAME, Listed, Way, is_id};
use crate::turn::error;

/// True of every agent without a sandbox, whatever it says or asks.
pub const NO_SANDBOX: &str = "This program can read and change anything your account can";

/// The user is told so before the yes, and on its card.
pub const NO_TOOLS: &str =
    "It does not get openform's own tools yet, so it can only work with the project's files";

/// The names of one such agent, for as long as openform runs.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Named {
    /// As in events, such as `other/goose`. No provider that openform knows has one
    /// like it, so an agent cannot pass for Codex by its name.
    pub(crate) name: &'static str,
    pub(crate) title: &'static str,
}

/// Each name is kept once and never given back. A user has a handful of agents.
static NAMES: Mutex<BTreeSet<&'static str>> = Mutex::new(BTreeSet::new());

fn kept(name: String) -> &'static str {
    let mut names = NAMES.lock().unwrap_or_else(PoisonError::into_inner);
    if let Some(known) = names.get(&*name) {
        return known;
    }
    let name: &'static str = Box::leak(name.into_boxed_str());
    names.insert(name);
    name
}

/// What the user said yes to. openform keeps it, and asks again as soon as anything
/// in it is no longer so.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Agreed {
    pub id: String,
    pub name: String,
    /// Nothing for an agent that the user added by hand.
    pub listed: Option<Publisher>,
    /// The archive that is downloaded, if it comes in one.
    pub download: Option<String>,
    /// The program and what follows it. After a download, the program's place in it.
    pub start: Vec<String>,
    /// The settings that it is started with. A key is never one of them.
    pub environment: BTreeMap<String, String>,
    /// Which keys the user picked for it, by the names it wants them under. The keys
    /// themselves are in the system's keychain.
    pub keys: BTreeSet<String>,
    /// Of the archive, or of the program that the user named.
    pub sha256: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Publisher {
    pub names: Vec<String>,
    pub version: String,
    pub licence: String,
}

impl Agreed {
    pub fn from_registry(agent: &Listed, way: &Way) -> Self {
        let (download, mut start, sha256) = match &way.from {
            From::Archive {
                address,
                sha256,
                program,
            } => (Some(address.clone()), vec![program.clone()], sha256.clone()),
            From::Npm { package } => {
                let start = vec!["npx".into(), "--yes".into(), package.clone()];
                (None, start, None)
            }
            From::Python { package } => (None, vec!["uvx".into(), package.clone()], None),
        };
        start.extend(way.args.iter().cloned());
        Self {
            id: agent.id.clone(),
            name: agent.name.clone(),
            listed: Some(Publisher {
                names: agent.publishers.clone(),
                version: agent.version.clone(),
                licence: agent.licence.clone(),
            }),
            download,
            start,
            environment: way.environment.clone(),
            keys: BTreeSet::new(),
            sha256,
        }
    }

    /// A program that is on this computer already. It is not started here.
    pub fn by_hand(id: &str, name: &str, program: &Path, args: &[String]) -> Result<Self, String> {
        let name = name.trim();
        if !is_id(id) || name.is_empty() || name.contains(openform_gate::is_hidden) {
            return Err("Give the agent a name of letters and numbers.".into());
        }
        if name.chars().count() > LONGEST_NAME {
            return Err(format!(
                "Give the agent a name of at most {LONGEST_NAME} letters."
            ));
        }
        if !program.is_absolute() {
            return Err("Give the whole path of the program, from the top.".into());
        }
        let path = program
            .to_str()
            .ok_or("The path of the program has letters that openform cannot show.")?;
        let sum = checksum(program)
            .map_err(|why| format!("openform cannot read {path}: {why}. Check the path."))?;
        let mut start = vec![path.to_owned()];
        start.extend_from_slice(args);
        Ok(Self {
            id: id.into(),
            name: name.into(),
            listed: None,
            download: None,
            start,
            environment: BTreeMap::new(),
            keys: BTreeSet::new(),
            sha256: Some(sum),
        })
    }

    pub fn provider(&self) -> Provider {
        // Whatever it is called, a question must not read as if it came from one that
        // openform knows.
        let title = format!("{} (added by you)", self.name);
        Provider::Other(Named {
            name: kept(format!("other/{}", self.id)),
            title: kept(title),
        })
    }

    /// What the user has to read before the first yes.
    pub fn warnings(&self) -> Vec<String> {
        let mut all = vec![
            format!("{NO_SANDBOX}."),
            "That includes the sign-ins and keys that your other AI programs keep on this computer.".into(),
            "openform has not tried it, and cannot confirm that it asks before it acts.".into(),
            format!("{NO_TOOLS}."),
        ];
        if let Some(listed) = &self.listed {
            all.push("Its name, publisher and licence are what its publisher says. openform has not checked them.".into());
            if listed.names.is_empty() {
                all.push("Its publisher does not give a name.".into());
            }
            if listed.licence.trim().is_empty() {
                all.push("It names no licence.".into());
            }
        }
        match (&self.sha256, &self.download, &self.listed) {
            (Some(_), Some(_), _) => {}
            (Some(_), None, _) => all.push("openform notices when this program file changes, but not when a file changes that it loads.".into()),
            (None, None, Some(_)) => all.push(format!(
                "{} downloads this program and everything that it needs at the first start, and may do so again later. openform cannot check those files, and they can run code while they install. Your yes is for this version alone.",
                self.start.first().map_or("Another program", |s| s)
            )),
            (None, ..) => all.push("The registry gives no checksum, so openform cannot tell whether the download is the one that was published.".into()),
        }
        for key in &self.keys {
            all.push(format!("It gets your key {key}, and can send it anywhere."));
        }
        all
    }

    /// What is different now, for the user to read. With anything here, the earlier
    /// yes no longer counts.
    pub fn changes(&self, now: &Self) -> Vec<String> {
        let mut all = vec![];
        let mut say = |what: &str, old: &str, new: &str| {
            if old != new {
                let word = |text: &str| match text {
                    "" => "nothing".to_owned(),
                    text => text.to_owned(),
                };
                all.push(format!(
                    "{what} was {}, and is now {}.",
                    word(old),
                    word(new)
                ));
            }
        };
        let part = |agent: &Self, get: fn(&Publisher) -> String| {
            agent.listed.as_ref().map(get).unwrap_or_default()
        };
        say("The name", &self.name, &now.name);
        say(
            "The version",
            &part(self, |p| p.version.clone()),
            &part(now, |p| p.version.clone()),
        );
        say(
            "The publisher",
            &part(self, |p| p.names.join(", ")),
            &part(now, |p| p.names.join(", ")),
        );
        say(
            "The licence",
            &part(self, |p| p.licence.clone()),
            &part(now, |p| p.licence.clone()),
        );
        let command = |agent: &Self| {
            let words = agent.start.iter().map(|word| format!("{word:?}"));
            words.collect::<Vec<_>>().join(" ")
        };
        let from = |agent: &Self| agent.download.clone().unwrap_or_default();
        say("The download", &from(self), &from(now));
        say("The command", &command(self), &command(now));
        let set = |agent: &Self| {
            let all = agent
                .environment
                .iter()
                .map(|(name, value)| format!("{name}={value:?}"));
            all.collect::<Vec<_>>().join(", ")
        };
        say("Its settings", &set(self), &set(now));
        let keys = |agent: &Self| agent.keys.iter().cloned().collect::<Vec<_>>().join(", ");
        say("The keys that it gets", &keys(self), &keys(now));
        say(
            "The checksum",
            self.sha256.as_deref().unwrap_or_default(),
            now.sha256.as_deref().unwrap_or_default(),
        );
        if all.is_empty() && self != now {
            // Whatever is added to this type later.
            all.push("Something else about it is new.".into());
        }
        all
    }

    /// What the program of an agent that was added by hand has to be at every start.
    pub fn only(&self) -> Option<&str> {
        self.sha256.as_deref().filter(|_| self.listed.is_none())
    }

    /// Stands for all that the user says yes to.
    pub fn fingerprint(&self) -> String {
        // Every part of it can be written, and always in the same order.
        let text = serde_json::to_vec(self).unwrap_or_default();
        hex(&Sha256::digest(text))
    }

    /// How it starts, once [`Agreed::installed`] found it. It gets no key but those
    /// that the user picked.
    pub fn program(
        &self,
        found: Launch,
        folder: PathBuf,
        keys: &BTreeMap<String, OsString>,
    ) -> Program {
        let mut environment = found.environment;
        for (name, value) in &self.environment {
            environment = environment.with(name, value);
        }
        for name in &self.keys {
            if let Some(key) = keys.get(name) {
                environment = environment.with(name, key);
            }
        }
        let args = self.start.iter().skip(1).map(OsString::from);
        Program {
            path: found.path,
            args: found.before.into_iter().chain(args).collect(),
            folder: found.starts_in.unwrap_or(folder),
            environment,
        }
    }
}

/// Whether the program is still the file that the user agreed to.
pub fn unchanged(provider: Provider, path: &Path, sha256: &str) -> Result<(), CommandError> {
    if checksum(path).is_ok_and(|now| now == sha256) {
        return Ok(());
    }
    Err(error(
        ErrorCode::NotAllowed,
        &format!(
            "The program of {} has changed since you added it, so openform did not start it.",
            provider.title()
        ),
        "If you changed or updated it yourself, add it again. Else find out who did.",
    ))
}

fn checksum(path: &Path) -> io::Result<String> {
    let mut file = File::open(path)?;
    if !file.metadata()?.is_file() {
        return Err(io::Error::other("it is not a file"));
    }
    let mut sum = Sha256::new();
    let mut piece = vec![0; 64 * 1024];
    loop {
        match file.read(&mut piece)? {
            0 => break,
            n => sum.update(&piece[..n]),
        }
    }
    Ok(hex(&sum.finalize()))
}

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}
