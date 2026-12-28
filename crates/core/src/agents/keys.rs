//! The user's own keys for agent programs. The system's keychain keeps them, and
//! nothing else ever does. Beside it is a list that only says for which programs
//! there is one, and since when, so that a screen can be drawn without opening the
//! keychain.

use std::collections::BTreeMap;
use std::path::Path;
use std::sync::Arc;
use std::{fs, io};

use jiff::Timestamp;
use openform_adapters::Provider;
use openform_contracts::command::{CommandError, ErrorCode};
use openform_contracts::connection::TypedKey;
use openform_gate::{Keychain, KeychainError, Secret, System};

use super::{error, save};

type Listed = BTreeMap<String, Timestamp>;

/// Nobody sells a longer one.
const LONGEST: usize = 1000;

pub struct Keys {
    /// Tests bring their own. The system's is opened each time, because the user can
    /// unlock it meanwhile.
    pub keychain: Option<Arc<dyn Keychain>>,
}

/// The programs whose key openform keeps. Codex keeps its key itself.
pub fn keeps(provider: Provider) -> bool {
    provider == Provider::Claude
}

impl Keys {
    fn open(&self) -> Result<Arc<dyn Keychain>, KeychainError> {
        match &self.keychain {
            Some(keychain) => Ok(keychain.clone()),
            None => Ok(Arc::new(System::open()?)),
        }
    }

    pub fn keep(&self, list: &Path, provider: Provider, key: TypedKey) -> Result<(), CommandError> {
        let key = Secret::new(key.0);
        let title = provider.title();
        if !keeps(provider) {
            return Err(error(
                ErrorCode::NotSupported,
                &format!("openform keeps no key for {title}."),
                provider.facts().sign_in,
            ));
        }
        let key = Secret::new(key.reveal().trim().to_owned());
        check(provider, key.reveal())?;
        // On the list first. If openform ends in between, the screen shows a key, and
        // removing it there removes whatever was kept.
        let before = read(list)?;
        let mut now = before.clone();
        now.insert(provider.name().into(), Timestamp::now());
        save(list, &now)?;
        let kept = self
            .open()
            .and_then(|keychain| keychain.save(&name(provider), &key));
        kept.map_err(|why| {
            // Whatever was there before is there still.
            let _ = save(list, &before);
            told("openform did not keep the key", &why)
        })
    }

    pub fn forget(&self, list: &Path, provider: Provider) -> Result<(), CommandError> {
        let mut listed = read(list)?;
        if !listed.contains_key(provider.name()) {
            return Ok(());
        }
        self.open()
            .and_then(|keychain| keychain.forget(&name(provider)))
            .map_err(|why| told("openform could not remove the key", &why))?;
        listed.remove(provider.name());
        save(list, &listed)
    }

    /// For the program that it is for, at its start.
    pub fn give(&self, list: &Path, provider: Provider) -> Result<Secret, CommandError> {
        let title = provider.title();
        let none = || {
            error(
                ErrorCode::NotAllowed,
                &format!("You chose to use a key for {title}, and openform has none."),
                "Add your key in Settings, then try again.",
            )
        };
        if !read(list)?.contains_key(provider.name()) {
            return Err(none());
        }
        self.open()
            .and_then(|keychain| keychain.read(&name(provider)))
            .map_err(|why| told("openform could not read your key", &why))?
            .ok_or_else(none)
    }
}

/// Since when there is one. A list that cannot be read is told where a key is used.
pub fn since(list: &Path, provider: Provider) -> Option<Timestamp> {
    read(list).ok()?.get(provider.name()).copied()
}

/// What the user sees in the system's keychain, beside "openform".
fn name(provider: Provider) -> String {
    format!("{}-key", provider.name())
}

/// Never says what was typed.
fn check(provider: Provider, key: &str) -> Result<(), CommandError> {
    let refused = |message: &str, next: &str| Err(error(ErrorCode::Invalid, message, next));
    if key.is_empty() {
        return refused(
            "There is no key in the field.",
            "Paste your key, then press Keep.",
        );
    }
    if !(8..=LONGEST).contains(&key.len()) || !key.bytes().all(|b| b.is_ascii_graphic()) {
        return refused(
            "This does not look like a key. A key is one long word of plain letters, digits and signs.",
            "Copy the whole key once more from its maker's page.",
        );
    }
    // What signing in to a plan leaves. Anthropic lets no other app hold one.
    if provider == Provider::Claude && key.starts_with("sk-ant-oat") {
        return refused(
            "This is a sign-in to a Claude plan and not an API key. openform may not keep it.",
            "Make an API key in the Claude Console, and paste that.",
        );
    }
    Ok(())
}

fn read(list: &Path) -> Result<Listed, CommandError> {
    match fs::read(list) {
        Err(why) if why.kind() == io::ErrorKind::NotFound => Ok(Listed::new()),
        read => read
            .map_err(|why| why.to_string())
            .and_then(|text| serde_json::from_slice(&text).map_err(|why| why.to_string()))
            .map_err(|why| {
                error(
                    ErrorCode::Damaged,
                    &format!("openform could not read for which programs it keeps a key: {why}."),
                    &format!(
                        "Remove {}, and remove what is named \"openform\" in your system's keychain. Then add your keys again.",
                        list.display()
                    ),
                )
            }),
    }
}

/// The keychain's errors never hold what it keeps.
fn told(what: &str, why: &KeychainError) -> CommandError {
    let code = match why {
        KeychainError::NotAvailable(_) => ErrorCode::NotSupported,
        _ => ErrorCode::Internal,
    };
    error(
        code,
        &format!("{what}: {why}."),
        "openform keeps keys nowhere else.",
    )
}
