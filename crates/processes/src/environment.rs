//! What a program gets to know about the user's computer.

use std::collections::BTreeMap;
use std::ffi::{OsStr, OsString};
use std::fmt;

/// The only variables that a program gets. Anything not named here can hold a
/// password or a key, so a program gets nothing by accident.
const KEPT: &[&str] = &[
    // Where things are.
    "PATH",
    "HOME",
    "USER",
    "LOGNAME",
    "SHELL",
    "TMPDIR",
    // Language and time.
    "LANG",
    "LANGUAGE",
    "TZ",
    // A desktop, for a program that opens the browser to sign in.
    "DISPLAY",
    "WAYLAND_DISPLAY",
    "XAUTHORITY",
    "XDG_RUNTIME_DIR",
    "DBUS_SESSION_BUS_ADDRESS",
    "XDG_CONFIG_HOME",
    "XDG_DATA_HOME",
    "XDG_CACHE_HOME",
    "XDG_STATE_HOME",
    "XDG_DATA_DIRS",
    "XDG_CURRENT_DESKTOP",
    // Windows. Many programs do not start without some of these.
    "SYSTEMROOT",
    "SYSTEMDRIVE",
    "WINDIR",
    "COMSPEC",
    "PATHEXT",
    "TEMP",
    "TMP",
    "USERNAME",
    "USERPROFILE",
    "HOMEDRIVE",
    "HOMEPATH",
    "APPDATA",
    "LOCALAPPDATA",
    "PROGRAMDATA",
    "PROGRAMFILES",
    "PROGRAMFILES(X86)",
    "PROGRAMW6432",
    "COMMONPROGRAMFILES",
    "NUMBER_OF_PROCESSORS",
    "PROCESSOR_ARCHITECTURE",
    // Certificates of a company network.
    "SSL_CERT_FILE",
    "SSL_CERT_DIR",
    "NODE_EXTRA_CA_CERTS",
];
/// Kept as well, unless they hold a password.
const PROXIES: &[&str] = &["HTTP_PROXY", "HTTPS_PROXY", "ALL_PROXY", "NO_PROXY"];

#[derive(Clone, Default, PartialEq, Eq)]
pub struct Environment(BTreeMap<OsString, OsString>);

impl Environment {
    /// What a program needs from openform's own environment, and nothing else.
    pub fn clean() -> Self {
        Self::pick(std::env::vars_os())
    }

    fn pick(all: impl IntoIterator<Item = (OsString, OsString)>) -> Self {
        let kept = |name: &OsStr, value: &OsStr| {
            let Some(name) = name.to_str() else {
                return false;
            };
            if PROXIES.contains(&&*name.to_ascii_uppercase()) {
                // "http://user:password@host". Without text there is no telling.
                return value.to_str().is_some_and(|v| !v.contains('@'));
            }
            Self::is_general(name)
        };
        Self(all.into_iter().filter(|(n, v)| kept(n, v)).collect())
    }

    /// Whether this is one of the computer's own settings, which every program gets.
    pub fn is_general(name: &str) -> bool {
        let name = name.to_ascii_uppercase();
        KEPT.contains(&&*name) || PROXIES.contains(&&*name) || name.starts_with("LC_")
    }

    /// Adds one that this program needs, such as its own settings.
    #[must_use]
    pub fn with(mut self, name: impl Into<OsString>, value: impl Into<OsString>) -> Self {
        self.set(name.into(), value.into(), cfg!(windows));
        self
    }

    /// Takes these out, such as a key that this program has no use for.
    #[must_use]
    pub fn without(mut self, names: &[&str]) -> Self {
        self.0
            .retain(|n, _| !names.iter().any(|name| n.eq_ignore_ascii_case(name)));
        self
    }

    /// Windows takes "PATH" and "Path" for one name, and keeps whichever it likes.
    fn set(&mut self, name: OsString, value: OsString, one_case: bool) {
        if one_case {
            self.0.retain(|n, _| !n.eq_ignore_ascii_case(&name));
        }
        self.0.insert(name, value);
    }

    /// The names that [`Environment::clean`] would not give, or not with this value.
    /// Some, such as `LD_PRELOAD`, change what a program does.
    pub fn added(&self) -> Vec<&OsStr> {
        let clean = Self::clean();
        let added = self.0.iter().filter(|(n, v)| clean.0.get(*n) != Some(v));
        added.map(|(name, _)| name.as_os_str()).collect()
    }

    pub fn get(&self, name: &str) -> Option<&OsStr> {
        self.0.get(OsStr::new(name)).map(OsString::as_os_str)
    }

    pub(crate) fn iter(&self) -> impl Iterator<Item = (&OsString, &OsString)> {
        self.0.iter()
    }
}

/// Names only. A value may be a key that was added on purpose.
impl fmt::Debug for Environment {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_set().entries(self.0.keys()).finish()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_program_gets_only_what_it_needs() {
        let all = [
            ("PATH", "/bin"),
            ("Path", "C:\\"),
            ("LC_ALL", "C.UTF-8"),
            ("https_proxy", "http://proxy:3128"),
            ("HTTP_PROXY", "http://me:secret@proxy:3128"),
            ("OPENAI_API_KEY", "secret"),
            ("AWS_SECRET_ACCESS_KEY", "secret"),
            ("GITHUB_TOKEN", "secret"),
            ("SSH_AUTH_SOCK", "/tmp/agent"),
            ("LD_PRELOAD", "/tmp/x.so"),
            ("DYLD_INSERT_LIBRARIES", "/tmp/x.dylib"),
            ("NODE_OPTIONS", "--require /tmp/x.js"),
        ];
        let clean = Environment::pick(all.map(|(n, v)| (n.into(), v.into())));
        let names: Vec<_> = clean.iter().map(|(n, _)| n.to_str().unwrap()).collect();
        assert_eq!(names, ["LC_ALL", "PATH", "Path", "https_proxy"]);
    }

    #[test]
    fn on_windows_a_name_is_one_name_in_any_case() {
        for (one_case, names) in [(true, &["PATH"][..]), (false, &["PATH", "Path"])] {
            let mut all = Environment::pick([("Path".into(), "old".into())]);
            all.set("PATH".into(), "new".into(), one_case);
            let found: Vec<_> = all.iter().map(|(n, _)| n.to_str().unwrap()).collect();
            assert_eq!(found, names);
        }
    }

    #[test]
    fn a_value_never_reaches_a_log() {
        let shown = format!("{:?}", Environment::default().with("KEY", "secret"));
        assert!(
            shown.contains("KEY") && !shown.contains("secret"),
            "{shown}"
        );
    }
}
