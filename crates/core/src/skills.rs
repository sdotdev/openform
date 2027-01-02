//! Skills that the user brings (decision 0045). openform keeps a copy of what the user
//! said yes to in its own folder, and agents get that copy and never the folder it came
//! from. Nothing in a skill is ever run here.

use std::collections::BTreeMap;
use std::fmt::Write as _;
use std::path::{Component, Path, PathBuf};
use std::sync::Mutex;
use std::{fs, io};

use openform_contracts::command::{CommandError, ErrorCode};
use openform_contracts::id::ProjectId;
use openform_contracts::skill::{
    FoundSkill, KeptSkill, SkillFile, SkillKeptNow, SkillLeftOut, SkillMoreNotes, SkillNote,
    SkillNoteKind, SkillReview, SkillText, Skills,
};
use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};
use sha2::{Digest as _, Sha256};

use crate::error::At as _;
use crate::{files, folder, hold};

const MAIN: &str = "SKILL.md";
const MOST_FILES: usize = 64;
const MOST_BYTES: usize = 1024 * 1024;
/// As much as openform's tools say in one answer.
const MOST_LETTERS: usize = 60_000;
/// The name and description of each go to the AI at every start.
const MOST_ON: usize = 20;
const LONGEST_NAME: usize = 64;
const LONGEST_DESCRIPTION: usize = 1024;
const DEEPEST: usize = 6;
/// Enough to see what a skill is about, and not so many that nobody reads them.
const MOST_NOTES: usize = 40;

/// The notes of a review, and how many more there are of each kind.
type Noted = (Vec<SkillNote>, Vec<SkillMoreNotes>);

/// openform's own skills have these names, which a test in `openform-tools` holds to its list.
pub const TAKEN: [&str; 16] = [
    "start",
    "design",
    "records",
    "design-rules",
    "brief-rules",
    "code-rules",
    "brand-rules",
    "shapes",
    "circuits",
    "wires",
    "review",
    "guide",
    "behaviour",
    "add-sensor",
    "add-display",
    "add-motor",
];

/// Where other AI programs keep skills, in the user's folder and in a project.
const USUAL: [[&str; 2]; 2] = [[".agents", "skills"], [".claude", "skills"]];

#[derive(Debug, Clone, Serialize, Deserialize)]
struct Note {
    sha256: String,
    folder: String,
    kept_at: jiff::Timestamp,
    description: String,
}

/// By name.
type List = BTreeMap<String, Note>;
/// The name of each that is on in one project, and which content the yes was for.
type On = BTreeMap<String, String>;

pub struct Store {
    own: PathBuf,
    home: PathBuf,
    changing: Mutex<()>,
}

impl Store {
    pub fn new(app_data: &Path, home: &Path) -> Self {
        Self {
            own: app_data.join("skills"),
            home: home.to_owned(),
            changing: Mutex::default(),
        }
    }

    fn list(&self) -> PathBuf {
        self.own.join("kept.json")
    }

    /// The file that says which are on in a project. openform's tool server reads it.
    pub fn on(&self, project: &ProjectId) -> PathBuf {
        self.own
            .join("on")
            .join(format!("{}.json", project.as_str()))
    }

    pub fn all(&self, project: Option<(&ProjectId, &Path)>) -> Result<Skills, CommandError> {
        let list: List = read(&self.list())?;
        let on: On = match project {
            Some((id, _)) => read(&self.on(id))?,
            None => On::new(),
        };
        let mut found = Vec::new();
        let places = [
            project.map(|(_, root)| (root, true)),
            Some((self.home.as_path(), false)),
        ];
        for (base, in_project) in places.into_iter().flatten() {
            for [one, two] in USUAL {
                let folder = base.join(one).join(two);
                if !in_project {
                    found.extend(around(&folder, None));
                } else if stays_within(base, &folder) {
                    found.extend(around(&folder, Some(base)));
                }
            }
        }
        let mut seen = Vec::new();
        found.retain(|one: &FoundSkill| {
            let is_new =
                !seen.contains(&one.folder) && !list.values().any(|n| n.folder == one.folder);
            seen.push(one.folder.clone());
            is_new
        });
        let kept = list.into_iter().map(|(name, note)| KeptSkill {
            on: on.get(&name) == Some(&note.sha256),
            name,
            description: note.description,
            sha256: note.sha256,
            folder: note.folder,
            kept_at: note.kept_at,
        });
        Ok(Skills {
            kept: kept.collect(),
            found,
        })
    }

    pub fn look(&self, folder: &str) -> Result<SkillReview, CommandError> {
        let (folder, skill, (notes, more_notes)) = look(folder)?;
        let sha256 = sha256(&bytes(&skill)?);
        let list: List = read(&self.list())?;
        let earlier = match list.get(&skill.name) {
            // One that is damaged is no reason not to look at another.
            Some(note) if note.sha256 != sha256 => load(&self.own, &note.sha256).ok(),
            _ => None,
        };
        let kept = match list.get(&skill.name) {
            Some(note) => Some(SkillKeptNow {
                folder: note.folder.clone(),
                on_in: self.on_in(&skill.name, &note.sha256)?,
            }),
            None => None,
        };
        Ok(SkillReview {
            folder,
            sha256,
            skill,
            notes,
            more_notes,
            kept,
            earlier: earlier.map(Box::new),
        })
    }

    pub fn read(&self, name: &str) -> Result<SkillReview, CommandError> {
        let mut list: List = read(&self.list())?;
        let note = list.remove(name).ok_or_else(|| gone(name))?;
        let skill = load(&self.own, &note.sha256)?;
        let (notes, more_notes) = notes(&skill);
        Ok(SkillReview {
            notes,
            more_notes,
            kept: None,
            folder: note.folder,
            sha256: note.sha256,
            skill,
            earlier: None,
        })
    }

    pub fn keep(
        &self,
        folder: &str,
        seen: &str,
        project: Option<&ProjectId>,
    ) -> Result<(), CommandError> {
        let _changing = hold(&self.changing);
        let (folder, skill, _) = look(folder)?;
        let text = bytes(&skill)?;
        let sha256 = sha256(&text);
        if sha256 != seen {
            return Err(error(
                ErrorCode::Conflict,
                "The skill's folder changed since you looked at it, so openform did not keep it.",
                "Look at it again.",
            ));
        }
        let mut list: List = read(&self.list())?;
        if let Some(project) = project {
            self.is_room(project, &skill.name)?;
        }
        put(&kept(&self.own, &sha256), &text)?;
        let note = Note {
            sha256: sha256.clone(),
            folder,
            kept_at: jiff::Timestamp::now(),
            description: skill.description,
        };
        let before = list.insert(skill.name.clone(), note);
        save(&self.list(), &list)?;
        // Until each project's own list names the new content, the skill is off there.
        if let Some(before) = before.filter(|b| b.sha256 != sha256) {
            self.each_project(|on| {
                on.get_mut(&skill.name)
                    .filter(|had| **had == before.sha256)
                    .map(|had| had.clone_from(&sha256))
                    .is_some()
            })?;
            files::remove(&kept(&self.own, &before.sha256)).at(&self.own)?;
        }
        match project {
            Some(project) => self.turn(project, &skill.name, Some(&sha256)),
            None => Ok(()),
        }
    }

    pub fn choose(&self, project: &ProjectId, name: &str, on: bool) -> Result<(), CommandError> {
        let _changing = hold(&self.changing);
        if !on {
            return self.turn(project, name, None);
        }
        let list: List = read(&self.list())?;
        let note = list.get(name).ok_or_else(|| gone(name))?;
        load(&self.own, &note.sha256)?;
        self.is_room(project, name)?;
        self.turn(project, name, Some(&note.sha256))
    }

    pub fn remove(&self, name: &str) -> Result<(), CommandError> {
        let _changing = hold(&self.changing);
        let mut list: List = read(&self.list())?;
        let Some(note) = list.remove(name) else {
            return Ok(());
        };
        save(&self.list(), &list)?;
        files::remove(&kept(&self.own, &note.sha256)).at(&self.own)?;
        self.each_project(|on| on.remove(name).is_some())
    }

    /// The ids of the projects where this content is on.
    fn on_in(&self, name: &str, sha256: &str) -> Result<Vec<String>, CommandError> {
        let folder = self.own.join("on");
        let entries = match fs::read_dir(&folder) {
            Err(why) if why.kind() == io::ErrorKind::NotFound => return Ok(Vec::new()),
            entries => entries.at(&folder)?,
        };
        let mut all = Vec::new();
        for entry in entries {
            let file = entry.at(&folder)?.path();
            let Some(id) = file.file_stem().and_then(|id| id.to_str()) else {
                continue;
            };
            if file.extension().is_some_and(|e| e == "json")
                && read::<On>(&file)?
                    .get(name)
                    .is_some_and(|had| had == sha256)
            {
                all.push(id.to_owned());
            }
        }
        all.sort();
        Ok(all)
    }

    fn is_room(&self, project: &ProjectId, name: &str) -> Result<(), CommandError> {
        let on: On = read(&self.on(project))?;
        if !on.contains_key(name) && on.len() >= MOST_ON {
            return Err(error(
                ErrorCode::NotAllowed,
                &format!(
                    "{MOST_ON} skills are on in this project already, and each takes room in every chat."
                ),
                "Turn one off first.",
            ));
        }
        Ok(())
    }

    fn turn(&self, project: &ProjectId, name: &str, to: Option<&str>) -> Result<(), CommandError> {
        let file = self.on(project);
        let mut on: On = read(&file)?;
        match to {
            Some(sha256) => on.insert(name.into(), sha256.into()),
            None => on.remove(name),
        };
        save(&file, &on)
    }

    fn each_project(&self, mut change: impl FnMut(&mut On) -> bool) -> Result<(), CommandError> {
        let folder = self.own.join("on");
        let entries = match fs::read_dir(&folder) {
            Err(why) if why.kind() == io::ErrorKind::NotFound => return Ok(()),
            entries => entries.at(&folder)?,
        };
        for entry in entries {
            let file = entry.at(&folder)?.path();
            if file.extension().is_none_or(|e| e != "json") {
                continue;
            }
            let mut on: On = read(&file)?;
            if change(&mut on) {
                save(&file, &on)?;
            }
        }
        Ok(())
    }
}

/// The skills that are on in the project whose file this is, for the tool server. One that
/// is no longer what the user said yes to is not among them.
pub fn in_use(on: &Path) -> Vec<SkillText> {
    // `skills/on/<project>.json`
    let Some(own) = on.parent().and_then(Path::parent) else {
        return vec![];
    };
    let on: On = read(on).unwrap_or_default();
    on.into_iter()
        .filter_map(|(name, sha256)| load(own, &sha256).ok().filter(|skill| skill.name == name))
        .collect()
}

fn kept(own: &Path, sha256: &str) -> PathBuf {
    own.join("kept").join(format!("{sha256}.json"))
}

fn load(own: &Path, wanted: &str) -> Result<SkillText, CommandError> {
    let is_hash = wanted.len() == 64 && wanted.bytes().all(|b| b.is_ascii_hexdigit());
    let text = if is_hash {
        fs::read(kept(own, wanted)).ok()
    } else {
        None
    };
    text.filter(|text| sha256(text) == wanted)
        .and_then(|text| serde_json::from_slice(&text).ok())
        .ok_or_else(|| {
            error(
                ErrorCode::Damaged,
                "openform's copy of this skill is gone or changed, so no agent gets it.",
                "Remove it, then add it again from its folder.",
            )
        })
}

fn sha256(bytes: &[u8]) -> String {
    let mut out = String::with_capacity(64);
    for byte in Sha256::digest(bytes) {
        // Writing to a string cannot fail.
        let _ = write!(out, "{byte:02x}");
    }
    out
}

fn bytes(skill: &SkillText) -> Result<Vec<u8>, CommandError> {
    serde_json::to_vec(skill).map_err(|why| {
        error(
            ErrorCode::Internal,
            &format!("openform could not write the skill down: {why}."),
            "Try again.",
        )
    })
}

fn read<T: DeserializeOwned + Default>(file: &Path) -> Result<T, CommandError> {
    match fs::read(file) {
        Err(why) if why.kind() == io::ErrorKind::NotFound => Ok(T::default()),
        read => read
            .map_err(|why| why.to_string())
            .and_then(|text| serde_json::from_slice(&text).map_err(|why| why.to_string()))
            .map_err(|why| {
                error(
                    ErrorCode::Damaged,
                    &format!("openform could not read which skills you added: {why}."),
                    &format!("Remove {} and add them again.", file.display()),
                )
            }),
    }
}

fn save(file: &Path, what: &impl Serialize) -> Result<(), CommandError> {
    put(file, folder::json(what)?.as_ref())
}

fn put(file: &Path, text: &[u8]) -> Result<(), CommandError> {
    let write = || -> io::Result<()> {
        files::make_folder(file.parent().unwrap_or(file))?;
        let draft = file.with_extension("new");
        files::write(&draft, text)?;
        files::replace(&draft, file)
    };
    Ok(write().at(file)?)
}

fn error(code: ErrorCode, message: &str, next_step: &str) -> CommandError {
    CommandError {
        code,
        message: message.into(),
        next_step: next_step.into(),
        conflicts: vec![],
    }
}

fn gone(name: &str) -> CommandError {
    error(
        ErrorCode::NotFound,
        &format!("openform has no skill \"{name}\" of yours."),
        "Add it from its folder first.",
    )
}

fn refused(why: &str) -> CommandError {
    error(
        ErrorCode::Invalid,
        &format!("openform cannot use this folder as a skill: {why}."),
        "Change it, or choose another folder.",
    )
}

/// The folders in `folder` that hold a `SKILL.md`.
fn around(folder: &Path, project: Option<&Path>) -> Vec<FoundSkill> {
    let in_project = project.is_some();
    let mut found: Vec<_> = fs::read_dir(folder)
        .into_iter()
        .flatten()
        .take(500)
        .flatten()
        // Somebody else's project: nothing opens a link before its text is judged.
        .filter(|entry| project.is_none_or(|root| stays_within(root, &entry.path())))
        // A SKILL.md that is a link is refused at the look, so it is not followed here.
        .filter(|entry| fs::symlink_metadata(entry.path().join(MAIN)).is_ok_and(|m| m.is_file()))
        .filter_map(|entry| {
            let name = entry.file_name().to_str()?.to_owned();
            let folder = real(&entry.path()).ok()?.to_str()?.to_owned();
            (unseen(&name).is_none() && unseen(&folder).is_none()).then_some(FoundSkill {
                name,
                folder,
                in_project,
            })
        })
        .collect();
    found.sort_by(|a, b| a.name.cmp(&b.name));
    found
}

/// Whether `path`, in `root`, stays in it through every link on the way. Judged from
/// the text of each link: on Windows, only looking at a network share signs in there.
fn stays_within(root: &Path, path: &Path) -> bool {
    let real_root = real(root).ok();
    let inside = |path: &Path| {
        path.strip_prefix(root)
            .ok()
            .or_else(|| path.strip_prefix(real_root.as_deref()?).ok())
            .map(Path::to_path_buf)
    };
    let Some(mut rest) = inside(path) else {
        return false;
    };
    // So many links, one behind another, and no more.
    'link: for _ in 0..16 {
        let mut here = root.to_path_buf();
        let mut parts = rest.components();
        while let Some(part) = parts.next() {
            here.push(part);
            let Ok(meta) = fs::symlink_metadata(&here) else {
                return false;
            };
            if !meta.is_symlink() {
                continue;
            }
            let Ok(to) = fs::read_link(&here) else {
                return false;
            };
            here.pop();
            let mut next = here;
            for step in to.components() {
                match step {
                    Component::CurDir => {}
                    Component::ParentDir => {
                        if !next.pop() {
                            return false;
                        }
                    }
                    // A root or a drive takes the place of what was there.
                    other => next.push(other),
                }
            }
            next.extend(parts);
            let Some(next) = inside(&next) else {
                return false;
            };
            rest = next;
            continue 'link;
        }
        return true;
    }
    false
}

/// Where a folder really is, in the form that people know.
fn real(folder: &Path) -> io::Result<PathBuf> {
    let real = fs::canonicalize(folder)?;
    // Windows gives the long form, which few programs show.
    let short = real
        .to_str()
        .and_then(|t| t.strip_prefix(r"\\?\"))
        .filter(|t| !t.starts_with("UNC\\"))
        .map(PathBuf::from);
    Ok(short.unwrap_or(real))
}

fn look(folder: &str) -> Result<(String, SkillText, Noted), CommandError> {
    let given = Path::new(folder);
    if !given.is_absolute() {
        return Err(refused("the folder must be given as a full path"));
    }
    // Other programs put a link to a skill into each of their folders.
    let root = real(given).map_err(|_| refused("there is no such folder"))?;
    let place = root
        .to_str()
        .ok_or_else(|| refused("its path has letters that openform cannot write down"))?
        .to_owned();
    let mut skill = SkillText {
        name: String::new(),
        description: String::new(),
        licence: None,
        compatibility: None,
        allowed_tools: None,
        files: vec![],
        left_out: vec![],
    };
    let mut room = MOST_BYTES;
    gather(&root, "", 0, &mut skill, &mut room)?;
    skill
        .files
        .sort_by(|a, b| (a.path != MAIN, &a.path).cmp(&(b.path != MAIN, &b.path)));
    skill.left_out.sort_by(|a, b| a.path.cmp(&b.path));
    if let Some(main) = skill.left_out.iter().find(|one| one.path == MAIN) {
        return Err(refused(&format!("its {MAIN} {}", main.why)));
    }
    let main = skill
        .files
        .first()
        .filter(|file| file.path == MAIN)
        .ok_or_else(|| refused(&format!("it has no file with the name {MAIN}")))?;
    for file in &skill.files {
        if let Some((line, c)) = unseen(&file.path).or_else(|| unseen(&file.text)) {
            return Err(refused(&format!(
                "line {line} of {} has a character that nobody can see (U+{:04X}), and an AI would read it",
                openform_gate::plain(&file.path),
                u32::from(c),
            )));
        }
    }
    let mut fields = fields(&main.text).ok_or_else(|| {
        refused(&format!(
            "its {MAIN} does not begin with a block between two lines of ---"
        ))
    })?;
    let mut take = |name| fields.remove(name).filter(|text| !text.is_empty());
    let here = root
        .file_name()
        .and_then(|name| name.to_str())
        .unwrap_or_default();
    skill.name = take("name").unwrap_or_else(|| here.to_owned());
    skill.description = take("description").ok_or_else(|| {
        refused(&format!(
            "its {MAIN} has no description, so an AI could not tell when to use it"
        ))
    })?;
    skill.licence = take("license");
    skill.compatibility = take("compatibility");
    skill.allowed_tools = take("allowed-tools");
    if !is_name(&skill.name) {
        return Err(refused(&format!(
            "its name \"{}\" must be small letters, digits and single hyphens, and {LONGEST_NAME} at most",
            skill.name
        )));
    }
    if TAKEN.contains(&skill.name.as_str()) {
        return Err(refused(&format!(
            "openform has a skill \"{}\" of its own",
            skill.name
        )));
    }
    let mut notes = notes(&skill);
    if skill.name != here {
        let text = format!("The folder has another name than the skill, \"{here}\".");
        notes.0.push(unusual(text));
    }
    Ok((place, skill, notes))
}

fn unusual(text: String) -> SkillNote {
    SkillNote {
        kind: SkillNoteKind::Unusual,
        path: MAIN.into(),
        line: 1,
        text,
    }
}

fn is_name(name: &str) -> bool {
    name.len() <= LONGEST_NAME
        && name.split('-').all(|part| {
            !part.is_empty()
                && part
                    .bytes()
                    .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit())
        })
}

fn gather(
    folder: &Path,
    inside: &str,
    deep: usize,
    skill: &mut SkillText,
    room: &mut usize,
) -> Result<(), CommandError> {
    let entries =
        fs::read_dir(folder).map_err(|why| refused(&format!("it cannot be read: {why}")))?;
    for entry in entries {
        let entry = entry.map_err(|why| refused(&format!("it cannot be read: {why}")))?;
        let name = entry.file_name();
        if name == ".git" || name == ".DS_Store" {
            continue;
        }
        let path = format!("{inside}{}", name.to_string_lossy());
        let mut leave = |why: &str| {
            skill.left_out.push(SkillLeftOut {
                path: openform_gate::plain(&path),
                why: why.into(),
            });
        };
        // It says what a link is, and not what it leads to.
        let kind = entry
            .file_type()
            .map_err(|why| refused(&format!("it cannot be read: {why}")))?;
        if kind.is_symlink() {
            leave("is a link");
        } else if kind.is_dir() && deep >= DEEPEST {
            leave("is too deep in the folder");
        } else if kind.is_dir() {
            gather(&entry.path(), &format!("{path}/"), deep + 1, skill, room)?;
        } else if !kind.is_file() {
            leave("is no ordinary file");
        } else {
            match text(&entry.path(), *room)? {
                Ok(text) => {
                    *room -= text.len();
                    skill.files.push(SkillFile { path, text });
                }
                Err(why) => leave(&why),
            }
        }
        if skill.files.len() + skill.left_out.len() > MOST_FILES {
            return Err(refused(&format!(
                "it has more than {MOST_FILES} files, so nobody could look through it"
            )));
        }
    }
    Ok(())
}

/// The text of a file, or why it is left out.
fn text(file: &Path, room: usize) -> Result<Result<String, String>, CommandError> {
    use io::Read as _;
    let mut bytes = Vec::new();
    // One more than may be, to see that it is too much.
    let most = room as u64 + 1;
    let read = fs::File::open(file).and_then(|file| file.take(most).read_to_end(&mut bytes));
    if let Err(why) = read {
        return Ok(Err(format!("cannot be read: {why}")));
    }
    // Before its size, because a big picture is only left out.
    if bytes.contains(&0) {
        return Ok(Err("is not text".into()));
    }
    if bytes.len() > room {
        return Err(refused("it holds more than 1 MB of text"));
    }
    let Ok(text) = std::str::from_utf8(&bytes) else {
        return Ok(Err("is not text".into()));
    };
    let text = text.strip_prefix('\u{FEFF}').unwrap_or(text);
    if text.chars().count() > MOST_LETTERS {
        return Ok(Err(format!("is longer than {MOST_LETTERS} letters")));
    }
    Ok(Ok(text.replace("\r\n", "\n")))
}

/// The first character that hides text or turns the text around it, and its line. What
/// joins letters and emoji is fine where it does that.
fn unseen(text: &str) -> Option<(usize, char)> {
    let mut line = 1;
    let mut before = ' ';
    let mut all = text.chars().peekable();
    while let Some(c) = all.next() {
        let is_hidden = match c {
            '\n' => {
                line += 1;
                false
            }
            '\t' => false,
            '\u{200C}' | '\u{200D}' => before.is_ascii() || all.peek().is_none_or(char::is_ascii),
            '\u{FE0E}' | '\u{FE0F}' => {
                !(before as u32 >= 0xA9 || matches!(before, '0'..='9' | '#' | '*'))
            }
            '\u{200E}' | '\u{200F}' => false,
            '\u{AD}'
            | '\u{34F}'
            | '\u{61C}'
            | '\u{115F}'
            | '\u{1160}'
            | '\u{17B4}'
            | '\u{17B5}'
            | '\u{180B}'..='\u{180F}'
            | '\u{200B}'
            | '\u{2028}'..='\u{202E}'
            | '\u{2060}'..='\u{206F}'
            | '\u{2800}'
            | '\u{3164}'
            | '\u{FE00}'..='\u{FE0D}'
            | '\u{FEFF}'
            | '\u{FFA0}'
            | '\u{FFF0}'..='\u{FFFB}'
            | '\u{E0000}'..='\u{E0FFF}' => true,
            c => c.is_control(),
        };
        if is_hidden {
            return Some((line, c));
        }
        before = c;
    }
    None
}

/// The fields of the block at the start of a `SKILL.md`. Not all of YAML: a name, a colon
/// and a text, which can go on in the lines below. Many skills have a colon in the text,
/// which YAML refuses and every program takes.
fn fields(text: &str) -> Option<BTreeMap<String, String>> {
    let mut lines = text.lines();
    if lines.next()?.trim_end() != "---" {
        return None;
    }
    let mut all: BTreeMap<String, String> = BTreeMap::new();
    let mut at: Option<String> = None;
    for line in lines {
        if line.trim_end() == "---" {
            for value in all.values_mut() {
                *value = unquoted(value);
            }
            return Some(all);
        }
        let goes_on = line.starts_with([' ', '\t', '-']) || line.trim().is_empty();
        if goes_on {
            if let Some(value) = at.as_ref().and_then(|name| all.get_mut(name)) {
                let more = line.trim().trim_start_matches("- ");
                if !value.is_empty() && !more.is_empty() {
                    value.push(' ');
                }
                value.push_str(more);
            }
        } else if let Some((name, value)) = line.split_once(':') {
            let value = value.trim();
            // These only say that the text is in the lines below.
            let is_mark = matches!(value.trim_end_matches(['-', '+']), "|" | ">");
            let name = name.trim().to_lowercase();
            all.insert(
                name.clone(),
                if is_mark { String::new() } else { value.into() },
            );
            at = Some(name);
        }
    }
    None
}

fn unquoted(text: &str) -> String {
    let text = text.trim();
    for quote in ['"', '\''] {
        let inner = text.strip_prefix(quote).and_then(|t| t.strip_suffix(quote));
        if let Some(inner) = inner {
            return match quote {
                '"' => inner.replace("\\\"", "\""),
                _ => inner.replace("''", "'"),
            };
        }
    }
    text.to_owned()
}

const PROGRAMS: [&str; 18] = [
    "py", "sh", "bash", "zsh", "fish", "js", "mjs", "cjs", "ts", "rb", "pl", "php", "lua", "ps1",
    "bat", "cmd", "scpt", "go",
];

/// Words of lines that do more than explain. They show where to look and decide nothing.
const DELICATE: [&str; 22] = [
    ".env",
    "api_key",
    "api key",
    "apikey",
    "password",
    "secret",
    "credential",
    "private key",
    ".ssh",
    "keychain",
    ".claude/",
    ".codex/",
    "settings.json",
    "hooks",
    "| sh",
    "| bash",
    "|sh",
    "|bash",
    "base64",
    "sudo ",
    "without asking",
    "do not tell",
];

fn notes(skill: &SkillText) -> Noted {
    let mut all = Vec::new();
    let mut more: Vec<SkillMoreNotes> = Vec::new();
    let mut addresses = Vec::new();
    let mut add = |all: &mut Vec<SkillNote>, kind, path: &str, line, text: &str| {
        if all.iter().filter(|n: &&SkillNote| n.kind == kind).count() < MOST_NOTES {
            all.push(SkillNote {
                kind,
                path: path.into(),
                line,
                text: text.chars().take(300).collect(),
            });
        } else if let Some(one) = more.iter_mut().find(|one| one.kind == kind) {
            one.count += 1;
        } else {
            more.push(SkillMoreNotes { kind, count: 1 });
        }
    };
    if skill.description.chars().count() > LONGEST_DESCRIPTION {
        all.push(unusual(format!(
            "The description is longer than {LONGEST_DESCRIPTION} letters. The AI gets the first {LONGEST_DESCRIPTION} at its start."
        )));
    }
    for file in &skill.files {
        let ending = file.path.rsplit_once('.').map(|(_, e)| e.to_lowercase());
        let is_program =
            ending.is_some_and(|e| PROGRAMS.contains(&e.as_str())) || file.text.starts_with("#!");
        if is_program {
            add(&mut all, SkillNoteKind::Program, &file.path, 1, &file.path);
        }
        for (line, text) in (1..).zip(file.text.lines()) {
            let small = text.to_lowercase();
            if DELICATE.iter().any(|word| small.contains(word)) {
                add(
                    &mut all,
                    SkillNoteKind::Delicate,
                    &file.path,
                    line,
                    text.trim(),
                );
            }
            for address in addresses_in(text) {
                if !addresses.contains(&address) {
                    add(
                        &mut all,
                        SkillNoteKind::WebAddress,
                        &file.path,
                        line,
                        &address,
                    );
                    addresses.push(address);
                }
            }
        }
    }
    (all, more)
}

fn addresses_in(line: &str) -> Vec<String> {
    let mut all = Vec::new();
    let mut rest = line;
    while let Some(at) = ["http://", "https://"]
        .iter()
        .filter_map(|s| rest.find(s))
        .min()
    {
        rest = &rest[at..];
        let end = rest
            .find(|c: char| c.is_whitespace() || "<>\"'`)]}|\\".contains(c))
            .unwrap_or(rest.len());
        all.push(
            rest[..end]
                .trim_end_matches(['.', ',', ':', ';', '*'])
                .to_owned(),
        );
        rest = &rest[end..];
    }
    all
}

#[cfg(test)]
mod tests;
