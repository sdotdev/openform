//! Keys and passwords. The system's own keychain keeps them: Keychain on macOS,
//! Credential Manager on Windows, and the Secret Service on Linux.

use std::collections::HashMap;
use std::fmt;
use std::sync::{Arc, Mutex, PoisonError};

use keyring_core::{CredentialStore, Entry, Error};
use zeroize::Zeroizing;

use crate::wanted::plain as visible;

/// The name that the user sees in the system's keychain.
const SERVICE: &str = "openform";
/// Windows takes no more, so nor does any other system.
const LONGEST: usize = 2560;

/// A key or password. It has no `Serialize`, and shows nothing when it is
/// printed, so it cannot reach a log, an event or a file by accident.
#[derive(Clone)]
pub struct Secret(Zeroizing<String>);

impl Secret {
    pub fn new(text: String) -> Self {
        Self(Zeroizing::new(text))
    }

    /// The secret itself. Give it only to what needs it.
    pub fn reveal(&self) -> &str {
        &self.0
    }
}

impl fmt::Debug for Secret {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("Secret(hidden)")
    }
}

/// Takes these secrets out of a text that is about to be saved or shown, also
/// where JSON or a web address wrote them differently.
///
/// It needs the whole text, because a secret can lie across two pieces.
pub fn hide(text: &str, secrets: &[Secret]) -> String {
    let mut forms: Vec<Zeroizing<String>> = vec![];
    for secret in secrets.iter().filter(|s| !s.reveal().trim().is_empty()) {
        let plain = secret.reveal();
        let json = serde_json::to_string(plain).unwrap_or_default();
        let web = |upper: bool| {
            let code = |b: u8| match b {
                b if b.is_ascii_alphanumeric() || b"-._~".contains(&b) => char::from(b).to_string(),
                b if upper => format!("%{b:02X}"),
                b => format!("%{b:02x}"),
            };
            Zeroizing::new(plain.bytes().map(code).collect::<String>())
        };
        forms.push(Zeroizing::new(plain.to_owned()));
        forms.push(Zeroizing::new(json.trim_matches('"').to_owned()));
        for web in [web(true), web(false)] {
            // A form on a web page writes a space as a plus.
            forms.push(Zeroizing::new(web.replace("%20", "+")));
            forms.push(web);
        }
        // As the gate writes letters that cannot be seen, and as an error quotes that.
        let written = Zeroizing::new(visible(plain));
        let quoted = Zeroizing::new(format!("{:?}", *written));
        forms.push(Zeroizing::new(quoted.trim_matches('"').to_owned()));
        forms.push(written);
    }
    // The longest first, or one secret inside another would leave the rest.
    forms.sort_by_key(|form| std::cmp::Reverse(form.len()));
    let mut out = text.to_owned();
    for form in &forms {
        if out.contains(form.as_str()) {
            out = out.replace(form.as_str(), "[hidden]");
        }
    }
    out
}

#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
pub enum KeychainError {
    #[error("the system's keychain cannot be used: {0}. Unlock or set it up, then try again")]
    NotAvailable(String),
    #[error(
        "a secret needs a name of plain letters, digits, dots and dashes, and between 1 and {LONGEST} bytes"
    )]
    NotUsable,
    #[error("the keychain holds more than one secret for {0}. Remove the extra one there")]
    Several(String),
    /// Something else wrote it.
    #[error("what the keychain holds for {0} is not text. Remove it there and enter it again")]
    NotText(String),
}

/// Somewhere that secrets are kept. There is no file to fall back on: without a
/// keychain the user is told, and nothing is saved.
pub trait Keychain: Send + Sync {
    fn save(&self, name: &str, secret: &Secret) -> Result<(), KeychainError>;
    fn read(&self, name: &str) -> Result<Option<Secret>, KeychainError>;
    /// Also right when there is none.
    fn forget(&self, name: &str) -> Result<(), KeychainError>;
}

fn check(name: &str, secret: Option<&Secret>) -> Result<(), KeychainError> {
    let named = (1..=100).contains(&name.len())
        && name
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b".-_".contains(&b));
    let fits = secret.is_none_or(|s| (1..=LONGEST).contains(&s.reveal().len()));
    (named && fits)
        .then_some(())
        .ok_or(KeychainError::NotUsable)
}

/// The system's own keychain.
pub struct System(Arc<CredentialStore>);

impl System {
    pub fn open() -> Result<Self, KeychainError> {
        #[cfg(target_os = "macos")]
        let store = apple_native_keyring_store::keychain::Store::new();
        #[cfg(windows)]
        let store = windows_native_keyring_store::Store::new();
        #[cfg(target_os = "linux")]
        let store = dbus_secret_service_keyring_store::Store::new();
        Ok(Self(store.map_err(|e| told("openform", &e))?))
    }

    fn entry(&self, name: &str) -> Result<Entry, KeychainError> {
        Entry::new_in_store(&self.0, SERVICE, name).map_err(|e| told(name, &e))
    }
}

/// Some of these errors carry what the keychain held, so only the parts known
/// to be safe are passed on.
fn told(name: &str, error: &Error) -> KeychainError {
    match error {
        Error::PlatformFailure(why) | Error::NoStorageAccess(why) => {
            KeychainError::NotAvailable(why.to_string())
        }
        Error::Ambiguous(_) => KeychainError::Several(name.into()),
        Error::BadEncoding(_) | Error::BadDataFormat(..) => KeychainError::NotText(name.into()),
        Error::TooLong(..) | Error::Invalid(..) => KeychainError::NotUsable,
        _ => KeychainError::NotAvailable("it gave an answer that openform does not know".into()),
    }
}

impl Keychain for System {
    fn save(&self, name: &str, secret: &Secret) -> Result<(), KeychainError> {
        check(name, Some(secret))?;
        // As bytes, because Windows would store text at twice the size.
        self.entry(name)?
            .set_secret(secret.reveal().as_bytes())
            .map_err(|e| told(name, &e))
    }

    fn read(&self, name: &str) -> Result<Option<Secret>, KeychainError> {
        check(name, None)?;
        match self.entry(name)?.get_secret() {
            Ok(bytes) => String::from_utf8(bytes)
                .map(|text| Some(Secret::new(text)))
                .map_err(|_| KeychainError::NotText(name.into())),
            Err(Error::NoEntry) => Ok(None),
            Err(e) => Err(told(name, &e)),
        }
    }

    fn forget(&self, name: &str) -> Result<(), KeychainError> {
        check(name, None)?;
        match self.entry(name)?.delete_credential() {
            Ok(()) | Err(Error::NoEntry) => Ok(()),
            Err(e) => Err(told(name, &e)),
        }
    }
}

/// Keeps secrets until openform closes, for tests.
#[derive(Default)]
pub struct Memory(Mutex<HashMap<String, Secret>>);

impl Keychain for Memory {
    fn save(&self, name: &str, secret: &Secret) -> Result<(), KeychainError> {
        check(name, Some(secret))?;
        let mut all = self.0.lock().unwrap_or_else(PoisonError::into_inner);
        all.insert(name.into(), secret.clone());
        Ok(())
    }

    fn read(&self, name: &str) -> Result<Option<Secret>, KeychainError> {
        check(name, None)?;
        let all = self.0.lock().unwrap_or_else(PoisonError::into_inner);
        Ok(all.get(name).cloned())
    }

    fn forget(&self, name: &str) -> Result<(), KeychainError> {
        check(name, None)?;
        let mut all = self.0.lock().unwrap_or_else(PoisonError::into_inner);
        all.remove(name);
        Ok(())
    }
}
