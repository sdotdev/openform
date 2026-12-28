//! What a commit says of the changes in it, for somebody who looks at the history with
//! another program.

use std::collections::{BTreeMap, BTreeSet};

use openform_contracts::path::RECORD_FOLDERS;
use serde_json::Value;

use crate::folder::{BRIEF, MANIFEST};
use crate::git::{Changes, is_unseen};
use crate::store::BUYING;

/// As much as most programs show of the first line.
const SHORT: usize = 72;
/// More than this is counted and not named.
const NAMED: usize = 3;
/// The older versions and the contents of results, which say nothing by themselves.
const RESULTS: [&str; 2] = ["artifacts/files/", "artifacts/older/"];

/// What one of a list is called, and several.
const LISTS: [(&str, &str, &str); 10] = [
    ("parts", "part", "parts"),
    ("instances", "piece", "pieces"),
    ("joints", "joint", "joints"),
    ("wires", "wire", "wires"),
    ("artifacts", "result", "results"),
    ("materials", "material", "materials"),
    ("friction", "friction pair", "friction pairs"),
    ("requirements", "requirement", "requirements"),
    ("simulations", "simulation", "simulations"),
    ("tasks", "task", "tasks"),
];
const _: () = assert!(LISTS.len() == RECORD_FOLDERS.len());

/// Begins with one line that says the most, and then has one line for each thing.
pub fn message(project: &str, changes: &Changes) -> String {
    let project = one_line(project);
    if changes.is_first {
        return format!("Begin the history of {project}");
    }
    let mut lines = Vec::new();
    let mut others = Vec::new();
    // Per list: the names of those that are new, changed and gone.
    let mut lists: BTreeMap<&str, [Vec<String>; 3]> = BTreeMap::new();
    let mut sized = Vec::new();
    // Each result has a copy of its files that the user can read.
    let mut copies = BTreeSet::new();
    for (path, was, is) in changes.paths() {
        if RESULTS.iter().any(|folder| path.starts_with(folder)) {
            continue;
        }
        let list = path.split_once('/').map_or("", |(list, _)| list);
        if path == MANIFEST {
            lines.push("The project's name or settings".to_owned());
        } else if path == BRIEF {
            lines.push("The brief".to_owned());
        } else if path == BUYING {
            lines.push("The buying list".to_owned());
        } else if !(RECORD_FOLDERS.contains(&list) && path.ends_with(".json")) {
            others.push(path);
        } else {
            let before = was.then(|| changes.before(path)).flatten().and_then(json);
            let after = is.then(|| changes.now(path)).flatten().and_then(json);
            for record in [&before, &after].into_iter().flatten() {
                copies.extend(files_of(record));
            }
            if let (Some(before), Some(after)) = (&before, &after)
                && let Some(line) = sizes(changes, before, after)
            {
                lines.insert(0, line);
                sized.extend(about(after));
                continue;
            }
            let name = after.as_ref().or(before.as_ref()).map(name_of);
            let which = match (was, is) {
                (false, _) => 0,
                (true, true) => 1,
                (true, false) => 2,
            };
            let name = name.unwrap_or_else(|| path.to_owned());
            // The weight and the code of a part change with its sizes.
            let of = after
                .as_ref()
                .and_then(about)
                .unwrap_or_else(|| name.clone());
            lists.entry(list).or_default()[which].push(format!("{of}\n{name}"));
        }
    }
    for (list, one, many) in LISTS {
        let Some(all) = lists.remove(list) else {
            continue;
        };
        for (what, names) in ["New", "Changed", "Removed"].into_iter().zip(all) {
            let names: Vec<&str> = names
                .iter()
                .filter_map(|both| both.split_once('\n'))
                .filter(|(of, _)| what != "Changed" || !sized.iter().any(|s| s == of))
                .map(|(_, name)| name)
                .collect();
            match names.len() {
                0 => {}
                1 => lines.push(format!("{what} {one}: {}", names[0])),
                n if n <= NAMED => lines.push(format!("{what} {many}: {}", names.join(", "))),
                n => lines.push(format!("{what} {many}: {n}")),
            }
        }
    }
    others.retain(|path| !copies.contains(*path));
    match others.len() {
        0 => {}
        1 => lines.push(format!("File {}", one_line(others[0]))),
        n => lines.push(format!("{n} other files")),
    }
    let Some(first) = lines.first() else {
        return "Results that nothing uses any more".into();
    };
    let whole = lines.join(". ");
    if whole.chars().count() <= SHORT {
        return whole;
    }
    let rest = lines.len() - 1;
    let more = match rest {
        0 => String::new(),
        1 => ", and one more change".into(),
        n => format!(", and {n} more changes"),
    };
    let room = SHORT - more.chars().count();
    let mut subject = first.clone();
    if subject.chars().count() > room {
        subject = subject.chars().take(room - 1).collect::<String>() + "…";
    }
    format!("{subject}{more}\n\n- {}", lines.join("\n- "))
}

/// Which sizes of a part changed, when this is its shape.
fn sizes(changes: &Changes, before: &Value, after: &Value) -> Option<String> {
    let [old, new] = [before, after].map(|result| {
        let files = result.get("latest")?.get("files")?.as_array()?;
        let name = |file: &Value| Some(file.get("path")?.as_str()?.ends_with("/shape.json"));
        let file = files.iter().find(|f| name(f) == Some(true))?;
        let sha256 = file.get("sha256")?.as_str()?;
        // It becomes a part of a path.
        if sha256.len() != 64 || !sha256.bytes().all(|b| b.is_ascii_hexdigit()) {
            return None;
        }
        json(changes.now(&format!("artifacts/files/{sha256}"))?)?
            .get("sizes")?
            .as_array()
            .cloned()
    });
    let (old, new) = (old?, new?);
    let mut all = Vec::new();
    for size in &new {
        let [label, unit] = ["label", "unit"].map(|field| size.get(field)?.as_str());
        let value = size.get("value")?.as_f64()?;
        let was = old.iter().find(|o| o.get("id") == size.get("id"));
        let was = was.and_then(|o| o.get("value")?.as_f64())?;
        if was != value {
            let unit = unit
                .map(|u| format!(" {}", one_line(u)))
                .unwrap_or_default();
            all.push(format!(
                "{} {was} to {value}{unit}",
                lower(&one_line(label?))
            ));
        }
    }
    let name = one_line(after.get("name")?.as_str()?);
    // The app calls it "Lid, the shape".
    let name = name.strip_suffix(", the shape").unwrap_or(&name);
    (!all.is_empty()).then(|| format!("{name}: {}", all.join(", ")))
}

/// Where the files of a result are for the user.
fn files_of(result: &Value) -> Vec<String> {
    let files = result.get("latest").and_then(|latest| latest.get("files"));
    let files = files.and_then(Value::as_array).into_iter().flatten();
    let path = |file: &Value| Some(file.get("path")?.as_str()?.to_owned());
    files.filter_map(path).collect()
}

fn json(bytes: Vec<u8>) -> Option<Value> {
    serde_json::from_slice(&bytes).ok()
}

fn name_of(record: &Value) -> String {
    let field = |name: &str| record.get(name)?.as_str();
    let name = ["name", "title", "text", "id"].into_iter().find_map(field);
    let name = one_line(name.unwrap_or_default());
    match name.chars().count() > 50 {
        true => name.chars().take(49).collect::<String>() + "…",
        false => name,
    }
}

/// The part that a result is about, or the id of the record itself.
fn about(record: &Value) -> Option<String> {
    let of = match record.get("about") {
        Some(about) => about.get("id"),
        None => record.get("id"),
    };
    of?.as_str().map(str::to_owned)
}

fn one_line(text: &str) -> String {
    let words = text.split_whitespace().map(|word| {
        let seen = word.chars().filter(|c| !is_unseen(*c));
        seen.collect::<String>()
    });
    let words: Vec<String> = words.filter(|word| !word.is_empty()).collect();
    words.join(" ")
}

fn lower(text: &str) -> String {
    let mut all = text.chars();
    let first = all.next().map(char::to_lowercase);
    first.into_iter().flatten().chain(all).collect()
}
