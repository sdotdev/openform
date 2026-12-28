//! The public list of ACP agents, and what the user has to know about one before
//! it is installed. Nothing here installs or starts anything.

use std::collections::BTreeMap;

use openform_gate::is_hidden;
use openform_processes::Environment;
use serde::Deserialize;
use serde_json::Value as Json;

/// Kept by the makers of the protocol. They take in what publishers send them, and
/// openform has looked at none of it.
pub const SOURCE: &str = "https://cdn.agentclientprotocol.com/registry/v1/latest/registry.json";

/// The list had 78 KB in December 2026.
pub const LARGEST: usize = 4 * 1024 * 1024;
const MOST_AGENTS: usize = 2000;
/// No name, address or argument in it needs more.
const LONGEST: usize = 2000;
/// In letters. The longest one in December 2026 has 20.
pub(crate) const LONGEST_NAME: usize = 80;
/// For a version, a publisher and a licence.
const LONGEST_WORDS: usize = 200;
/// Of publishers, words after a program and settings. Someone has to read them.
const MOST_OF_EACH: usize = 20;

#[derive(Debug, Clone, PartialEq)]
pub struct Registry {
    pub agents: Vec<Listed>,
    /// Entries that openform cannot use, each with the reason.
    pub left_out: Vec<String>,
}

/// One agent, in its publisher's own words.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Listed {
    pub id: String,
    pub name: String,
    pub version: String,
    pub about: String,
    pub publishers: Vec<String>,
    pub licence: String,
    pub licence_page: Option<String>,
    pub page: Option<String>,
    /// How it can be had on this computer. Empty when it cannot.
    pub ways: Vec<Way>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Way {
    pub from: From,
    pub args: Vec<String>,
    /// Settings that the publisher wants it to be started with.
    pub environment: BTreeMap<String, String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum From {
    /// A file to download and unpack.
    Archive {
        address: String,
        /// Without it nobody can tell whether the file is the one that was published.
        sha256: Option<String>,
        /// The program's place in it, with `/` between its parts.
        program: String,
    },
    /// Started with `npx`, which downloads it, and whatever it needs, at each start
    /// that finds it missing.
    Npm { package: String },
    /// The same with `uvx`, for programs in Python.
    Python { package: String },
}

#[derive(Deserialize)]
struct Whole {
    version: String,
    agents: Vec<Json>,
}

#[derive(Deserialize)]
struct Entry {
    id: String,
    name: String,
    version: String,
    #[serde(default)]
    description: String,
    #[serde(default)]
    authors: Vec<String>,
    #[serde(default)]
    license: String,
    license_url: Option<String>,
    repository: Option<String>,
    website: Option<String>,
    distribution: Distribution,
}

#[derive(Deserialize)]
struct Distribution {
    #[serde(default)]
    binary: BTreeMap<String, Archive>,
    npx: Option<Package>,
    uvx: Option<Package>,
}

#[derive(Deserialize)]
struct Archive {
    archive: String,
    cmd: String,
    #[serde(default)]
    args: Vec<String>,
    #[serde(default)]
    env: BTreeMap<String, String>,
    sha256: Option<String>,
}

#[derive(Deserialize)]
struct Package {
    package: String,
    #[serde(default)]
    args: Vec<String>,
    #[serde(default)]
    env: BTreeMap<String, String>,
}

/// The registry's name for this computer.
pub fn system() -> String {
    let system = match std::env::consts::OS {
        "macos" => "darwin",
        other => other,
    };
    format!("{system}-{}", std::env::consts::ARCH)
}

/// Reads the list for one kind of computer, as [`system`] names it. One bad entry
/// does not hide the others.
pub fn read(text: &[u8], system: &str) -> Result<Registry, String> {
    if text.len() > LARGEST {
        return Err("The list of agents is much larger than it should be.".into());
    }
    let whole: Whole = serde_json::from_slice(text)
        .map_err(|_| "The list of agents cannot be read. Try again later.")?;
    if !whole.version.starts_with("1.") {
        return Err(format!(
            "The list of agents has a new form, {}. Update openform to read it.",
            shown(&whole.version)
        ));
    }
    let mut registry = Registry {
        agents: vec![],
        left_out: vec![],
    };
    for entry in whole.agents.into_iter().take(MOST_AGENTS) {
        let id = shown(entry["id"].as_str().unwrap_or("An agent without a name"));
        let listed = serde_json::from_value(entry)
            .map_err(|_| "something is missing in it".to_owned())
            .and_then(|entry| listed(entry, system));
        match listed {
            Ok(one) if registry.agents.iter().any(|a| a.id == one.id) => {
                registry.left_out.push(format!("{id}: it is there twice"));
            }
            Ok(one) => registry.agents.push(one),
            Err(why) => registry.left_out.push(format!("{id}: {why}")),
        }
    }
    Ok(registry)
}

fn listed(entry: Entry, system: &str) -> Result<Listed, String> {
    if !is_id(&entry.id) {
        return Err("its name cannot be used".into());
    }
    for text in [&entry.name, &entry.version, &entry.license]
        .into_iter()
        .chain(&entry.authors)
    {
        clear(text)?;
        if text.chars().count() > LONGEST_WORDS {
            return Err("a text in it is too long to show".into());
        }
    }
    if entry.name.chars().count() > LONGEST_NAME {
        return Err("its name is too long to show".into());
    }
    if entry.authors.len() > MOST_OF_EACH {
        return Err("it names too many publishers to show".into());
    }
    if entry.name.trim().is_empty() || entry.version.trim().is_empty() {
        return Err("it has no name or no version".into());
    }
    let page = |page: Option<String>| page.filter(|p| is_address(p));
    let mut ways = vec![];
    let mut binary = entry.distribution.binary;
    if let Some(found) = binary.remove(system) {
        let from = From::Archive {
            address: Some(found.archive)
                .filter(|a| is_address(a))
                .ok_or("it is not downloaded over a safe connection")?,
            sha256: found.sha256.map(checksum).transpose()?,
            program: inside(&found.cmd)?,
        };
        ways.push(way(from, found.args, found.env)?);
    }
    let packages = [
        (entry.distribution.npx, true),
        (entry.distribution.uvx, false),
    ];
    for (package, npm) in packages {
        let Some(found) = package else { continue };
        clear(&found.package)?;
        let exact = if npm {
            names_npm_version(&found.package)
        } else {
            names_python_version(&found.package)
        };
        if !exact {
            return Err("it does not say which version it starts".into());
        }
        let started = found.package.rsplit(['@', '=']).next();
        if started != Some(&*entry.version) {
            return Err("it starts another version than the one that it names".into());
        }
        let package = found.package;
        let from = if npm {
            From::Npm { package }
        } else {
            From::Python { package }
        };
        ways.push(way(from, found.args, found.env)?);
    }
    Ok(Listed {
        id: entry.id,
        name: entry.name,
        version: entry.version,
        about: shown(&entry.description),
        publishers: entry.authors,
        licence: entry.license,
        licence_page: page(entry.license_url),
        page: page(entry.website).or_else(|| page(entry.repository)),
        ways,
    })
}

fn way(
    from: From,
    args: Vec<String>,
    environment: BTreeMap<String, String>,
) -> Result<Way, String> {
    if args.len() > MOST_OF_EACH || environment.len() > MOST_OF_EACH {
        return Err("it is started with more words or settings than anyone would read".into());
    }
    let named = environment.iter().flat_map(|(name, value)| [name, value]);
    for text in args.iter().chain(named) {
        clear(text)?;
    }
    if let Some(name) = environment.keys().find(|name| is_not_its_own(name)) {
        return Err(format!(
            "it wants to set {name}, which is not its own and can change what other programs do"
        ));
    }
    Ok(Way {
        from,
        args,
        environment,
    })
}

/// Settings of the system and of common languages, not of an agent, that make a
/// program load or find something else, or trust someone else.
fn is_not_its_own(name: &str) -> bool {
    let name = name.to_ascii_uppercase();
    Environment::is_general(&name)
        || [
            "LD_",
            "DYLD_",
            "NPM_CONFIG_",
            "UV_",
            "PIP_",
            "GIT_",
            "XDG_",
            "OPENSSL_",
        ]
        .iter()
        .any(|start| name.starts_with(start))
        || [
            "NODE_OPTIONS",
            "NODE_PATH",
            "NODE_TLS_REJECT_UNAUTHORIZED",
            "REQUESTS_CA_BUNDLE",
            "CURL_CA_BUNDLE",
            "SSLKEYLOGFILE",
            "PYTHONPATH",
            "PYTHONSTARTUP",
            "PYTHONHOME",
            "PYTHONUSERBASE",
            "PERL5OPT",
            "PERL5LIB",
            "RUBYOPT",
            "RUBYLIB",
            "JAVA_TOOL_OPTIONS",
            "JDK_JAVA_OPTIONS",
            "_JAVA_OPTIONS",
            "BASH_ENV",
            "ENV",
        ]
        .contains(&&*name)
        || name.is_empty()
        || name.contains('=')
}

/// Text that the user judges an agent by must be all that is there. Letters that
/// cannot be seen, or that turn the order around, are not.
fn clear(text: &str) -> Result<(), String> {
    if text.len() > LONGEST {
        return Err("a text in it is too long to show".into());
    }
    if text.contains(is_hidden) {
        return Err("it has letters that cannot be seen".into());
    }
    Ok(())
}

fn shown(text: &str) -> String {
    let seen = text.chars().map(|c| if is_hidden(c) { ' ' } else { c });
    seen.take(LONGEST).collect()
}

pub(crate) fn is_id(id: &str) -> bool {
    let plain = |b: u8| b.is_ascii_lowercase() || b.is_ascii_digit();
    // It names a folder, and Windows keeps these for itself, whatever follows a dot.
    let first = id.split('.').next().unwrap_or_default();
    let kept = ["con", "prn", "aux", "nul"].contains(&first)
        || ["com", "lpt"].iter().any(|port| {
            let number = first.strip_prefix(port);
            number.is_some_and(|n| n.len() == 1 && n.as_bytes()[0].is_ascii_digit())
        });
    (1..=64).contains(&id.len())
        && !kept
        && id.bytes().all(|b| plain(b) || b"-_.".contains(&b))
        && id.bytes().next().is_some_and(plain)
        && id.bytes().next_back().is_some_and(plain)
}

fn is_address(address: &str) -> bool {
    address.starts_with("https://")
        && address.len() <= LONGEST
        && address.bytes().all(|b| b.is_ascii_graphic())
        // A name before an "@" looks like the host and is not.
        && !address[8..].split('/').next().unwrap_or("").contains('@')
}

fn checksum(sum: String) -> Result<String, String> {
    if sum.len() == 64 && sum.bytes().all(|b| b.is_ascii_hexdigit()) {
        return Ok(sum.to_ascii_lowercase());
    }
    Err("its checksum is not one".into())
}

/// Where the program is in the archive. It never leads out of it.
fn inside(cmd: &str) -> Result<String, String> {
    clear(cmd)?;
    let cmd = cmd.replace('\\', "/");
    let parts: Vec<_> = cmd.split('/').filter(|p| !["", "."].contains(p)).collect();
    if cmd.starts_with('/') || cmd.contains(':') || parts.contains(&"..") || parts.is_empty() {
        return Err("its program is not inside what is downloaded".into());
    }
    Ok(parts.join("/"))
}

/// `name@1.2.3` or `@scope/name@1.2.3`, from the public npm registry. A tag such as
/// `latest`, or a range such as `1.2`, would start something else tomorrow. So could
/// an address, or `user/name`, which npm takes from GitHub.
fn names_npm_version(package: &str) -> bool {
    let (scope, rest) = match package.strip_prefix('@').map(|p| p.split_once('/')) {
        Some(Some((scope, rest))) => (scope, rest),
        Some(None) => return false,
        None => ("none", package),
    };
    let Some((name, version)) = rest.split_once('@') else {
        return false;
    };
    let numbers = version.split(['-', '+']).next().unwrap_or("");
    is_package(scope)
        && is_package(name)
        && numbers.split('.').count() == 3
        && numbers.split('.').all(is_number)
        && version
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b".-+".contains(&b))
}

/// `name==1.2.3`, or `name@1.2.3` as `uvx` also takes it.
fn names_python_version(package: &str) -> bool {
    let parts = package.split_once("==").or_else(|| package.split_once('@'));
    let Some((name, version)) = parts else {
        return false;
    };
    // Python counts `1.2` and `1.2.0` as one version, and has ends such as `1.2rc1`.
    is_package(name)
        && version.split('.').next().is_some_and(is_number)
        && !version.ends_with('.')
        && version
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'.')
}

fn is_package(name: &str) -> bool {
    name.bytes()
        .next()
        .is_some_and(|b| b.is_ascii_alphanumeric())
        && name
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"-_.".contains(&b))
}

fn is_number(text: &str) -> bool {
    !text.is_empty() && text.bytes().all(|b| b.is_ascii_digit())
}
