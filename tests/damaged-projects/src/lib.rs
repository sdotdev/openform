//! Project folders that are broken on purpose.
//!
//! Each one starts as the frozen project of the current format, in
//! `tests/fixtures/projects`, and is then damaged in one way. They are made rather than committed, because git
//! would tidy some of the damage away.

use std::fs;
use std::io;
use std::path::{Path, PathBuf};

use openform_contracts::project::PROJECT_SCHEMA_VERSION;
use serde_json::{Value, json};
use sha2::{Digest as _, Sha256};

/// What openform should do when the folder is opened.
#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Expect {
    /// It does not open, and the message holds this. Nothing in it is changed.
    Refused(&'static str),
    /// It opens to read only, for this reason. Nothing in it is changed.
    ReadOnly(&'static str),
    /// It opens for writing, and tells the user these things, in this order.
    Opens(&'static [&'static str]),
}

pub struct Case {
    pub name: &'static str,
    pub about: &'static str,
    pub expect: Expect,
    damage: fn(&Path) -> io::Result<()>,
}

impl Case {
    /// Makes the folder, inside `parent`, and returns it.
    pub fn make(&self, parent: &Path) -> io::Result<PathBuf> {
        let folder = parent.join(self.name);
        copy(&fixture(), &folder)?;
        (self.damage)(&folder)?;
        Ok(folder)
    }
}

/// The healthy project that each case starts from.
pub fn fixture() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../fixtures/projects")
        .join(format!("v{PROJECT_SCHEMA_VERSION}"))
}

fn copy(from: &Path, to: &Path) -> io::Result<()> {
    fs::create_dir(to)?;
    for entry in fs::read_dir(from)? {
        let entry = entry?;
        let target = to.join(entry.file_name());
        if entry.file_type()?.is_dir() {
            copy(&entry.path(), &target)?;
        } else {
            fs::copy(entry.path(), target)?;
        }
    }
    Ok(())
}

/// Changes one JSON file.
fn edit(folder: &Path, file: &str, change: impl FnOnce(&mut Value)) -> io::Result<()> {
    let path = folder.join(file);
    let mut value: Value = serde_json::from_slice(&fs::read(&path)?)?;
    change(&mut value);
    fs::write(path, format!("{value:#}\n"))
}

fn replace(folder: &Path, file: &str, from: &str, to: &str) -> io::Result<()> {
    let path = folder.join(file);
    let text = fs::read_to_string(&path)?;
    if !text.contains(from) {
        return Err(io::Error::other(format!("{file} has no {from}")));
    }
    fs::write(path, text.replacen(from, to, 1))
}

fn cut_short(folder: &Path, file: &str) -> io::Result<()> {
    let path = folder.join(file);
    let bytes = fs::read(&path)?;
    fs::write(path, &bytes[..bytes.len() / 2])
}

/// openform's fingerprint of a file's contents, as its journal holds it.
fn fingerprint(bytes: &[u8]) -> String {
    Sha256::digest(bytes)[..16]
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect()
}

const NEW_BRIEF: &[u8] = b"The brief as it was being saved.\n";

/// A save that was cut short after it counted: the plan is written, the new
/// file is beside it, and nothing is in place yet.
fn cut_save(folder: &Path) -> io::Result<()> {
    let journal = folder.join(".openform/journal");
    fs::create_dir_all(&journal)?;
    let before = fingerprint(&fs::read(folder.join("brief.md"))?);
    let plan = json!({
        "format": 1,
        "reason": { "for": "save" },
        "writes": [{ "file": "brief.md", "before": before, "after": fingerprint(NEW_BRIEF) }],
        "removes": [],
    });
    fs::write(journal.join("0"), NEW_BRIEF)?;
    fs::write(journal.join("plan.json"), plan.to_string())
}

macro_rules! cases {
    ($($name:ident: $expect:expr, $about:literal, |$f:ident| $damage:expr;)*) => {
        /// Every case that can be made on this system.
        pub fn all() -> Vec<Case> {
            let mut all = vec![$({
                fn damage($f: &Path) -> io::Result<()> {
                    $damage
                }
                Case { name: stringify!($name), about: $about, expect: $expect, damage }
            }),*];
            all.extend(linked_part());
            all
        }
    };
}

use Expect::{Opens, ReadOnly, Refused};

cases! {
    no_manifest: Refused("is not an openform project"),
        "Someone's own folder, with no openform.json.",
        |f| fs::remove_file(f.join("openform.json"));
    empty_manifest: Refused("openform.json could not be read"),
        "openform.json is empty, as after a full disk in another program.",
        |f| fs::write(f.join("openform.json"), "");
    truncated_manifest: Refused("openform.json could not be read"),
        "openform.json is cut off half way.",
        |f| cut_short(f, "openform.json");
    no_schema_version: Refused("it has no schema_version"),
        "openform.json does not say its format.",
        |f| edit(f, "openform.json", |m| {
            m.as_object_mut().map(|m| m.remove("schema_version"));
        });
    newer_format: ReadOnly("newer_version"),
        "Made by a newer openform.",
        |f| edit(f, "openform.json", |m| m["schema_version"] = json!(99));
    unknown_field: ReadOnly("unknown_field"),
        "A part holds a field that openform does not know.",
        |f| edit(f, "parts/lid.json", |p| p["colour"] = json!("red"));
    truncated_part: Refused("parts/lid.json could not be read"),
        "A part is cut off half way.",
        |f| cut_short(f, "parts/lid.json");
    repeated_name: Refused("duplicate field `name`"),
        "A part names one field twice, so one value would be lost.",
        |f| replace(f, "parts/lid.json", "\"name\": \"Lid\",", "\"name\": \"Lid\", \"name\": \"Base\",");
    wrong_type: Refused("parts/lid.json could not be read"),
        "A count is written as words.",
        |f| edit(f, "parts/lid.json", |p| p["count"] = json!("one"));
    none_of_a_part: Refused("the product uses none of"),
        "A part's count is zero.",
        |f| edit(f, "parts/lid.json", |p| p["count"] = json!(0));
    missing_material: Refused("al-6061"),
        "A part is made of a material that is not there.",
        |f| fs::remove_file(f.join("materials/al-6061.json"));
    missing_task: Refused("t1"),
        "A task waits for one that is not there.",
        |f| fs::remove_file(f.join("tasks/t1.json"));
    // Format 1 refuses this. Format 2 (package 2.0) leaves the file out and
    // says that it looks like a copy.
    id_is_not_name: if PROJECT_SCHEMA_VERSION == 1 {
        Refused("which is not its name")
    } else {
        Opens(&["left_out"])
    },
        "The id inside a task was changed by hand.",
        |f| edit(f, "tasks/t2.json", |t| t["id"] = json!("later"));
    brief_not_text: Refused("it is not UTF-8 text"),
        "The brief was saved in an old Windows encoding.",
        |f| fs::write(f.join("brief.md"), b"A lid of 5 \xb5m.\n");
    too_large: Refused("larger than 16 MB"),
        "The brief is far too large.",
        |f| fs::write(f.join("brief.md"), vec![b'a'; 16 * 1024 * 1024 + 1]);
    folder_for_a_file: Refused("it is not an ordinary file"),
        "A folder has a part's name.",
        |f| {
            fs::remove_file(f.join("parts/servo.json"))?;
            fs::create_dir(f.join("parts/servo.json"))
        };
    sync_copies: Opens(&["left_out", "left_out"]),
        "A sync program left two copies of a part.",
        |f| {
            fs::copy(f.join("parts/lid.json"), f.join("parts/lid-DESKTOP-7F3K.json"))?;
            fs::copy(f.join("parts/lid.json"), f.join("parts/lid (conflicted copy).json"))?;
            Ok(())
        };
    windows_editor: Opens(&[]),
        "Saved by an editor that adds a byte order mark and Windows line ends.",
        |f| {
            let path = f.join("parts/lid.json");
            let text = fs::read_to_string(&path)?.replace('\n', "\r\n");
            fs::write(path, format!("\u{feff}{text}"))
        };
    cut_save: Opens(&["save_finished"]),
        "openform was killed during a save, after the save counted.",
        |f| cut_save(f);
    cut_save_then_edited: Opens(&["save_finished", "kept_aside"]),
        "A save was cut short, and the user then edited the same file.",
        |f| {
            cut_save(f)?;
            fs::write(f.join("brief.md"), "My own change.\n")
        };
    cut_before_it_counted: Opens(&[]),
        "openform was killed before the save counted. The old state stands.",
        |f| {
            cut_save(f)?;
            fs::rename(f.join(".openform/journal/plan.json"), f.join(".openform/journal/plan.new"))
        };
    lost_staged_file: Refused("is gone"),
        "A save was cut short, and its new file has since been deleted.",
        |f| {
            cut_save(f)?;
            fs::remove_file(f.join(".openform/journal/0"))
        };
    damaged_plan: Refused("plan.json could not be read"),
        "The plan of an unfinished save is cut off.",
        |f| {
            cut_save(f)?;
            cut_short(f, ".openform/journal/plan.json")
        };
    newer_plan: Refused("newer openform"),
        "A newer openform left a save unfinished.",
        |f| {
            cut_save(f)?;
            edit(f, ".openform/journal/plan.json", |p| p["format"] = json!(99))
        };
    plan_reaches_outside: Refused("which is not part of a project"),
        "A downloaded project whose plan would write outside it.",
        |f| {
            cut_save(f)?;
            edit(f, ".openform/journal/plan.json", |p| {
                p["writes"][0]["file"] = json!("../outside.txt");
            })
        };
}

/// Only where an ordinary user may make a link.
fn linked_part() -> Option<Case> {
    #[cfg(unix)]
    {
        fn damage(folder: &Path) -> io::Result<()> {
            let outside = folder.with_extension("outside.json");
            fs::rename(folder.join("parts/lid.json"), &outside)?;
            std::os::unix::fs::symlink(outside, folder.join("parts/lid.json"))
        }
        Some(Case {
            name: "linked_part",
            about: "A part that is a link to a file somewhere else.",
            expect: Refused("is a link to somewhere else"),
            damage,
        })
    }
    #[cfg(not(unix))]
    None
}
