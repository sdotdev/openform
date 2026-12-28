//! Changes several files as one step.
//!
//! 1. Write every new file to `.openform/journal/`, and wait until they are on
//!    the disk.
//! 2. Write `plan.json` there with a rename. This is the moment the change
//!    happens: before it, a crash leaves the old state; after it, the new one.
//! 3. Move the files into place, then remove the plan.
//!
//! After a crash, whoever opens the project next does step 3 again. Each move
//! can be repeated safely. Someone who may only read sees the plan's files in
//! place of the old ones.

use std::path::Path;

use serde::{Deserialize, Serialize};

use crate::error::{At, ProjectError};
use crate::files::{self, fingerprint};
use crate::folder::{self, Files, PRIVATE, is_ours, locate, read_file};
use crate::older;

const FOLDER: &str = ".openform/journal";
const PLAN: &str = ".openform/journal/plan.json";
const PLAN_DRAFT: &str = ".openform/journal/plan.new";
/// Goes up if an older openform could not finish a newer plan.
const FORMAT: u32 = 1;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Plan {
    format: u32,
    pub reason: Reason,
    writes: Vec<Write>,
    removes: Vec<Remove>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "for", rename_all = "snake_case")]
pub enum Reason {
    Save,
    Upgrade { from: u32, to: u32, backup: String },
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
struct Write {
    file: String,
    /// Fingerprints of what it replaces, if anything, and of what it brings.
    before: Option<String>,
    after: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
struct Remove {
    file: String,
    before: String,
}

/// A file that someone changed while a plan was unfinished.
#[derive(Debug, Clone, PartialEq)]
pub struct KeptAside {
    pub file: String,
    pub kept_at: String,
}

fn staged(n: usize) -> String {
    format!("{FOLDER}/{n}")
}

/// Turns the files in `old` into those in `new`, all of them or none.
pub fn change(
    root: &Path,
    old: &Files,
    new: &Files,
    reason: Reason,
    kept: &mut Vec<KeptAside>,
) -> Result<(), ProjectError> {
    let print = |path: &String| old.get(path).map(|b| fingerprint(b));
    let changed: Vec<(&String, &Vec<u8>)> = new
        .iter()
        .filter(|(path, bytes)| old.get(*path) != Some(bytes))
        .collect();
    let plan = Plan {
        format: FORMAT,
        reason,
        writes: changed
            .iter()
            .map(|(path, bytes)| Write {
                file: (*path).clone(),
                before: print(path),
                after: fingerprint(bytes),
            })
            .collect(),
        removes: old
            .iter()
            .filter(|(path, _)| !new.contains_key(*path))
            .map(|(path, bytes)| Remove {
                file: path.clone(),
                before: fingerprint(bytes),
            })
            .collect(),
    };
    if plan.writes.is_empty() && plan.removes.is_empty() {
        return Ok(());
    }
    if let Err(error) = commit(root, &changed, &plan) {
        // The rename may have happened even though something after it failed.
        if read_plan(root)?.is_none() {
            let _ = files::remove_folder(&locate(root, FOLDER));
            return Err(error);
        }
    }
    finish(root, &plan, kept)
}

fn commit(root: &Path, changed: &[(&String, &Vec<u8>)], plan: &Plan) -> Result<(), ProjectError> {
    clear(root)?;
    let folder = locate(root, FOLDER);
    files::make_folder(&folder).at(FOLDER)?;
    for (n, (path, bytes)) in changed.iter().enumerate() {
        files::write(&locate(root, &staged(n)), bytes).at(path)?;
    }
    files::write(&locate(root, PLAN_DRAFT), &folder::json(plan)?).at(PLAN)?;
    files::flush_folder(&folder).at(FOLDER)?;
    files::replace(&locate(root, PLAN_DRAFT), &locate(root, PLAN)).at(PLAN)?;
    files::flush_folder(&folder).at(FOLDER)
}

/// Removes what a save left when it was cut short before it counted.
pub fn clear(root: &Path) -> Result<(), ProjectError> {
    if folder::no_link(root, PRIVATE)? && folder::no_link(root, FOLDER)? {
        files::remove_folder(&locate(root, FOLDER)).at(FOLDER)?;
    }
    Ok(())
}

pub fn read_plan(root: &Path) -> Result<Option<Plan>, ProjectError> {
    if !folder::no_link(root, PRIVATE)? || !folder::no_link(root, FOLDER)? {
        return Ok(None);
    }
    let Some(bytes) = read_file(root, PLAN)? else {
        return Ok(None);
    };
    #[derive(Deserialize)]
    struct Head {
        format: u32,
    }
    let bad = |e: serde_json::Error| ProjectError::damaged(PLAN, e);
    let Head { format } = serde_json::from_slice(&bytes).map_err(bad)?;
    if format > FORMAT {
        return Err(ProjectError::Newer {
            found: format,
            known: FORMAT,
        });
    }
    let plan: Plan = serde_json::from_slice(&bytes).map_err(bad)?;
    let mut paths = plan
        .writes
        .iter()
        .map(|w| &w.file)
        .chain(plan.removes.iter().map(|r| &r.file));
    match paths.find(|p| !is_ours(p) && older::at(p).is_none()) {
        Some(path) => Err(ProjectError::damaged(
            PLAN,
            format!("it names {path}, which is not part of a project"),
        )),
        None => Ok(Some(plan)),
    }
}

/// What the plan brings for one file, or nothing when it is already in place.
fn incoming(root: &Path, n: usize, write: &Write) -> Result<Option<Vec<u8>>, ProjectError> {
    let Some(bytes) = read_file(root, &staged(n))? else {
        return Ok(None);
    };
    if fingerprint(&bytes) == write.after {
        Ok(Some(bytes))
    } else {
        Err(ProjectError::damaged(
            staged(n),
            format!("it should hold the new {}, and does not", write.file),
        ))
    }
}

fn lost(n: usize, file: &str) -> ProjectError {
    ProjectError::damaged(
        staged(n),
        format!(
            "it held the new {file}, and is gone. To go on with the files as they are, delete {FOLDER}"
        ),
    )
}

/// Whether the plan's new file is neither beside the plan nor in place. `now` is
/// what the file holds.
///
/// Anything but what was there before is fine: someone may have edited the file
/// after it was put in place.
fn is_lost(write: &Write, now: Option<&Vec<u8>>) -> bool {
    now.map(|b| fingerprint(b)) == write.before
}

/// Puts a plan's files in place. Safe to repeat, from any point. Says in `kept`
/// what it set aside, also when it could not finish.
pub fn finish(root: &Path, plan: &Plan, kept: &mut Vec<KeptAside>) -> Result<(), ProjectError> {
    let mut folders = std::collections::BTreeSet::from([root.to_owned()]);
    let late = |file: &str| {
        let file = file.to_owned();
        move |error| match error {
            ProjectError::Disk { why, .. } => ProjectError::NotInPlace { file, why },
            other => other,
        }
    };
    // Removals come first. When only the case of an id changes, the old and the
    // new name are one file on Windows and macOS.
    for Remove { file, before } in &plan.removes {
        let (list, name) = file.rsplit_once('/').unwrap_or(("", file));
        let real = if list.is_empty() {
            folder::no_link(root, file)?
        } else {
            folder::names(root, list)?.iter().any(|n| n == name)
        };
        if real {
            kept.extend(keep_aside(root, file, &[before]).map_err(late(file))?);
            let path = locate(root, file);
            files::remove(&path).at(file).map_err(late(file))?;
            folders.extend(path.parent().map(Path::to_owned));
        }
    }
    for (n, write) in plan.writes.iter().enumerate() {
        let file = &write.file;
        if incoming(root, n, write)?.is_none() {
            // Moved already, by the save that was cut short or by this one.
            if is_lost(write, read_file(root, file)?.as_ref()) {
                return Err(lost(n, file));
            }
            continue;
        }
        let known: Vec<&String> = write.before.iter().chain([&write.after]).collect();
        kept.extend(keep_aside(root, file, &known).map_err(late(file))?);
        let path = locate(root, file);
        if let Some(parent) = path.parent() {
            if let Some((list, _)) = file.rsplit_once('/') {
                folder::no_link(root, list)?;
            }
            files::make_folder(parent).at(file).map_err(late(file))?;
            folders.insert(parent.to_owned());
        }
        files::replace(&locate(root, &staged(n)), &path)
            .at(file)
            .map_err(late(file))?;
    }
    for path in folders.iter().filter(|p| p.is_dir()) {
        files::flush_folder(path)
            .at(path)
            .map_err(late(&path.display().to_string()))?;
    }
    files::remove(&locate(root, PLAN))
        .at(PLAN)
        .map_err(late(PLAN))?;
    // The change is complete. What is left is only tidying, and the next save
    // or open tidies too.
    let _ = files::remove_folder(&locate(root, FOLDER));
    Ok(())
}

/// Copies a file to `.openform/kept/` when it holds something the plan did not
/// know of, so that nobody's edit is lost.
pub fn keep_aside(
    root: &Path,
    file: &str,
    known: &[&String],
) -> Result<Option<KeptAside>, ProjectError> {
    let Some(bytes) = read_file(root, file)? else {
        return Ok(None);
    };
    let found = fingerprint(&bytes);
    if known.contains(&&found) {
        return Ok(None);
    }
    let kept_at = format!("{PRIVATE}/kept/{found}/{file}");
    folder::no_link(root, &kept_at)?;
    let path = locate(root, &kept_at);
    if let Some(parent) = path.parent() {
        files::make_folder(parent).at(&kept_at)?;
        files::write(&path, &bytes).at(&kept_at)?;
        files::flush_folder(parent).at(&kept_at)?;
    }
    Ok(Some(KeptAside {
        file: file.into(),
        kept_at,
    }))
}

/// What an unfinished save is about to put at a path.
pub fn brings(root: &Path, path: &str) -> Result<Option<Vec<u8>>, ProjectError> {
    let Some(plan) = read_plan(root)? else {
        return Ok(None);
    };
    match plan.writes.iter().enumerate().find(|(_, w)| w.file == path) {
        Some((n, write)) => incoming(root, n, write),
        None => Ok(None),
    }
}

/// Shows `files` as they will be once the plan is finished, for someone who may
/// only read. Older versions of results are not among them, and are read by path.
pub fn overlay(root: &Path, plan: &Plan, files: &mut Files) -> Result<(), ProjectError> {
    for remove in &plan.removes {
        files.remove(&remove.file);
    }
    for (n, write) in plan.writes.iter().enumerate() {
        match incoming(root, n, write)? {
            _ if older::at(&write.file).is_some() => {}
            Some(bytes) => {
                files.insert(write.file.clone(), bytes);
            }
            // It was moved into place after the old one was read. Read again.
            None if is_lost(write, files.get(&write.file)) => {
                return Err(lost(n, &write.file));
            }
            None => {}
        }
    }
    Ok(())
}
