//! A yes for all agents of one run, each in a work copy of its own.
//!
//! An agent's program could make a folder beside the copies, or put a link in the
//! place of one. So openform's core says which folders are copies, for how long and
//! of which run, and a folder counts only while it is one of them.

use std::fs;
use std::io;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Weak};

use openform_contracts::event::Context;
use openform_contracts::kinds::{Action, ExactCommand};
use openform_processes::Program;

use crate::folder::elsewhere;
use crate::gate::{Gate, Refused};
use crate::wanted::text;

/// How the user reads an agent's own folder in the arguments.
const OWN: &str = "<its own folder>";

/// One folder that openform's core made for one agent of a run. It counts until the
/// last one of these is dropped, and no longer than the run.
#[derive(Debug, Clone)]
pub struct WorkCopy(Arc<PathBuf>);

/// For [`crate::Agent::in_crew`].
#[derive(Debug, Clone)]
pub struct InCrew {
    pub copy: WorkCopy,
    /// The folder of openform's own that holds the run's copies, as openform writes it.
    pub inside: PathBuf,
    /// How many agents the run may have at the same time.
    pub at_once: u32,
    /// What each of them may use, for the user to read, such as "your plan".
    pub pays: String,
}

/// The copies of one run that are in use.
#[derive(Default)]
pub(crate) struct Copies(Vec<Weak<PathBuf>>);

impl Copies {
    fn add(&mut self, copy: &WorkCopy) {
        self.0.retain(|old| old.strong_count() > 0);
        self.0.push(Arc::downgrade(&copy.0));
    }

    pub fn has(&self, copy: &Weak<PathBuf>) -> bool {
        self.0.iter().any(|one| one.ptr_eq(copy))
    }

    fn in_use(&self) -> usize {
        self.0.iter().filter(|one| one.strong_count() > 0).count()
    }
}

impl InCrew {
    /// Whether the program would still work in its copy, and not where a link leads.
    pub fn is_at(&self, folder: &Path) -> bool {
        fs::canonicalize(folder).is_ok_and(|real| real == *self.copy.0)
    }
}

impl Gate {
    /// Only for a folder that openform itself just made for an agent of this run, or
    /// goes on with. `project` is the user's own folder, which is never a copy.
    pub fn work_copy(
        &self,
        context: &Context,
        folder: &Path,
        project: &Path,
    ) -> Result<WorkCopy, Refused> {
        let unclear = |why: String| Refused::Unclear(why);
        let failed = |e: io::Error| unclear(format!("{}: {e}", folder.display()));
        if elsewhere(folder) {
            return Err(unclear(format!(
                "{} is on another computer",
                folder.display()
            )));
        }
        if !fs::symlink_metadata(folder).map_err(failed)?.is_dir() {
            return Err(unclear(format!("{} is not a folder", folder.display())));
        }
        let real = fs::canonicalize(folder).map_err(failed)?;
        let project = fs::canonicalize(project).map_err(failed)?;
        if real.starts_with(&project) || project.starts_with(&real) {
            return Err(unclear("it is the project itself".into()));
        }
        let copy = WorkCopy(Arc::new(real));
        self.in_run(context, |copies| copies.add(&copy))?;
        Ok(copy)
    }
}

/// What a yes for all agents of a run is for. Everything in it has to be the same.
#[derive(Clone)]
pub(crate) struct Wide {
    /// It does not keep the copy in use, because a yes outlives its first agent.
    pub copy: Weak<PathBuf>,
    at_once: u32,
    same: Same,
}

#[derive(Clone, PartialEq, Eq)]
struct Same {
    program: String,
    /// With a mark in the place of the agent's own folder.
    arguments: Vec<String>,
    inside: PathBuf,
    pays: String,
}

impl Wide {
    /// Absent when it cannot be said exactly. Then only this one start is asked for.
    pub fn new(crew: &InCrew, program: &Program, command: &ExactCommand) -> Option<Self> {
        let folder = fs::canonicalize(&program.folder).ok()?;
        let inside = fs::canonicalize(&crew.inside).ok()?;
        if folder != *crew.copy.0 || folder == inside || !folder.starts_with(&inside) {
            return None;
        }
        // On a Mac `/var` is a link to `/private/var`, and the program is told both.
        let written = crew.inside.join(folder.strip_prefix(&inside).ok()?);
        let own = names(&[&folder, &program.folder, &written]);
        let marked = |argument: &String| {
            // No argument can hold this letter, so nothing else looks like the mark.
            let marks = own.iter().enumerate();
            marks.fold(argument.clone(), |text, (n, name)| {
                text.replace(name, &format!("\0{n}\0"))
            })
        };
        Some(Self {
            copy: Arc::downgrade(&crew.copy.0),
            at_once: crew.at_once,
            same: Same {
                program: command.program.clone(),
                arguments: command.arguments.iter().map(marked).collect(),
                inside,
                pays: crew.pays.clone(),
            },
        })
    }

    /// Whether this earlier yes is one for `wanted` too, whose folder is a copy of
    /// the same run.
    pub fn covers(&self, wanted: &Self, copies: &Copies) -> bool {
        self.same == wanted.same && copies.in_use() <= self.at_once as usize
    }

    pub fn action(&self) -> Option<Action> {
        let shown = |argument: &String| {
            let parts = argument.split('\0').enumerate();
            parts
                .map(|(n, part)| if n % 2 == 1 { OWN } else { part })
                .collect()
        };
        Some(Action::StartAgents {
            program: self.same.program.clone(),
            arguments: self.same.arguments.iter().map(shown).collect(),
            inside: text(&self.same.inside).ok()?,
            at_once: self.at_once,
            pays: self.same.pays.clone(),
        })
    }
}

/// Every way in which a program is told these folders, the longest first: as it is,
/// in the short form or the small letters of Windows, and inside a text in quotes.
fn names(folders: &[&Path]) -> Vec<String> {
    let mut all = vec![];
    for folder in folders {
        let Some(name) = folder.to_str() else {
            continue;
        };
        let short = name.strip_prefix(r"\\?\").unwrap_or(name);
        for name in [name, short] {
            all.extend([name.to_owned(), name.to_lowercase()]);
        }
    }
    let quoted = |name: &String| serde_json::Value::from(name.as_str()).to_string();
    let quoted: Vec<_> = all
        .iter()
        .map(|name| quoted(name).trim_matches('"').to_owned())
        .collect();
    all.extend(quoted);
    // By their length, so that no name is found inside a longer one.
    all.sort_by(|a, b| b.len().cmp(&a.len()).then_with(|| a.cmp(b)));
    all.dedup();
    all
}
