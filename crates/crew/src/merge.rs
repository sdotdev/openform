//! Compares an attempt with the project, by what both started from.
//!
//! What only one side changed is taken. What both changed is a conflict, even
//! where git would join it: the same lines, the same part, the same requirement,
//! or two wires on one signal pin. It is never decided here.

use std::collections::{BTreeMap, BTreeSet, HashMap};

use openform_contracts::artifact::StoredFile;
use openform_contracts::assembly::{PinAt, PinRole};
use openform_contracts::path::ProjectPath;
use openform_contracts::project::Project;
use openform_contracts::record::{CurrentRecord, ProjectRecord, RecordRef};
pub use openform_contracts::run::ConflictAnswer as Answer;
use openform_contracts::run::{ConflictAt, Side};
use openform_core::join_buying;
use serde_json::Value as Json;

use crate::disk;
use crate::error::CrewError;
use crate::records::{Records, Wish};
use crate::text::{self, Piece};
use crate::tree::{Entry, Store, Tree, is_record_file, is_text};

/// What the user buys, in the folder of the project.
const BUYING: &str = "buying.json";
/// Longer texts are compared as whole files.
const LONGEST_TEXT: u64 = 2 << 20;
/// So many places in one file mean that it was written anew.
const MOST_PLACES: usize = 40;
/// An event has a limit, and three of these must fit into one.
const LONGEST_SIDE: usize = 24 * 1024;

/// The same for a record.
const LONGEST_RECORD: usize = 60 * 1024;

#[derive(Debug, Clone, PartialEq)]
pub struct Clash {
    /// The same for the same three sides, so that an answer is used only for what
    /// the user saw.
    pub key: String,
    pub at: ConflictAt,
    pub base: Side,
    pub project: Side,
    pub attempt: Side,
}

/// One of the three versions.
pub struct Version<'a> {
    pub tree: &'a Tree,
    pub records: &'a Records,
}

pub struct Merged {
    /// Every file that is not a record.
    pub files: Tree,
    /// What the attempt does to the records, apart from what the user decided.
    pub wishes: Vec<Wish>,
    pub decided: Vec<Wish>,
    /// Still without an answer. If there is one, the rest must not be used.
    pub open: Vec<Clash>,
    /// Answered, by key.
    pub used: BTreeSet<String>,
    /// The shopping lists of the attempt that hold something only the user can choose.
    pub not_theirs: Vec<ProjectPath>,
}

pub struct Merge<'a> {
    pub store: &'a Store,
    pub base: Version<'a>,
    pub project: Version<'a>,
    pub attempt: Version<'a>,
    /// To look up what a pin is for.
    pub now: &'a Project,
    pub answers: &'a HashMap<String, Answer>,
}

struct Found {
    merged: Merged,
    seen: HashMap<String, usize>,
}

impl Merge<'_> {
    pub fn run(&self) -> Result<Merged, CrewError> {
        let mut found = Found {
            merged: Merged {
                files: Tree::new(),
                wishes: vec![],
                decided: vec![],
                open: vec![],
                used: BTreeSet::new(),
                not_theirs: vec![],
            },
            seen: HashMap::new(),
        };
        self.files(&mut found)?;
        self.places(&mut found);
        self.records(&mut found);
        self.pins(&mut found);
        Ok(found.merged)
    }

    /// Notes a clash, and gives the answer if there is one that fits it.
    fn ask(
        &self,
        found: &mut Found,
        at: ConflictAt,
        [base, project, attempt]: [Side; 3],
    ) -> Option<Answer> {
        // Lines move when something else in the file changes.
        let place = match &at {
            ConflictAt::Text { path, .. } => serde_json::json!(["text", path]),
            at => serde_json::json!(at),
        };
        let all = serde_json::json!([place, base, project, attempt]).to_string();
        // The same three texts can clash twice in one file.
        let nth = found.seen.entry(all.clone()).or_default();
        *nth += 1;
        let key = disk::hash(format!("{nth}{all}").as_bytes());
        let answer = self
            .answers
            .get(&key)
            .filter(|answer| fits(answer, &at, &[&project, &attempt]))
            .cloned();
        match answer {
            Some(answer) => {
                found.merged.used.insert(key);
                Some(answer)
            }
            None => {
                found.merged.open.push(Clash {
                    key,
                    at,
                    base,
                    project,
                    attempt,
                });
                None
            }
        }
    }

    // Files ------------------------------------------------------------------

    fn files(&self, found: &mut Found) -> Result<(), CrewError> {
        let paths: BTreeSet<&ProjectPath> = self
            .base
            .tree
            .keys()
            .chain(self.project.tree.keys())
            .chain(self.attempt.tree.keys())
            .filter(|path| !is_record_file(path.as_str()))
            .collect();
        for path in paths {
            let b = self.base.tree.get(path);
            let p = self.project.tree.get(path);
            let a = self.attempt.tree.get(path);
            let entry = if a == b || a == p {
                p.cloned()
            } else if path.folded() == BUYING {
                self.shopping(found, path, [b, p, a])?
            } else if p == b {
                a.cloned()
            } else {
                self.both(found, path, b, p, a)?
            };
            if let Some(entry) = entry {
                found.merged.files.insert(path.clone(), entry);
            }
        }
        Ok(())
    }

    /// What to buy is the user's choice. So nothing but proposals comes in, by the
    /// core's rules, and two agents never clash there.
    fn shopping(
        &self,
        found: &mut Found,
        path: &ProjectPath,
        [b, p, a]: [Option<&Entry>; 3],
    ) -> Result<Option<Entry>, CrewError> {
        let read = |entry: Option<&Entry>| entry.map(|e| self.store.read(e)).transpose();
        // Where names are not told apart, another spelling would be the same file.
        let (right, is_refused) = if path.as_str() == BUYING {
            let now = read(p)?;
            let judged = join_buying(read(b)?.as_deref(), now.as_deref(), read(a)?.as_deref());
            let right = judged.right.filter(|right| Some(right) != now.as_ref());
            (right, judged.is_refused)
        } else {
            (None, true)
        };
        if is_refused {
            found.merged.not_theirs.push(path.clone());
        }
        match right {
            Some(right) => Ok(Some(self.store.put(&right)?)),
            None => Ok(p.cloned()),
        }
    }

    /// Both sides changed one file.
    fn both(
        &self,
        found: &mut Found,
        path: &ProjectPath,
        b: Option<&Entry>,
        p: Option<&Entry>,
        a: Option<&Entry>,
    ) -> Result<Option<Entry>, CrewError> {
        let sha = |e: Option<&Entry>| e.map(|e| e.sha256.clone());
        // There are only two ways for this mark, so whoever changed it is right.
        let program = match (b, p, a) {
            (b, Some(p), Some(a)) => {
                let before = b.is_some_and(|b| b.program);
                if a.program == before {
                    p.program
                } else {
                    a.program
                }
            }
            _ => false,
        };
        let marked = |entry: &Entry| {
            Some(Entry {
                program,
                ..entry.clone()
            })
        };
        if let (Some(p), Some(a)) = (p, a) {
            if p.sha256 == a.sha256 || sha(b).as_ref() == Some(&a.sha256) {
                return Ok(marked(p));
            }
            if sha(b).as_ref() == Some(&p.sha256) {
                return Ok(marked(a));
            }
        }
        let texts = [self.text(b)?, self.text(p)?, self.text(a)?];
        if let [Some(b_text), Some(p_text), Some(a_text)] = &texts
            && b.is_some()
            && p.is_some()
            && a.is_some()
        {
            let pieces = text::merge(b_text, p_text, a_text);
            let places = pieces
                .iter()
                .filter(|p| matches!(p, Piece::Differs { .. }))
                .count();
            let short = pieces.iter().all(|piece| match piece {
                Piece::Agreed(_) => true,
                Piece::Differs {
                    base,
                    project,
                    attempt,
                    ..
                } => base.len().max(project.len()).max(attempt.len()) <= LONGEST_SIDE,
            });
            if places <= MOST_PLACES && short {
                let mut out = String::new();
                for piece in pieces {
                    out += &self.piece(found, path, piece);
                }
                let entry = self.store.put(out.as_bytes())?;
                return Ok(marked(&entry));
            }
        }
        // Side by side as a whole: as text when it is short, by name otherwise.
        let short = texts
            .iter()
            .all(|t| t.as_ref().is_some_and(|t| t.len() <= LONGEST_SIDE));
        let side = |entry: Option<&Entry>, text: &Option<String>| match (entry, text) {
            (None, _) => Side::Gone,
            (Some(_), Some(text)) if short => Side::Text { text: text.clone() },
            (Some(entry), _) => stored(path, entry),
        };
        let at = if short {
            let lines = texts[1].as_deref().unwrap_or_default().lines().count();
            ConflictAt::Text {
                path: path.clone(),
                first_line: 1,
                last_line: lines.max(1) as u32,
            }
        } else {
            ConflictAt::File { path: path.clone() }
        };
        let sides = [side(b, &texts[0]), side(p, &texts[1]), side(a, &texts[2])];
        Ok(match self.ask(found, at, sides) {
            Some(Answer::Attempt) => a.cloned(),
            Some(Answer::Text(text)) => {
                let entry = self.store.put(text.as_bytes())?;
                Some(Entry {
                    program: p.or(a).is_some_and(|e| e.program),
                    ..entry
                })
            }
            _ => p.cloned(),
        })
    }

    fn piece(&self, found: &mut Found, path: &ProjectPath, piece: Piece) -> String {
        match piece {
            Piece::Agreed(text) => text,
            Piece::Differs {
                base,
                project,
                attempt,
                first_line,
                last_line,
            } => {
                let at = ConflictAt::Text {
                    path: path.clone(),
                    first_line,
                    last_line,
                };
                let sides =
                    [&base, &project, &attempt].map(|text| Side::Text { text: text.clone() });
                match self.ask(found, at, sides) {
                    Some(Answer::Attempt) => attempt,
                    // The next line must not end up behind the user's last one.
                    Some(Answer::Text(mut text)) => {
                        let ends = project.ends_with('\n') || attempt.ends_with('\n');
                        if ends && !text.is_empty() && !text.ends_with('\n') {
                            text.push('\n');
                        }
                        text
                    }
                    _ => project,
                }
            }
        }
    }

    /// The text of a file, or an empty one when there is no file. Nothing when it
    /// is not text, or too long.
    fn text(&self, entry: Option<&Entry>) -> Result<Option<String>, CrewError> {
        let Some(entry) = entry else {
            return Ok(Some(String::new()));
        };
        if entry.bytes > LONGEST_TEXT {
            return Ok(None);
        }
        let contents = self.store.read(entry)?;
        Ok(is_text(&contents)
            .then(|| String::from_utf8(contents).ok())
            .flatten())
    }

    /// Two files that cannot both be there: one where the other has a folder, or
    /// two names that are one on Windows and macOS.
    fn places(&self, found: &mut Found) {
        let is_new = |path: &ProjectPath| !self.project.tree.contains_key(path);
        let mut by_name: BTreeMap<String, ProjectPath> = BTreeMap::new();
        for path in found.merged.files.keys().filter(|p| !is_new(p)) {
            by_name.insert(path.folded(), path.clone());
        }
        let new: Vec<ProjectPath> = found
            .merged
            .files
            .keys()
            .filter(|p| is_new(p))
            .cloned()
            .collect();
        for path in new {
            let name = path.folded();
            let above = name
                .match_indices('/')
                .find_map(|(at, _)| by_name.get(&name[..at]));
            let inside = format!("{name}/");
            // A new file where there is a folder meets every file in it.
            let others: Vec<ProjectPath> = match by_name.get(&name).or(above) {
                Some(one) => vec![one.clone()],
                None => by_name
                    .range(inside.clone()..)
                    .take_while(|(other, _)| other.starts_with(&inside))
                    .map(|(_, other)| other.clone())
                    .collect(),
            };
            if others.is_empty() {
                continue;
            }
            let Some(theirs) = found.merged.files.get(&path).cloned() else {
                continue;
            };
            // One question for each file that would go, so that no answer
            // covers a file the user did not see.
            let mut take_new = true;
            for other in &others {
                let Some(ours) = found.merged.files.get(other).cloned() else {
                    continue;
                };
                let sides = [Side::Gone, stored(other, &ours), stored(&path, &theirs)];
                let at = ConflictAt::File { path: path.clone() };
                let answer = self.ask(found, at, sides);
                take_new &= matches!(answer, Some(Answer::Attempt));
            }
            let gone = if take_new { others } else { vec![path] };
            for path in gone {
                found.merged.files.remove(&path);
            }
        }
    }

    // Records ----------------------------------------------------------------

    fn records(&self, found: &mut Found) {
        let targets: BTreeSet<&RecordRef> = self
            .base
            .records
            .keys()
            .chain(self.project.records.keys())
            .chain(self.attempt.records.keys())
            .collect();
        for target in targets {
            let b = self.base.records.get(target);
            let p = self.project.records.get(target);
            let a = self.attempt.records.get(target);
            let same = |x: Option<&CurrentRecord>, y: Option<&CurrentRecord>| {
                x.map(|x| asked(&x.record)) == y.map(|y| asked(&y.record))
            };
            if same(a, b) || same(a, p) {
                continue;
            }
            let wish = |a: Option<&CurrentRecord>| Wish {
                target: target.clone(),
                record: a.map(|a| Box::new(with_state(&a.record, p.map(|p| &p.record)))),
            };
            if same(p, b) {
                found.merged.wishes.push(wish(a));
                continue;
            }
            let side = |now: Option<&CurrentRecord>| {
                now.map_or(Side::Gone, |now| Side::Record {
                    now: Box::new(now.clone()),
                })
            };
            let mut at = ConflictAt::Record {
                target: target.clone(),
                field: narrow(b, p, a),
            };
            let mut sides = [side(b), side(p), side(a)];
            // A breadboard with 800 holes is longer than an event may be. Its file
            // is named instead.
            let long = |side: &Side| serde_json::json!(side).to_string().len() > LONGEST_RECORD;
            if sides.iter().any(long)
                && let Some(path) = record_file(target)
            {
                let file = |v: &Version| v.tree.get(&path).map_or(Side::Gone, |e| stored(&path, e));
                sides = [&self.base, &self.project, &self.attempt].map(file);
                at = ConflictAt::File { path };
            }
            match self.ask(found, at, sides) {
                Some(Answer::Attempt) => found.merged.decided.push(wish(a)),
                Some(Answer::Record(record)) => found.merged.decided.push(Wish {
                    target: target.clone(),
                    record: Some(record),
                }),
                _ => {}
            }
        }
    }

    /// Two new wires are two records, and git would join them without a word. On
    /// one signal pin they change the same thing.
    fn pins(&self, found: &mut Found) {
        let ours = self.touched(self.project.records);
        let theirs = self.touched(self.attempt.records);
        // A wire has two ends, and may clash with the same one at both.
        let mut asked = BTreeSet::new();
        for (pin, attempts) in theirs {
            let Some(projects) = ours.get(&pin) else {
                continue;
            };
            let conflicted = found.merged.open.iter().any(|clash| {
                matches!(&clash.at, ConflictAt::Record { target, .. } if attempts.contains(target))
            });
            // The same wire on both sides is seen to as a record.
            if attempts.iter().any(|w| projects.contains(w)) || conflicted || self.is_shared(&pin) {
                continue;
            }
            if !asked.insert((attempts.clone(), projects.clone())) {
                continue;
            }
            let side = |records: &Records, wires: &BTreeSet<RecordRef>| {
                wires
                    .iter()
                    .find_map(|w| records.get(w))
                    .map_or(Side::Gone, |now| Side::Record {
                        now: Box::new(now.clone()),
                    })
            };
            let at = ConflictAt::Record {
                target: RecordRef::Instance(pin.instance_id.clone()),
                field: Some(pin.pin_id.to_string()),
            };
            let sides = [
                side(self.base.records, &(&attempts | projects)),
                side(self.project.records, projects),
                side(self.attempt.records, &attempts),
            ];
            match self.ask(found, at, sides) {
                Some(Answer::Both) => {}
                // The project's wires go back to what they were.
                Some(Answer::Attempt) => {
                    found.merged.decided.extend(projects.iter().map(|wire| {
                        Wish {
                            target: wire.clone(),
                            record: self
                                .base
                                .records
                                .get(wire)
                                .map(|b| Box::new(b.record.clone())),
                        }
                    }));
                }
                _ => found
                    .merged
                    .wishes
                    .retain(|w| !attempts.contains(&w.target)),
            }
        }
    }

    /// The pins on which this version has other wires than the base.
    fn touched(&self, records: &Records) -> BTreeMap<Pin, BTreeSet<RecordRef>> {
        let mut found: BTreeMap<Pin, BTreeSet<RecordRef>> = BTreeMap::new();
        let base = self.base.records;
        let targets: BTreeSet<&RecordRef> = base
            .keys()
            .chain(records.keys())
            .filter(|t| matches!(t, RecordRef::Wire(_)))
            .collect();
        for target in targets {
            let ends = |records: &Records| match records.get(target).map(|n| &n.record) {
                Some(ProjectRecord::Wire(wire)) => {
                    BTreeSet::from([Pin::from(&wire.from), Pin::from(&wire.to)])
                }
                _ => BTreeSet::new(),
            };
            let (old, new) = (ends(base), ends(records));
            // An end that stayed where it was is no change to that pin.
            for pin in old.symmetric_difference(&new) {
                found.entry(pin.clone()).or_default().insert(target.clone());
            }
        }
        found
    }

    /// Ground and power are there for many wires.
    fn is_shared(&self, pin: &Pin) -> bool {
        let part = self
            .now
            .instances
            .iter()
            .find(|i| i.id == pin.instance_id)
            .and_then(|i| self.now.parts.iter().find(|p| p.id == i.part_id));
        part.and_then(|p| p.pins.iter().find(|p| p.id == pin.pin_id))
            .is_some_and(|p| matches!(p.role, PinRole::Ground | PinRole::Source | PinRole::Supply))
    }
}

/// [`PinAt`] in an order.
#[derive(Debug, Clone, PartialEq, Eq, PartialOrd, Ord)]
struct Pin {
    instance_id: openform_contracts::id::InstanceId,
    pin_id: openform_contracts::id::PinId,
}

impl From<&PinAt> for Pin {
    fn from(at: &PinAt) -> Self {
        Self {
            instance_id: at.instance_id.clone(),
            pin_id: at.pin_id.clone(),
        }
    }
}

/// Whether an answer makes sense for a conflict at this place between these two.
pub fn fits(answer: &Answer, at: &ConflictAt, sides: &[&Side; 2]) -> bool {
    let wire = |side: &&Side| matches!(side, Side::Record { now } if matches!(now.record, ProjectRecord::Wire(_)));
    let pin = matches!(
        at,
        ConflictAt::Record {
            target: RecordRef::Instance(_),
            field: Some(_)
        }
    ) && sides.iter().any(wire);
    match answer {
        Answer::Project | Answer::Attempt => true,
        Answer::Both => pin,
        Answer::Text(_) => matches!(at, ConflictAt::Text { .. }),
        Answer::Record(record) => match at {
            ConflictAt::Record { target, .. } => record.reference() == *target && !pin,
            _ => false,
        },
    }
}

/// Where a record is kept. Nothing for those that share a file.
fn record_file(target: &RecordRef) -> Option<ProjectPath> {
    let whole = serde_json::to_value(target).ok()?;
    let list = match target {
        RecordRef::Name | RecordRef::Up | RecordRef::Software => return None,
        RecordRef::Brief => return "brief.md".parse().ok(),
        RecordRef::Dossier => return "dossier.json".parse().ok(),
        // The one name that has no plural.
        RecordRef::Friction(_) => "friction".to_owned(),
        _ => format!("{}s", whole["record"].as_str()?),
    };
    format!("{list}/{}.json", whole["id"].as_str()?)
        .parse()
        .ok()
}

/// A record without what openform itself changes while a crew works.
fn asked(record: &ProjectRecord) -> ProjectRecord {
    match record {
        ProjectRecord::Task(task) => {
            let mut task = task.clone();
            task.state = openform_contracts::kinds::TaskState::Queued;
            ProjectRecord::Task(task)
        }
        record => record.clone(),
    }
}

/// An attempt that renames a task does not set its state back.
fn with_state(record: &ProjectRecord, now: Option<&ProjectRecord>) -> ProjectRecord {
    match (record, now) {
        (ProjectRecord::Task(task), Some(ProjectRecord::Task(now))) => {
            let mut task = task.clone();
            task.state = now.state;
            ProjectRecord::Task(task)
        }
        (record, _) => record.clone(),
    }
}

/// The one field, or the one pin, that both changed. Nothing when it is wider.
fn narrow(
    b: Option<&CurrentRecord>,
    p: Option<&CurrentRecord>,
    a: Option<&CurrentRecord>,
) -> Option<String> {
    let json = |now: Option<&CurrentRecord>| {
        now.and_then(|now| serde_json::to_value(&now.record).ok())
            .map(|mut whole| whole["value"].take())
    };
    let (b, p, a) = (json(b)?, json(p)?, json(a)?);
    let field = only(changed(&b, &p), changed(&b, &a))?;
    if field != "pins" {
        return Some(field);
    }
    let by_id = |record: &Json| -> Json {
        let pins = record["pins"].as_array().into_iter().flatten();
        pins.map(|pin| (pin["id"].as_str().unwrap_or_default().into(), pin.clone()))
            .collect::<serde_json::Map<String, Json>>()
            .into()
    };
    let (b, p, a) = (by_id(&b), by_id(&p), by_id(&a));
    Some(only(changed(&b, &p), changed(&b, &a)).unwrap_or(field))
}

/// The one thing that both changed, when neither changed anything else that the
/// other did.
fn only(p: BTreeSet<String>, a: BTreeSet<String>) -> Option<String> {
    let mut both = p.intersection(&a);
    match (both.next(), both.next()) {
        (Some(one), None) => Some(one.clone()),
        _ => None,
    }
}

fn changed(old: &Json, new: &Json) -> BTreeSet<String> {
    let (Json::Object(old), Json::Object(new)) = (old, new) else {
        return BTreeSet::new();
    };
    old.keys()
        .chain(new.keys())
        .filter(|name| old.get(*name) != new.get(*name))
        .cloned()
        .collect()
}

fn stored(path: &ProjectPath, entry: &Entry) -> Side {
    Side::File {
        file: StoredFile {
            path: path.clone(),
            bytes: entry.bytes,
            sha256: entry.sha256.clone(),
        },
    }
}
