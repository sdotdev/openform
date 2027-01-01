//! The build guide: reading `steps/`, putting the steps in order, and what
//! openform can tell about them by itself. It does not say that they are right.

use std::collections::{BTreeMap, BTreeSet};
use std::fs;
use std::io;
use std::path::Path;
use std::str::FromStr as _;

use openform_contracts::assembly::{Joint, Motion};
use openform_contracts::guide::{HandAction, ScreenAction, Step};
use openform_contracts::id::{InstanceId, PartId, WireId};
use openform_contracts::project::Project;
use openform_contracts::value::Quantity;

use crate::error::ProjectError;
use crate::folder;

pub const FOLDER: &str = "steps";
const MOST_STEPS: usize = 200;
const MOST_BYTES: usize = 64 * 1024;

#[derive(Debug, Default, PartialEq)]
pub struct Steps {
    /// In the order to do them, each with its file as it is.
    pub steps: Vec<(String, Step, Vec<u8>)>,
    pub gaps: Vec<String>,
}

pub fn valid_id(id: &str) -> bool {
    PartId::from_str(id).is_ok()
}

fn too_long(action: &ScreenAction) -> bool {
    let long = |text: &str, most: usize| text.chars().count() > most;
    match action {
        ScreenAction::Click { on: name } | ScreenAction::Paste { into: name } => long(name, 80),
        ScreenAction::Copy { text } | ScreenAction::Type { text } => long(text, 4000),
        ScreenAction::Press { keys } => keys.len() > 4 || keys.iter().any(|k| long(k, 20)),
    }
}

fn problem(step: &Step) -> Option<&'static str> {
    let long = |text: &str, most: usize| text.chars().count() > most;
    let longer = |text: &Option<String>, most| text.as_deref().is_some_and(|t| long(t, most));
    if step.title.trim().is_empty() || long(&step.title, 80) {
        Some("needs a title of 80 characters at most")
    } else if step.instruction.trim().is_empty() || long(&step.instruction, 240) {
        Some("needs an instruction of 240 characters at most")
    } else if longer(&step.more, 4000) {
        Some("has over 4000 characters in more")
    } else if longer(&step.caution, 240) || longer(&step.check, 240) {
        Some("has a caution or a check of over 240 characters")
    } else if step.tools.len() > 20 || step.tools.iter().any(|t| long(t, 60)) {
        Some("has over 20 tools, or one with a name of over 60 characters")
    } else if step.computer.len() > 12 || step.computer.iter().any(too_long) {
        Some(
            "has over 12 things to do on a computer, or one with a text of over 4000 characters or a name of over 80",
        )
    } else {
        None
    }
}

/// The steps of the folder. A file that cannot be used is a gap, and the others count.
pub fn read(root: &Path, project: &Project) -> Result<Steps, ProjectError> {
    let disk = |why| ProjectError::Disk {
        file: FOLDER.into(),
        why,
    };
    if !folder::no_link(root, FOLDER)? {
        return Ok(Steps::default());
    }
    let mut names = Vec::new();
    match fs::read_dir(root.join(FOLDER)) {
        Ok(entries) => {
            for entry in entries {
                let name = entry.map_err(disk)?.file_name();
                if let Some(id) = name.to_str().and_then(|n| n.strip_suffix(".json"))
                    && valid_id(id)
                {
                    names.push(id.to_owned());
                }
            }
        }
        Err(why) if why.kind() == io::ErrorKind::NotFound => {}
        Err(why) => return Err(disk(why)),
    }
    names.sort();
    let mut gaps = Vec::new();
    if names.len() > MOST_STEPS {
        gaps.push(format!("Only the first {MOST_STEPS} steps are read."));
        names.truncate(MOST_STEPS);
    }
    let mut found = BTreeMap::new();
    for id in names {
        let file = format!("{FOLDER}/{id}.json");
        let read = folder::read_file(root, &file)
            .map_err(|why| why.to_string())
            .and_then(|bytes| bytes.ok_or_else(|| "it is gone".to_owned()))
            .and_then(|bytes| {
                if bytes.len() > MOST_BYTES {
                    return Err("it is over 64 KB".to_owned());
                }
                let step: Step = serde_json::from_slice(&bytes).map_err(|why| why.to_string())?;
                match problem(&step) {
                    Some(why) => Err(format!("it {why}")),
                    None => Ok((step, bytes)),
                }
            });
        match read {
            Ok(step) => {
                found.insert(id, step);
            }
            Err(why) => gaps.push(format!("{file} is left out: {why}.")),
        }
    }
    let steps = ordered(found, &mut gaps);
    if !steps.is_empty() {
        check(project, &steps, &mut gaps);
    }
    Ok(Steps { steps, gaps })
}

/// Each step after those it waits for, and otherwise by id.
fn ordered(
    mut left: BTreeMap<String, (Step, Vec<u8>)>,
    gaps: &mut Vec<String>,
) -> Vec<(String, Step, Vec<u8>)> {
    let all: BTreeSet<String> = left.keys().cloned().collect();
    for (id, (step, _)) in &left {
        for before in &step.after {
            if !all.contains(before) {
                gaps.push(format!("Step {id} waits for {before}, which is no step."));
            }
        }
    }
    let mut done = BTreeSet::new();
    let mut steps = Vec::new();
    while !left.is_empty() {
        let ready = left.iter().find(|(_, (step, _))| {
            let waits = |id: &String| all.contains(id) && !done.contains(id);
            !step.after.iter().any(waits)
        });
        let id = match ready {
            Some((id, _)) => id.clone(),
            None => {
                let ids: Vec<_> = left.keys().cloned().collect();
                gaps.push(format!(
                    "These steps wait for one another in a circle: {}.",
                    ids.join(", ")
                ));
                ids[0].clone()
            }
        };
        if let Some((step, bytes)) = left.remove(&id) {
            done.insert(id.clone());
            steps.push((id, step, bytes));
        }
    }
    steps
}

/// A piece is brought out in the step that first wires it, or the one before, not long before.
fn early(
    project: &Project,
    steps: &[(String, Step, Vec<u8>)],
    at: usize,
    piece: &InstanceId,
    gaps: &mut Vec<String>,
) {
    // A motor is screwed in with what it turns, which can be long before it is wired.
    let turns = |j: &Joint| j.parent == *piece && !matches!(j.moves, Motion::Fixed);
    if project.joints.iter().any(turns) {
        return;
    }
    let (id, step, _) = &steps[at];
    let wired = |wire: &WireId| {
        project
            .wires
            .iter()
            .any(|w| w.id == *wire && (w.from.instance_id == *piece || w.to.instance_id == *piece))
    };
    let name = project
        .instances
        .iter()
        .find(|x| x.id == *piece)
        .map(|x| x.name.as_str())
        .unwrap_or("a piece");
    let first = steps
        .iter()
        .enumerate()
        .skip(at)
        .find(|(_, (_, s, _))| s.breadboard == step.breadboard && s.wires.iter().any(wired));
    if let Some((first, (other, ..))) = first
        && first > at + 1
    {
        gaps.push(format!(
            "Step {id} brings out \"{name}\" before it is used in step {other}: move it there."
        ));
    }
}

/// Where the steps and the product do not fit.
fn check(project: &Project, steps: &[(String, Step, Vec<u8>)], gaps: &mut Vec<String>) {
    let mut pieces: BTreeMap<_, u32> = BTreeMap::new();
    // What is tried on a breadboard is put in again afterwards.
    let mut tried = BTreeSet::new();
    let mut wires = BTreeSet::new();
    let mut loose: BTreeMap<_, u64> = BTreeMap::new();
    for (at, (id, step, _)) in steps.iter().enumerate() {
        let shows = !step.pieces.is_empty()
            || !step.wires.is_empty()
            || !step.computer.is_empty()
            || step.action.is_some();
        // The last step may name nothing: it shows the finished product.
        if !shows && (at == 0 || at + 1 < steps.len()) {
            gaps.push(format!(
                "Step {id} has nothing to show: give it pieces, wires, computer or action."
            ));
        }
        if let Some(
            HandAction::Solder { at: on }
            | HandAction::Plug { into: on }
            | HandAction::Unplug { from: on },
        ) = &step.action
            && !project.instances.iter().any(|x| x.id == *on)
        {
            gaps.push(format!(
                "Step {id} names a piece that the product does not have: {on}."
            ));
        }
        for piece in &step.pieces {
            early(project, steps, at, piece, gaps);
        }
        for piece in &step.pieces {
            if project.instances.iter().any(|x| x.id == *piece) {
                if step.breadboard {
                    tried.insert((piece, id));
                } else {
                    *pieces.entry(piece).or_default() += 1;
                }
            } else {
                gaps.push(format!(
                    "Step {id} names a piece that the product does not have: {piece}."
                ));
            }
        }
        for wire in &step.wires {
            if project.wires.iter().any(|x| x.id == *wire) {
                wires.insert(wire);
            } else {
                gaps.push(format!(
                    "Step {id} names a wire that the product does not have: {wire}."
                ));
            }
        }
        for used in &step.parts {
            if project.parts.iter().any(|p| p.id == used.part_id) {
                *loose.entry(&used.part_id).or_default() += u64::from(used.count);
            } else {
                gaps.push(format!(
                    "Step {id} names a part that the product does not have: {}.",
                    used.part_id
                ));
            }
        }
    }
    for piece in tried
        .iter()
        .map(|(piece, _)| *piece)
        .collect::<BTreeSet<_>>()
    {
        if tried.iter().filter(|(p, _)| *p == piece).count() > 1 {
            gaps.push(format!(
                "More than one step puts {piece} into the breadboard."
            ));
        }
    }
    for x in &project.instances {
        match pieces.get(&x.id) {
            None => gaps.push(format!("No step puts in the piece \"{}\".", x.name)),
            Some(1) => {}
            Some(_) => gaps.push(format!(
                "More than one step puts in the piece \"{}\".",
                x.name
            )),
        }
    }
    let unwired = project
        .wires
        .iter()
        .filter(|w| !wires.contains(&w.id))
        .count();
    if unwired > 0 {
        let all = project.wires.len();
        gaps.push(format!("No step connects {unwired} of the {all} wires."));
    }
    for part in &project.parts {
        // Those that are pieces are counted above.
        let placed = project
            .instances
            .iter()
            .filter(|x| x.part_id == part.id)
            .count() as u64;
        let need = u64::from(part.count).saturating_sub(placed);
        let used = loose.get(&part.id).copied().unwrap_or_default();
        if used < need {
            gaps.push(format!(
                "No step puts in {} of \"{}\".",
                need - used,
                part.name
            ));
        } else if used > need {
            gaps.push(format!(
                "The steps use more of \"{}\" than the product has: {}.",
                part.name, part.count
            ));
        }
    }
}

/// openform's own warnings for a step, from the names of its tools and parts and
/// the volts of its pins. Words alone, so it can miss one: the screen never says
/// that a step without a warning is safe.
pub fn cautions(project: &Project, step: &Step) -> Vec<String> {
    let instances = step.pieces.iter().filter_map(|id| {
        let found = project.instances.iter().find(|x| x.id == *id);
        found.map(|x| &x.part_id)
    });
    let ends = step
        .wires
        .iter()
        .filter_map(|id| project.wires.iter().find(|w| w.id == *id));
    let wired = ends.flat_map(|w| [&w.from, &w.to]).filter_map(|end| {
        let found = project.instances.iter().find(|x| x.id == end.instance_id);
        found.map(|x| &x.part_id)
    });
    let ids: BTreeSet<_> = instances
        .chain(wired)
        .chain(step.parts.iter().map(|p| &p.part_id))
        .collect();
    let parts: Vec<_> = project
        .parts
        .iter()
        .filter(|p| ids.contains(&p.id))
        .collect();
    let words = |texts: Vec<&str>| {
        let text = texts.join(" ").to_lowercase();
        let found: BTreeSet<String> = text
            .split(|c: char| !c.is_alphanumeric())
            .map(str::to_owned)
            .collect();
        found
    };
    let tools = words(step.tools.iter().map(String::as_str).collect());
    let names = words(parts.iter().map(|p| p.name.as_str()).collect());
    let any = |set: &BTreeSet<String>, wanted: &[&str]| wanted.iter().any(|w| set.contains(*w));
    let mains = any(&names, &["mains"])
        || parts
            .iter()
            .flat_map(|p| &p.pins)
            .any(|pin| matches!(pin.volts, Quantity::Known { number, .. } if number > 50.0));
    let mut out = Vec::new();
    if mains {
        out.push(
            "Mains voltage can kill. Unplug it, and have a qualified person check this.".to_owned(),
        );
    }
    if any(&names, &["lipo", "lithium", "18650", "liion"])
        || names.contains("li") && names.contains("ion")
    {
        out.push(
            "A lithium cell can catch fire if it is shorted, pierced, crushed or heated."
                .to_owned(),
        );
    }
    if any(&tools, &["solder", "soldering", "heat", "hot"]) {
        out.push("Hot tool: it burns, and the fumes should not be breathed in.".to_owned());
    }
    if any(&tools, &["knife", "blade", "cutter", "scalpel"]) {
        out.push("Sharp blade: cut away from yourself.".to_owned());
    }
    out
}

#[cfg(test)]
mod tests {
    use std::fs;

    use super::*;
    use crate::store::ProjectStore;

    fn written(root: &Path, id: &str, text: &str) {
        fs::create_dir_all(root.join(FOLDER)).unwrap();
        fs::write(root.join(FOLDER).join(format!("{id}.json")), text).unwrap();
    }

    fn a_step(title: &str, after: &str) -> String {
        format!(r#"{{ "title": "{title}", "instruction": "Do it.", "after": [{after}] }}"#)
    }

    fn ids(steps: &Steps) -> Vec<&str> {
        steps.steps.iter().map(|(id, ..)| id.as_str()).collect()
    }

    #[test]
    fn steps_come_after_those_they_wait_for_and_faults_are_said() {
        let folder = tempfile::tempdir().unwrap();
        let store = ProjectStore::create(folder.path(), "Arm", jiff::Timestamp::now())
            .unwrap()
            .0;
        assert_eq!(
            read(folder.path(), store.project()).unwrap(),
            Steps::default()
        );
        written(folder.path(), "a", &a_step("Last", r#""b""#));
        written(folder.path(), "b", &a_step("First", ""));
        written(folder.path(), "c", "{");
        written(
            folder.path(),
            "d",
            r#"{ "title": "T", "instruction": "I", "pieces": ["ghost"], "after": ["none"] }"#,
        );
        let found = read(folder.path(), store.project()).unwrap();
        assert_eq!(ids(&found), ["b", "a", "d"]);
        let gaps = found.gaps.join("\n");
        assert!(gaps.contains("steps/c.json is left out"), "{gaps}");
        assert!(gaps.contains("waits for none"), "{gaps}");
        assert!(gaps.contains("does not have: ghost"), "{gaps}");
    }

    #[test]
    fn a_circle_is_said_and_every_step_is_still_shown() {
        let folder = tempfile::tempdir().unwrap();
        let store = ProjectStore::create(folder.path(), "Arm", jiff::Timestamp::now())
            .unwrap()
            .0;
        written(folder.path(), "a", &a_step("A", r#""b""#));
        written(folder.path(), "b", &a_step("B", r#""a""#));
        let found = read(folder.path(), store.project()).unwrap();
        assert_eq!(ids(&found), ["a", "b"]);
        assert!(found.gaps.iter().any(|g| g.contains("circle")));
    }

    #[test]
    fn a_hot_tool_is_warned_of_whatever_the_writer_said() {
        let folder = tempfile::tempdir().unwrap();
        let store = ProjectStore::create(folder.path(), "Arm", jiff::Timestamp::now())
            .unwrap()
            .0;
        let step: Step = serde_json::from_str(
            r#"{ "title": "T", "instruction": "I", "tools": ["Soldering iron"] }"#,
        )
        .unwrap();
        assert!(cautions(store.project(), &step)[0].contains("Hot tool"));
    }
}
