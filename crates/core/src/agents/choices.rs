//! What the user chose for each agent program: whether openform may use it, and
//! who pays. It is kept in openform's own folder, never in a project, because a
//! project can come from anyone.

use std::collections::BTreeMap;
use std::path::Path;
use std::{fs, io};

use openform_adapters::{Access, Provider, setup::Crew};
use openform_contracts::command::{CommandError, ErrorCode};
use openform_contracts::connection::{ConnectionChoice, Pays};

use super::{error, save};

type Choices = BTreeMap<String, ConnectionChoice>;

fn read(file: &Path) -> Result<Choices, CommandError> {
    match fs::read(file) {
        Err(why) if why.kind() == io::ErrorKind::NotFound => Ok(Choices::new()),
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
            }),
    }
}

/// What holds now for each program: those in [`Provider::ALL`], in that order, and
/// then `others`.
pub fn all(
    file: &Path,
    others: Vec<Provider>,
) -> Result<Vec<(Provider, ConnectionChoice)>, CommandError> {
    let mut choices = read(file)?;
    let of = |provider: Provider| {
        let choice = choices.remove(provider.name());
        let choice = choice.unwrap_or(ConnectionChoice {
            on: provider.facts().on_by_default,
            pays: None,
            accepts_plan_risk: false,
            crew_on_plan: false,
        });
        (provider, choice)
    };
    Ok(Provider::ALL.into_iter().chain(others).map(of).collect())
}

/// Keeps what the user chose.
pub fn choose(
    file: &Path,
    provider: Provider,
    mut choice: ConnectionChoice,
) -> Result<(), CommandError> {
    let name = provider.title();
    match choice.pays {
        Some(_) if !asks_who_pays(provider) => {
            return Err(error(
                ErrorCode::Invalid,
                &format!(
                    "{name} has no plan or key of its own to choose. Each of its models has one."
                ),
                "Set that up in the program itself.",
            ));
        }
        Some(Pays::Key) if !takes_key(provider) => {
            return Err(error(
                ErrorCode::NotSupported,
                "This version of openform cannot keep a key yet.",
                "Use another agent program for now.",
            ));
        }
        _ => {}
    }
    if let Some(error) = without_a_yes(provider, &choice) {
        return Err(error);
    }
    // A yes to a warning that nobody was shown is none. It must not count when a
    // later version has one.
    let warned = provider.facts().plan_warning.is_some();
    choice.accepts_plan_risk &= warned && choice.pays == Some(Pays::Plan);
    // Whoever goes to a key and comes back is asked anew.
    choice.crew_on_plan &= provider.facts().crew != Crew::Yes && choice.pays == Some(Pays::Plan);
    let mut choices = read(file)?;
    choices.insert(provider.name().into(), choice);
    save(file, &choices)
}

/// As if the user had never chosen anything for it.
pub fn forget(file: &Path, provider: Provider) -> Result<(), CommandError> {
    let mut choices = read(file)?;
    choices.remove(provider.name());
    save(file, &choices)
}

pub fn asks_who_pays(provider: Provider) -> bool {
    !matches!(provider, Provider::OpenCode | Provider::Other(_))
}

/// Codex can hold a key itself, and openform keeps the others.
pub fn takes_key(provider: Provider) -> bool {
    provider == Provider::Codex || super::keys::keeps(provider)
}

/// Whoever reads the warning says yes to it, and nobody else.
fn without_a_yes(provider: Provider, choice: &ConnectionChoice) -> Option<CommandError> {
    let why = provider.facts().plan_warning?;
    (choice.pays == Some(Pays::Plan) && !choice.accepts_plan_risk).then(|| {
        error(
            ErrorCode::NotAllowed,
            &format!(
                "openform does not use your plan for {} before you accepted a risk. {why}",
                provider.title()
            ),
            "Choose a key, or choose your plan again if you accept the risk.",
        )
    })
}

/// How the program may be started, or why it may not.
pub fn access(file: &Path, provider: Provider, crew: bool) -> Result<Access, CommandError> {
    let name = provider.title();
    let not_allowed = |message: String, next: &str| error(ErrorCode::NotAllowed, &message, next);
    let choices = read(file)?;
    let choice = choices.get(provider.name());
    let facts = provider.facts();
    if !choice.map_or(facts.on_by_default, |choice| choice.on) {
        return Err(not_allowed(
            format!("{name} is turned off in openform."),
            "Turn it on first, or use another agent program.",
        ));
    }
    if let Some(error) = choice.and_then(|choice| without_a_yes(provider, choice)) {
        return Err(error);
    }
    let access = match choice.and_then(|choice| choice.pays) {
        _ if !asks_who_pays(provider) => Access::AsSetUp,
        Some(Pays::Plan) => Access::Account,
        Some(Pays::Key) => Access::Key,
        None => {
            return Err(not_allowed(
                format!("openform has to know whether {name} may use your plan or a key."),
                "Choose that in the settings for agent programs, then try again.",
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
