//! What the user chose for each agent program: whether openform may use it, and
//! who pays. It is kept in openform's own folder, never in a project, because a
//! project can come from anyone.

use std::collections::BTreeMap;
use std::path::Path;
use std::{fs, io};

use openform_adapters::{Access, Provider, setup::Crew};
use openform_contracts::command::{CommandError, ErrorCode};
use serde::{Deserialize, Serialize};

use super::error;

/// Who pays. OpenCode has no such choice, because each of its models has its own.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Pays {
    Plan,
    Key,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Choice {
    pub on: bool,
    pub pays: Option<Pays>,
    /// Whether a crew may use the user's plan, where that is a risk.
    pub crew_on_plan: bool,
}

/// How the program may be started, or why it may not.
pub fn access(file: &Path, provider: Provider, crew: bool) -> Result<Access, CommandError> {
    let name = provider.title();
    let not_allowed = |message: String, next: &str| error(ErrorCode::NotAllowed, &message, next);
    let choices: BTreeMap<String, Choice> = match fs::read(file) {
        Err(why) if why.kind() == io::ErrorKind::NotFound => BTreeMap::new(),
        // Never a guess: it decides who pays.
        read => read
            .map_err(|why| why.to_string())
            .and_then(|text| serde_json::from_slice(&text).map_err(|why| why.to_string()))
            .map_err(|why| {
                error(
                    ErrorCode::Damaged,
                    &format!("openform could not read which agent programs you turned on: {why}."),
                    &format!("Remove {} and choose again.", file.display()),
                )
            })?,
    };
    let choice = choices.get(provider.name());
    let facts = provider.facts();
    if !choice.map_or(facts.on_by_default, |choice| choice.on) {
        return Err(not_allowed(
            format!("{name} is turned off in openform."),
            "Turn it on first, or use another agent program.",
        ));
    }
    let access = match choice.and_then(|choice| choice.pays) {
        _ if provider == Provider::OpenCode => Access::AsSetUp,
        Some(Pays::Plan) => Access::Account,
        Some(Pays::Key) => Access::Key,
        None => {
            return Err(not_allowed(
                format!("openform has to know whether {name} may use your plan or a key."),
                "This version of openform cannot ask you that yet. Use OpenCode for now.",
            ));
        }
    };
    let agreed = choice.is_some_and(|choice| choice.crew_on_plan);
    if let Crew::KeyUnlessAgreed(why) = facts.crew
        && crew
        && access == Access::Account
        && !agreed
    {
        return Err(not_allowed(
            format!(
                "A crew may not use your plan for {name}, because you have not allowed it. {why}"
            ),
            "Choose a key for it, or allow this if you accept the risk.",
        ));
    }
    Ok(access)
}
