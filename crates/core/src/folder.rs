//! How a project becomes files, and files a project.

use cap_fs_ext::{DirExt as _, FollowSymlinks, OpenOptionsFollowExt as _};
use cap_std::ambient_authority;
use cap_std::fs::{Dir, OpenOptions};
use std::collections::BTreeMap;
use std::fs;
use std::io::{self, Read as _};
use std::path::{Path, PathBuf};
use std::str::FromStr;

use openform_contracts::artifact::Artifact;
use openform_contracts::assembly::{Instance, Joint, Wire};
use openform_contracts::id::{PartId, ProjectId};
use openform_contracts::material::{FrictionPair, Material};
use openform_contracts::path::RECORD_FOLDERS;
use openform_contracts::project::{
    Manifest, Notice, PROJECT_SCHEMA_VERSION, Part, Project, Requirement, Task,
};
use openform_contracts::simulation::Simulation;
use serde::Serialize;
use serde::de::DeserializeOwned;
use serde_json::Value as Json;

use crate::error::{At, ProjectError};

pub const MANIFEST: &str = "openform.json";
pub const BRIEF: &str = "brief.md";
pub const DOSSIER: &str = "dossier.json";
/// openform's own corner of the folder: the lock, the journal and backups.
pub const PRIVATE: &str = ".openform";
/// The rule beside what results hold. Git on Windows would otherwise change line endings.
pub const NO_NEW_LINES: &[u8] = b"* -text\n";
/// The most that one file may hold. A brief of this size is a few thousand pages.
pub const FILE_LIMIT: u64 = 16 * 1024 * 1024;

/// The files of a project, by their path inside it, always written with `/`.
pub type Files = BTreeMap<String, Vec<u8>>;

/// Whether openform may write this path. Every path read from a journal passes
/// here first, because the folder may have come from anywhere.
pub fn is_ours(path: &str) -> bool {
    if path == MANIFEST || path == BRIEF || path == DOSSIER {
        return true;
    }
    let Some((list, file)) = path.split_once('/') else {
        return false;
    };
    RECORD_FOLDERS.contains(&list)
        && file
            .strip_suffix(".json")
            .is_some_and(|id| PartId::from_str(id).is_ok())
}

pub fn locate(root: &Path, path: &str) -> PathBuf {
    path.split('/')
        .fold(root.to_owned(), |at, part| at.join(part))
}

/// Whether a path exists. Refuses a link anywhere along it, so that nothing is
/// read from or written to somewhere else.
pub fn no_link(root: &Path, path: &str) -> Result<bool, ProjectError> {
    let mut at = root.to_owned();
    for part in path.split('/') {
        at.push(part);
        match fs::symlink_metadata(&at) {
            Ok(found) if found.is_symlink() => return Err(ProjectError::Link(path.into())),
            Ok(_) => {}
            // The second is a file in the place of a folder, which Windows reports
            // like the first.
            Err(e)
                if matches!(
                    e.kind(),
                    io::ErrorKind::NotFound | io::ErrorKind::NotADirectory
                ) =>
            {
                return Ok(false);
            }
            Err(e) => return Err(e).at(path),
        }
    }
    Ok(true)
}

pub fn read_file(root: &Path, path: &str) -> Result<Option<Vec<u8>>, ProjectError> {
    if !no_link(root, path)? {
        return Ok(None);
    }
    let read = || -> io::Result<Result<Vec<u8>, &str>> {
        // Looked at before it is opened, because Windows only says "access denied"
        // about a folder in the place of a file.
        let (above, name) = path.rsplit_once('/').unwrap_or(("", path));
        if !inside(root, above)?.symlink_metadata(name)?.is_file() {
            return Ok(Err("it is not an ordinary file"));
        }
        let file = open_inside(root, path)?;
        // And again, as it may be another one by now.
        if !file.metadata()?.is_file() {
            return Ok(Err("it is not an ordinary file"));
        }
        let mut bytes = Vec::new();
        file.take(FILE_LIMIT + 1).read_to_end(&mut bytes)?;
        if bytes.len() as u64 > FILE_LIMIT {
            return Ok(Err("it is larger than 16 MB"));
        }
        Ok(Ok(bytes))
    };
    match read() {
        Ok(Ok(bytes)) => Ok(Some(bytes)),
        Ok(Err(why)) => Err(ProjectError::damaged(path, why)),
        // Another window removed it just now.
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(e).at(path),
    }
}

/// Opens a file for reading, one step at a time and following no link, so that one
/// that is put there after [`no_link`] looked leads nowhere.
fn open_inside(root: &Path, path: &str) -> io::Result<cap_std::fs::File> {
    let (above, name) = path.rsplit_once('/').unwrap_or(("", path));
    let mut options = OpenOptions::new();
    options.read(true).follow(FollowSymlinks::No);
    // Opening a named pipe would wait for ever.
    #[cfg(unix)]
    cap_std::fs::OpenOptionsExt::custom_flags(
        &mut options,
        rustix::fs::OFlags::NONBLOCK.bits().cast_signed(),
    );
    inside(root, above)?.open_with(name, &options)
}

fn inside(root: &Path, folders: &str) -> io::Result<Dir> {
    let mut at = Dir::open_ambient_dir(root, ambient_authority())?;
    for part in folders.split('/').filter(|part| !part.is_empty()) {
        at = at.open_dir_nofollow(part)?;
    }
    Ok(at)
}

/// The real names in a folder, or in the project itself when it is empty. Windows and macOS would also answer to others.
pub fn names(root: &Path, folder: &str) -> Result<Vec<String>, ProjectError> {
    if !folder.is_empty() && !no_link(root, folder)? {
        return Ok(vec![]);
    }
    let entries = match inside(root, folder).and_then(|dir| dir.entries()) {
        Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(vec![]),
        found => found.at(folder)?,
    };
    let mut names = Vec::new();
    for entry in entries {
        names.push(entry.at(folder)?.file_name().to_string_lossy().into_owned());
    }
    names.sort();
    Ok(names)
}

/// Reads every file that belongs to openform, and says which it passed over.
pub fn read_all(root: &Path) -> Result<(Files, Vec<Notice>), ProjectError> {
    read_within(root, u64::MAX)
}

/// The same, and fails when the files are larger than `most` bytes together.
pub fn read_within(root: &Path, most: u64) -> Result<(Files, Vec<Notice>), ProjectError> {
    let mut all = 0_u64;
    let mut files = Files::new();
    let mut notices = Vec::new();
    let mut paths = vec![MANIFEST.to_owned(), BRIEF.to_owned(), DOSSIER.to_owned()];
    for list in RECORD_FOLDERS {
        for name in names(root, list)? {
            let path = format!("{list}/{name}");
            if is_ours(&path) {
                paths.push(path);
            } else if name.ends_with(".json") && !name.starts_with('.') {
                // Such as "lid (conflicted copy).json", from a sync program.
                notices.push(Notice::LeftOut {
                    file: path,
                    why:
                        "Its name is not an id, which is letters, digits, hyphens and underscores."
                            .into(),
                });
            }
        }
    }
    for path in paths {
        if let Some(bytes) = read_file(root, &path)? {
            all = all.saturating_add(bytes.len() as u64);
            if all > most {
                let why = format!(
                    "the project's records are larger than {} MB together",
                    most / 1_000_000
                );
                return Err(ProjectError::damaged(&path, why));
            }
            files.insert(path, bytes);
        }
    }
    let strays: Vec<Notice> = files
        .iter()
        .filter_map(|(path, bytes)| stray(path, bytes))
        .collect();
    for notice in strays {
        if let Notice::LeftOut { file, .. } = &notice {
            files.remove(file);
        }
        notices.push(notice);
    }
    for name in names(root, "")? {
        for original in [MANIFEST, BRIEF, DOSSIER] {
            let (stem, end) = original.split_once('.').unwrap_or((original, ""));
            let middle = name.strip_prefix(stem).and_then(|n| n.strip_suffix(end));
            if middle
                .and_then(|m| m.strip_suffix('.'))
                .is_some_and(sync_adds)
            {
                notices.push(looks_like_a_copy(name.clone(), original));
            }
        }
    }
    Ok((files, notices))
}

/// Whether a sync program adds this to the name of a copy. The user's own
/// "brief-notes.md" is no copy.
fn sync_adds(text: &str) -> bool {
    // OneDrive adds the computer's name, which Windows writes in capitals.
    let computer = |name: &str| !name.is_empty() && !name.contains(char::is_lowercase);
    text.strip_prefix('-').is_some_and(computer)
        || text.starts_with(" (")
        || text.starts_with(".sync-conflict")
}

fn looks_like_a_copy(file: String, original: &str) -> Notice {
    Notice::LeftOut {
        file,
        why: format!(
            "It looks like a copy of {original}, as a sync program makes when two people change one file. Keep the one you want, under the name {original}."
        ),
    }
}

/// Says why a file in a record folder is no record of this project, if it is not.
///
/// It may be a copy: OneDrive adds the computer's name, as in
/// "lid-DESKTOP-7F3K.json", and that is a usable id. The original may be gone,
/// because someone removed that part. Or it is a file of the user's own. One that is
/// not even JSON may be a damaged record, so that is not passed over.
fn stray(path: &str, bytes: &[u8]) -> Option<Notice> {
    let (list, name) = path.split_once('/')?;
    let whole: Json = parse(bytes).ok()?;
    let records = |fields: &[&str]| fields.iter().any(|f| !whole[*f].is_null());
    match whole["id"].as_str() {
        // It has the right name, but nothing that such a record holds.
        Some(id) if name.strip_suffix(".json")? == id && !records(holds(list)) => {
            Some(Notice::LeftOut {
                file: path.into(),
                why: "It holds nothing that openform's records there do. If it is your own file, keep it in another folder.".into(),
            })
        }
        Some(id) if name.strip_suffix(".json")? == id => None,
        Some(id) => Some(looks_like_a_copy(path.into(), &format!("{list}/{id}.json"))),
        None => Some(Notice::LeftOut {
            file: path.into(),
            why: "It has no id, so it is not one of openform's records. If it is your own file, keep it in another folder.".into(),
        }),
    }
}

/// What every record in a folder holds, apart from an id and a name.
fn holds(list: &str) -> &'static [&'static str] {
    match list {
        "parts" => &["count", "mass", "pins", "settings"],
        "materials" => &["family", "properties"],
        "requirements" => &["text", "priority"],
        "tasks" => &["title", "detail", "state", "done_when"],
        "instances" => &["part_id", "place", "held"],
        "joints" => &["parent", "child", "moves"],
        "wires" => &["from", "to", "colour"],
        "friction" => &["materials", "at_rest", "sliding"],
        "simulations" => &["boards", "start", "contact", "inputs", "seconds"],
        // The last one until format 2.
        "artifacts" => &["kind", "latest", "versions"],
        _ => &[],
    }
}

pub fn json(value: &impl Serialize) -> Result<Vec<u8>, ProjectError> {
    let mut bytes =
        serde_json::to_vec_pretty(value).map_err(|e| ProjectError::Invalid(e.to_string()))?;
    bytes.push(b'\n');
    Ok(bytes)
}

pub fn encode(project: &Project) -> Result<Files, ProjectError> {
    let mut files = Files::from([
        (MANIFEST.into(), json(&project.manifest)?),
        (BRIEF.into(), project.brief.clone().into_bytes()),
    ]);
    if let Some(dossier) = &project.dossier {
        files.insert(DOSSIER.into(), json(dossier)?);
    }
    for x in &project.parts {
        files.insert(format!("parts/{}.json", x.id), json(x)?);
    }
    for x in &project.materials {
        files.insert(format!("materials/{}.json", x.id), json(x)?);
    }
    for x in &project.requirements {
        files.insert(format!("requirements/{}.json", x.id), json(x)?);
    }
    for x in &project.tasks {
        files.insert(format!("tasks/{}.json", x.id), json(x)?);
    }
    for x in &project.instances {
        files.insert(format!("instances/{}.json", x.id), json(x)?);
    }
    for x in &project.joints {
        files.insert(format!("joints/{}.json", x.id), json(x)?);
    }
    for x in &project.wires {
        files.insert(format!("wires/{}.json", x.id), json(x)?);
    }
    for x in &project.friction {
        files.insert(format!("friction/{}.json", x.id), json(x)?);
    }
    for x in &project.simulations {
        files.insert(format!("simulations/{}.json", x.id), json(x)?);
    }
    for x in &project.artifacts {
        files.insert(format!("artifacts/{}.json", x.id), json(x)?);
    }
    Ok(files)
}

/// Some Windows editors put an invisible mark at the start of a file.
pub fn parse<T: DeserializeOwned>(bytes: &[u8]) -> serde_json::Result<T> {
    serde_json::from_slice(bytes.strip_prefix(b"\xEF\xBB\xBF").unwrap_or(bytes))
}

/// Whether two files say the same, however they are laid out. A file that only
/// looks different is left as the user or their tools wrote it.
pub fn same(path: &str, a: &[u8], b: &[u8]) -> bool {
    let read = |bytes| parse::<Json>(bytes).ok();
    a == b || (path.ends_with(".json") && read(a).is_some_and(|a| Some(a) == read(b)))
}

/// The format a project was saved in.
pub fn version(files: &Files) -> Result<u32, ProjectError> {
    let bytes = files
        .get(MANIFEST)
        .ok_or_else(|| ProjectError::damaged(MANIFEST, "it is missing"))?;
    let manifest: Json = parse(bytes).map_err(|e| ProjectError::damaged(MANIFEST, e))?;
    manifest["schema_version"]
        .as_u64()
        .and_then(|v| u32::try_from(v).ok())
        .ok_or_else(|| ProjectError::damaged(MANIFEST, "it has no schema_version"))
}

/// Whether its records fit together.
pub fn fits(project: &Project) -> Result<(), ProjectError> {
    let bad = |bad| ProjectError::damaged("The project", bad);
    project.check().map_err(bad)
}

/// Reads a project in the current format. Anything unexpected is an error, because the
/// next save would lose it. Does not ask whether the records fit together.
pub fn decode_each(files: &Files) -> Result<Project, ProjectError> {
    decode_with(files, &mut strictly)
}

fn strictly(path: &str, why: String) -> Result<(), ProjectError> {
    match why.strip_prefix(EXTRA) {
        Some(field) => Err(ProjectError::UnknownField {
            file: path.into(),
            field: field.into(),
        }),
        None => Err(ProjectError::damaged(path, why)),
    }
}

/// Reads what it can of a project that holds something unknown, to look at only.
pub fn decode_loosely(files: &Files, notices: &mut Vec<Notice>) -> Result<Project, ProjectError> {
    decode_with(files, &mut |path, why| {
        // Without its name and id there is nothing to show.
        if path == MANIFEST && !why.starts_with(EXTRA) {
            return Err(ProjectError::Damaged {
                file: path.into(),
                why,
            });
        }
        let why = match why.strip_prefix(EXTRA) {
            Some(field) => format!("openform does not know \"{field}\" in it."),
            None => why,
        };
        notices.push(Notice::LeftOut {
            file: path.into(),
            why,
        });
        Ok(())
    })
}

/// Marks a complaint about a field that is not known, and comes before its name.
const EXTRA: &str = "unknown field: ";

type Complain<'a> = &'a mut dyn FnMut(&str, String) -> Result<(), ProjectError>;

fn decode_with(files: &Files, complain: Complain) -> Result<Project, ProjectError> {
    let manifest: Manifest = read(files, MANIFEST, complain)?
        .ok_or_else(|| ProjectError::damaged(MANIFEST, "it is missing or cannot be understood"))?;
    let brief = match files.get(BRIEF).map(|b| String::from_utf8(b.clone())) {
        Some(Ok(text)) => text,
        Some(Err(_)) => {
            complain(BRIEF, "it is not UTF-8 text".into())?;
            String::new()
        }
        None => String::new(),
    };
    Ok(Project {
        manifest,
        brief,
        dossier: read(files, DOSSIER, complain)?,
        parts: read_list(files, "parts/", |x: &Part| x.id.as_str(), complain)?,
        materials: read_list(files, "materials/", |x: &Material| x.id.as_str(), complain)?,
        requirements: read_list(
            files,
            "requirements/",
            |x: &Requirement| x.id.as_str(),
            complain,
        )?,
        tasks: read_list(files, "tasks/", |x: &Task| x.id.as_str(), complain)?,
        instances: read_list(files, "instances/", |x: &Instance| x.id.as_str(), complain)?,
        joints: read_list(files, "joints/", |x: &Joint| x.id.as_str(), complain)?,
        wires: read_list(files, "wires/", |x: &Wire| x.id.as_str(), complain)?,
        friction: read_list(
            files,
            "friction/",
            |x: &FrictionPair| x.id.as_str(),
            complain,
        )?,
        simulations: read_list(
            files,
            "simulations/",
            |x: &Simulation| x.id.as_str(),
            complain,
        )?,
        artifacts: read_list(files, "artifacts/", |x: &Artifact| x.id.as_str(), complain)?,
    })
}

/// `Files` is in order of path, and so the list comes out in order of id.
fn read_list<T: DeserializeOwned + Serialize>(
    files: &Files,
    list: &str,
    id: fn(&T) -> &str,
    complain: Complain,
) -> Result<Vec<T>, ProjectError> {
    let mut all = Vec::new();
    // An upgrade puts the older versions of results among them, in a folder of their own.
    let is_in = |path: &&String| {
        path.strip_prefix(list)
            .is_some_and(|name| !name.contains('/'))
    };
    for path in files.keys().filter(is_in) {
        let Some(item) = read::<T>(files, path, complain)? else {
            continue;
        };
        if path[list.len()..].strip_suffix(".json") == Some(id(&item)) {
            all.push(item);
        } else {
            complain(
                path,
                format!(
                    "the id inside it is \"{}\", which is not its name",
                    id(&item)
                ),
            )?;
        }
    }
    all.sort_by(|a, b| id(a).cmp(id(b)));
    Ok(all)
}

/// Reads one file in the current format, as strictly as [`decode_each`].
pub fn decode_one<T: DeserializeOwned + Serialize>(
    path: &str,
    bytes: &[u8],
) -> Result<T, ProjectError> {
    let files = Files::from([(path.to_owned(), bytes.to_owned())]);
    let read = read(&files, path, &mut strictly)?;
    read.ok_or_else(|| ProjectError::damaged(path, "it is empty"))
}

fn read<T: DeserializeOwned + Serialize>(
    files: &Files,
    path: &str,
    complain: Complain,
) -> Result<Option<T>, ProjectError> {
    let Some(bytes) = files.get(path) else {
        return Ok(None);
    };
    let item: T = match parse(bytes) {
        Ok(item) => item,
        Err(e) => {
            complain(path, e.to_string())?;
            return Ok(None);
        }
    };
    // `serde_json` keeps the last of two values with one name, and drops the first.
    if let Err(e) = no_repeats(bytes) {
        complain(path, e.to_string())?;
        return Ok(None);
    }
    let whole: Json = parse(bytes).map_err(|e| ProjectError::damaged(path, e))?;
    let kept = serde_json::to_value(&item).map_err(|e| ProjectError::damaged(path, e))?;
    if let Some(name) = lost(&whole, &kept) {
        complain(path, format!("{EXTRA}{name}"))?;
    }
    Ok(Some(item))
}

/// Fails when a file gives two values one name.
pub fn no_repeats(bytes: &[u8]) -> serde_json::Result<()> {
    parse::<NoRepeats>(bytes).map(drop)
}

/// Reads any JSON, and refuses two values with one name.
struct NoRepeats;

impl<'de> serde::Deserialize<'de> for NoRepeats {
    fn deserialize<D: serde::Deserializer<'de>>(from: D) -> Result<Self, D::Error> {
        from.deserialize_any(NoRepeats)
    }
}

impl<'de> serde::de::Visitor<'de> for NoRepeats {
    type Value = Self;

    fn expecting(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("JSON")
    }
    fn visit_map<A: serde::de::MapAccess<'de>>(self, mut map: A) -> Result<Self, A::Error> {
        let mut seen = std::collections::BTreeSet::new();
        while let Some(name) = map.next_key::<String>()? {
            map.next_value::<Self>()?;
            if seen.contains(&name) {
                return Err(serde::de::Error::custom(format!(
                    "\"{name}\" is in it twice"
                )));
            }
            seen.insert(name);
        }
        Ok(self)
    }
    fn visit_seq<A: serde::de::SeqAccess<'de>>(self, mut seq: A) -> Result<Self, A::Error> {
        while seq.next_element::<Self>()?.is_some() {}
        Ok(self)
    }
    fn visit_bool<E>(self, _: bool) -> Result<Self, E> {
        Ok(self)
    }
    fn visit_i64<E>(self, _: i64) -> Result<Self, E> {
        Ok(self)
    }
    fn visit_u64<E>(self, _: u64) -> Result<Self, E> {
        Ok(self)
    }
    fn visit_f64<E>(self, _: f64) -> Result<Self, E> {
        Ok(self)
    }
    fn visit_str<E>(self, _: &str) -> Result<Self, E> {
        Ok(self)
    }
    fn visit_unit<E>(self) -> Result<Self, E> {
        Ok(self)
    }
}

/// The name of something in `whole` that reading and writing it would drop.
fn lost(whole: &Json, kept: &Json) -> Option<String> {
    match (whole, kept) {
        (Json::Object(whole), Json::Object(kept)) => {
            whole.iter().find_map(|(name, value)| match kept.get(name) {
                Some(kept) => lost(value, kept).map(|inner| format!("{name}.{inner}")),
                None if value.is_null() => None,
                None => Some(name.clone()),
            })
        }
        (Json::Array(whole), Json::Array(kept)) => {
            whole.iter().zip(kept).find_map(|(w, k)| lost(w, k))
        }
        _ => None,
    }
}

pub fn new_project(name: &str, now: jiff::Timestamp) -> Project {
    Project {
        manifest: Manifest {
            schema_version: PROJECT_SCHEMA_VERSION,
            id: ProjectId::new(),
            name: name.trim().into(),
            created_at: now,
            up: [0.0, 0.0, 1.0],
            software: false,
            theirs: false,
        },
        brief: String::new(),
        dossier: None,
        parts: vec![],
        materials: vec![],
        requirements: vec![],
        tasks: vec![],
        instances: vec![],
        joints: vec![],
        wires: vec![],
        friction: vec![],
        simulations: vec![],
        artifacts: vec![],
    }
}

#[cfg(test)]
pub mod tests {
    use super::*;

    /// The example project that every package tests against.
    pub fn sample() -> Project {
        decode_each(&read_all(&fixture("v4")).unwrap().0).unwrap()
    }

    /// The frozen project from before version 2, brought up to date.
    pub fn old_sample() -> Project {
        let mut files = read_all(&fixture("v1")).unwrap().0;
        crate::upgrade::run(&mut files, 1).unwrap();
        decode_each(&files).unwrap()
    }

    /// A folder and all that is in it.
    pub fn copy(from: &Path, to: &Path) {
        fs::create_dir_all(to).unwrap();
        for entry in fs::read_dir(from).unwrap() {
            let entry = entry.unwrap();
            let to = to.join(entry.file_name());
            if entry.path().is_dir() {
                copy(&entry.path(), &to);
            } else {
                fs::copy(entry.path(), to).unwrap();
            }
        }
    }

    pub fn fixture(version: &str) -> PathBuf {
        Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../../tests/fixtures/projects")
            .join(version)
    }

    /// A real record that lost one of its fields must still be named as damaged.
    #[test]
    fn a_record_is_known_by_more_than_one_field() {
        for list in RECORD_FOLDERS {
            let mut count = 0;
            for entry in fs::read_dir(fixture("v4").join(list)).unwrap() {
                let path = entry.unwrap().path();
                if path.extension().is_none_or(|e| e != "json") {
                    continue;
                }
                count += 1;
                let whole: Json = parse(&fs::read(&path).unwrap()).unwrap();
                let held = holds(list).iter().filter(|f| !whole[**f].is_null());
                assert!(held.count() > 1, "{path:?}");
            }
            assert!(count > 0, "{list}");
        }
    }
}

#[cfg(all(test, unix))]
mod open_inside_tests {
    use super::*;

    /// What [`no_link`] did not see, because it came a moment later.
    #[test]
    fn opening_follows_no_link_by_itself() {
        let (folder, outside) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
        fs::write(outside.path().join("secret.json"), "a secret").unwrap();
        let link = |to: &Path, name: &str| {
            std::os::unix::fs::symlink(to, folder.path().join(name)).unwrap();
        };
        link(outside.path(), "parts");
        link(&outside.path().join("secret.json"), "brief.md");
        assert!(open_inside(folder.path(), "parts/secret.json").is_err());
        assert!(open_inside(folder.path(), "brief.md").is_err());
    }
}
