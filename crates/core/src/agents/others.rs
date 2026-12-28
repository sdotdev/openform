//! The agents that openform does not know: the public list, and those that the user
//! added. What they agreed to is kept in openform's own folder, never in a project.

use std::collections::BTreeMap;
use std::ffi::OsString;
use std::path::{Path, PathBuf};
use std::{fs, io};

use openform_adapters::other::{Agreed, unchanged};
use openform_adapters::registry::{self, From, Listed, Registry};
use openform_adapters::{Launch, Provider};
use openform_contracts::agent_list::{AgentFrom, AgentList, AgentWay, DescribedAgent, ListedAgent};
use openform_contracts::command::{CommandError, ErrorCode};
use openform_gate::Gate;
use openform_processes::Program;
use serde::{Deserialize, Serialize};

use super::{error, save};
use crate::error::At as _;
use crate::files;

/// By the short name.
type Added = BTreeMap<String, Agreed>;

/// The list as it came, so that a later version of openform reads it anew.
#[derive(Serialize, Deserialize)]
struct Fetched {
    at: jiff::Timestamp,
    text: String,
}

pub struct Others {
    pub folder: PathBuf,
    pub path: OsString,
    pub home: PathBuf,
    /// Where the list is.
    pub source: String,
}

impl Others {
    pub fn list(&self, gate: &Gate, refresh: bool) -> Result<AgentList, CommandError> {
        if refresh {
            let failed = |why: String| {
                error(
                    ErrorCode::Internal,
                    &format!("openform could not fetch the list of agents: {why}."),
                    "Check your connection, then try again. A list that was fetched before is still there.",
                )
            };
            let unclear = || failed("its address cannot be used".into());
            let (host, port) = openform_engines::host_of(&self.source).ok_or_else(unclear)?;
            let permit = gate.read_by_hand("Read the public list of agents", (&host, port));
            let permit = permit.map_err(|why| failed(why.to_string()))?;
            let text = openform_engines::read(&self.source, registry::LARGEST, &permit);
            let text = text.map_err(failed)?;
            // One that cannot be read never takes the place of one that can.
            registry::read(&text, &registry::system()).map_err(|why| bad_list(&why))?;
            let text = String::from_utf8(text).map_err(|why| failed(why.to_string()))?;
            let at = jiff::Timestamp::now();
            save(&self.folder.join(LIST), &Fetched { at, text })?;
        }
        let added = self.added()?;
        let (fetched, list) = self
            .kept()?
            .map_or((None, None), |(at, list)| (Some(at), Some(list)));
        let list = list.unwrap_or(Registry {
            agents: vec![],
            left_out: vec![],
        });
        let is_added = |id: &str| added.get(id).is_some_and(|agent| agent.listed.is_some());
        Ok(AgentList {
            source: self.source.clone(),
            fetched,
            agents: list
                .agents
                .into_iter()
                .map(|agent| ListedAgent {
                    added: is_added(&agent.id),
                    ways: agent.ways.iter().map(|way| kind(&way.from)).collect(),
                    id: agent.id,
                    name: agent.name,
                    version: agent.version,
                    about: agent.about,
                    publishers: agent.publishers,
                    licence: agent.licence,
                    licence_page: agent.licence_page,
                    page: agent.page,
                })
                .collect(),
            left_out: list.left_out,
        })
    }

    /// The list as it was last fetched. One that is damaged can be fetched again.
    fn kept(&self) -> Result<Option<(jiff::Timestamp, Registry)>, CommandError> {
        let kept = fs::read(self.folder.join(LIST)).ok();
        let kept = kept.and_then(|text| serde_json::from_slice::<Fetched>(&text).ok());
        kept.map(|kept| {
            let list = registry::read(kept.text.as_bytes(), &registry::system());
            Ok((kept.at, list.map_err(|why| bad_list(&why))?))
        })
        .transpose()
    }

    pub fn describe(&self, from: &AgentFrom) -> Result<DescribedAgent, CommandError> {
        let agent = self.wanted(from)?;
        let old = self.added()?.remove(&agent.id);
        let cannot_add = self.installed(&agent).err();
        Ok(DescribedAgent {
            fingerprint: agent.fingerprint(),
            provider: agent.provider().name().into(),
            warnings: agent.warnings(),
            changes: old.map(|old| old.changes(&agent)).unwrap_or_default(),
            cannot_add: cannot_add.map(|why| format!("{} {}", why.message, why.next_step)),
            name: agent.name,
            version: agent.listed.as_ref().map(|listed| listed.version.clone()),
            licence: agent.listed.as_ref().map(|listed| listed.licence.clone()),
            publishers: agent.listed.map(|listed| listed.names).unwrap_or_default(),
            download: agent.download,
            command: agent.start,
            settings: agent.environment,
            sha256: agent.sha256,
        })
    }

    /// Keeps the user's yes, if it still is one to the same.
    pub fn add(
        &self,
        from: &AgentFrom,
        fingerprint: &str,
        keys: &[String],
    ) -> Result<Provider, CommandError> {
        if !keys.is_empty() {
            // As for the programs that openform knows. See `choices::takes_key`.
            return Err(error(
                ErrorCode::NotSupported,
                "This version of openform cannot give a key to an agent that it does not know.",
                "Add the agent without one, and set up its key in the program itself.",
            ));
        }
        let agent = self.wanted(from)?;
        if agent.fingerprint() != fingerprint {
            return Err(error(
                ErrorCode::NotAllowed,
                &format!(
                    "{} is no longer as you read it, so openform did not add it.",
                    agent.name
                ),
                "Read again what has changed, then decide.",
            ));
        }
        self.installed(&agent)?;
        let provider = agent.provider();
        let mut added = self.added()?;
        added.insert(agent.id.clone(), agent);
        save(&self.folder.join(ADDED), &added)?;
        Ok(provider)
    }

    pub fn remove(&self, provider: Provider) -> Result<(), CommandError> {
        let mut added = self.added()?;
        added.retain(|_, agent| agent.provider() != provider);
        save(&self.folder.join(ADDED), &added)
    }

    pub fn all(&self) -> Result<Vec<Provider>, CommandError> {
        Ok(self.added()?.values().map(Agreed::provider).collect())
    }

    pub fn named(&self, provider: &str) -> Result<Option<Provider>, CommandError> {
        let all = self.all()?;
        Ok(all.into_iter().find(|agent| agent.name() == provider))
    }

    /// How to start one that the user added, as long as it is what they added.
    /// With what the file of its program has to be at every start.
    pub fn program(
        &self,
        provider: Provider,
        folder: &Path,
    ) -> Result<(Program, Option<String>), CommandError> {
        let agent = self.agreed(provider)?;
        let found = self.installed(&agent)?;
        // The connection looks again at every start.
        if let Some(only) = agent.only() {
            unchanged(provider, &found.path, only)?;
        }
        let empty = self.empty();
        files::make_folder(&empty).at(&empty)?;
        if agent.listed.is_some() {
            is_empty(&empty)?;
        }
        let only = agent.only().map(str::to_owned);
        Ok((agent.program(found, folder.into(), &BTreeMap::new()), only))
    }

    /// Whether it is there. This does not look for changes, which takes longer.
    pub fn find(&self, provider: Provider) -> Result<(), CommandError> {
        self.installed(&self.agreed(provider)?).map(drop)
    }

    fn agreed(&self, provider: Provider) -> Result<Agreed, CommandError> {
        let found = self
            .added()?
            .into_values()
            .find(|a| a.provider() == provider);
        found.ok_or_else(|| {
            error(
                ErrorCode::NotFound,
                "This agent is not among those that you added.",
                "Add it first, or use another one.",
            )
        })
    }

    fn installed(&self, agent: &Agreed) -> Result<Launch, CommandError> {
        agent.installed(&self.path, &self.home, &self.empty())
    }

    fn empty(&self) -> PathBuf {
        self.folder.join("empty")
    }

    fn wanted(&self, from: &AgentFrom) -> Result<Agreed, CommandError> {
        let agent = match from {
            AgentFrom::List { id, way } => {
                let list = self
                    .kept()?
                    .map(|(_, list)| list.agents)
                    .unwrap_or_default();
                let of = |agent: Listed| {
                    let way = agent.ways.iter().find(|w| kind(&w.from) == *way)?;
                    Some(Agreed::from_registry(&agent, way))
                };
                let found = list.into_iter().find(|agent| agent.id == *id).and_then(of);
                found.ok_or_else(|| {
                    error(
                        ErrorCode::NotFound,
                        "This agent is not in the list, or no longer in this way.",
                        "Fetch the list again, then choose one from it.",
                    )
                })?
            }
            AgentFrom::Program { name, path, args } => {
                Agreed::by_hand(&short(name), name, Path::new(path), args)
                    .map_err(|why| error(ErrorCode::Invalid, &why, "Correct it, then try again."))?
            }
        };
        let old = self.added()?.remove(&agent.id);
        if old.is_some_and(|old| old.listed.is_some() != agent.listed.is_some()) {
            return Err(error(
                ErrorCode::AlreadyExists,
                &format!(
                    "You have added another agent with the short name {}.",
                    agent.id
                ),
                "Remove that one first, or give this one another name.",
            ));
        }
        Ok(agent)
    }

    fn added(&self) -> Result<Added, CommandError> {
        let file = self.folder.join(ADDED);
        match fs::read(&file) {
            Err(why) if why.kind() == io::ErrorKind::NotFound => Ok(Added::new()),
            // Never a guess, as with the choices.
            read => read
                .map_err(|why| why.to_string())
                .and_then(|text| serde_json::from_slice(&text).map_err(|why| why.to_string()))
                .map_err(|why| {
                    error(
                        ErrorCode::Damaged,
                        &format!("openform could not read which agents you added: {why}."),
                        &format!("Remove {} and add them again.", file.display()),
                    )
                }),
        }
    }
}

const LIST: &str = "list.json";
const ADDED: &str = "added.json";

fn bad_list(why: &str) -> CommandError {
    error(
        ErrorCode::Damaged,
        why,
        "You can still add an agent by the path of its program.",
    )
}

fn kind(from: &From) -> AgentWay {
    match from {
        From::Archive { .. } => AgentWay::Archive,
        From::Npm { .. } => AgentWay::Npx,
        From::Python { .. } => AgentWay::Uvx,
    }
}

/// `My agent` is `my-agent`.
fn short(name: &str) -> String {
    let plain = name.to_ascii_lowercase();
    let words = plain.split(|c: char| !c.is_ascii_alphanumeric());
    let words: Vec<_> = words.filter(|word| !word.is_empty()).collect();
    match words.join("-") {
        none if none.is_empty() => "agent".into(),
        name => name.chars().take(64).collect(),
    }
}

/// What starts a package would take these from there. An agent may leave other files
/// in the folder that it starts in, and those harm nobody.
fn is_empty(folder: &Path) -> Result<(), CommandError> {
    let used = |name: &str| {
        let name = name.to_ascii_lowercase();
        let runs = [".exe", ".com", ".cmd", ".bat", ".ps1", ".js"];
        ["node_modules", "package.json", ".npmrc"].contains(&&*name)
            || runs.iter().any(|end| name.ends_with(end))
    };
    for entry in fs::read_dir(folder).at(folder)? {
        let name = entry.at(folder)?.file_name();
        if used(&name.to_string_lossy()) {
            return Err(error(
                ErrorCode::NotAllowed,
                &format!(
                    "The agent was not started, because {} lies where openform keeps nothing, and could run in its place.",
                    folder.join(name).display()
                ),
                "Find out what put it there. Remove it, then try again.",
            ));
        }
    }
    Ok(())
}
