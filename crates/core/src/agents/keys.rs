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
use openform_gate::{Keychain, KeychainError, Memory, Secret, System};

use super::{error, save};

type Listed = BTreeMap<String, Timestamp>;

/// Nobody sells a longer one.
const LONGEST: usize = 1000;

/// How the keychain is opened: anew each time, because the user can unlock it or set
/// it up meanwhile.
pub type Opening = Arc<dyn Fn() -> Result<Arc<dyn Keychain>, KeychainError> + Send + Sync>;

pub fn system() -> Opening {
    Arc::new(|| Ok(Arc::new(System::open()?)))
}

/// For tests.
pub fn in_memory() -> Opening {
    let keychain = Arc::new(Memory::default());
    Arc::new(move || Ok(keychain.clone()))
}

pub struct Keys {
    pub open: Opening,
}

/// The programs whose key openform keeps. Codex keeps its key itself.
pub fn keeps(provider: Provider) -> bool {
    provider == Provider::Claude
}

impl Keys {
    /// `changed` is called as soon as the keychain may hold something else than before.
    pub fn keep(
        &self,
        list: &Path,
        provider: Provider,
        key: TypedKey,
        changed: impl FnOnce(),
    ) -> Result<(), CommandError> {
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
        let what = "openform did not keep the key";
        // Without a keychain nothing is touched, and nothing is listed.
        let keychain = (self.open)().map_err(|why| told(what, &why))?;
        // On the list first. If openform ends in between, the screen shows a key, and
        // removing it there removes whatever was kept.
        let mut listed = read(list)?;
        let earlier = listed.contains_key(provider.name());
        listed.insert(provider.name().into(), Timestamp::now());
        save(list, &listed)?;
        let name = name(provider);
        let kept = keychain.save(&name, &key);
        changed();
        let Err(why) = kept else { return Ok(()) };
        // It can have kept the key and answered with an error all the same. What is not
        // certainly gone stays on the list, so that the user can remove it.
        if earlier {
            // The user may only have closed the question to unlock it. Then the earlier
            // key is as good as before, and nobody asked to remove it.
            return Err(error(
                ErrorCode::Internal,
                &format!(
                    "Your system's keychain did not say that it kept the new key: {why}. The earlier key is most likely there still."
                ),
                "Try again. Or press \"Remove the key\", so that nothing is left there.",
            ));
        }
        match keychain.forget(&name) {
            Ok(()) => {
                listed.remove(provider.name());
                save(list, &listed)?;
                Err(told(
                    "openform did not keep the key, and has none now",
                    &why,
                ))
            }
            Err(_) => Err(error(
                ErrorCode::Internal,
                &format!("Your system's keychain did not say that it kept the key: {why}."),
                "Press \"Remove the key\", so that nothing is left there, then try again.",
            )),
        }
    }

    /// Asks the keychain also when no key is listed, because the list is an ordinary
    /// file that can be lost. Gives false when the keychain could not be asked, and
    /// nothing says that there was a key.
    pub fn forget(
        &self,
        list: &Path,
        provider: Provider,
        changed: impl FnOnce(),
    ) -> Result<bool, CommandError> {
        if !keeps(provider) {
            return Ok(true);
        }
        // One that cannot be read may have had it.
        let read = read(list);
        let listed = read
            .as_ref()
            .map_or(true, |listed| listed.contains_key(provider.name()));
        let what = if listed {
            "openform could not remove the key, so it is there still"
        } else {
            "openform could not ask your system's keychain whether a key of openform's is left"
        };
        let keychain = match (self.open)() {
            // Most likely there is none, as on a server. It can also be down for now.
            Err(KeychainError::NotAvailable(_)) if !listed => return Ok(false),
            open => open.map_err(|why| told(what, &why))?,
        };
        let gone = keychain.forget(&name(provider));
        changed();
        gone.map_err(|why| told(what, &why))?;
        if !listed {
            return Ok(true);
        }
        // Instead of a list that cannot be read there is a new one. It would have to
        // look for the others in the keychain if openform kept more than one key.
        let mut listed = read.unwrap_or_default();
        listed.remove(provider.name());
        save(list, &listed).map_err(|why| CommandError {
            message: format!(
                "The key is out of your system's keychain, but openform could not write its list of keys. {}",
                why.message
            ),
            next_step: format!("Remove {} yourself.", list.display()),
            ..why
        })?;
        Ok(true)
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
        (self.open)()
            .and_then(|keychain| keychain.read(&name(provider)))
            .map_err(|why| told("openform could not read your key", &why))?
            .ok_or_else(none)
    }
}

/// Since when there is one. Of a list that cannot be read only its own age is known.
/// The key is shown all the same, or nobody could remove it.
pub fn since(list: &Path, provider: Provider) -> Option<Timestamp> {
    match read(list) {
        Ok(listed) => listed.get(provider.name()).copied(),
        Err(_) if keeps(provider) => {
            let written = fs::metadata(list).and_then(|file| file.modified());
            let written = written.ok().and_then(|at| Timestamp::try_from(at).ok());
            Some(written.unwrap_or_else(Timestamp::now))
        }
        Err(_) => None,
    }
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
                    "Press \"Remove the key\" in Settings, then add your key again.",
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
