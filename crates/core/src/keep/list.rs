//! Which files of a project go into its Git repository.

use std::fs;
use std::path::Path;

use ignore::gitignore::Gitignore;
use openform_contracts::path::ProjectPath;

use crate::error::{At as _, ProjectError};
use crate::folder::{PRIVATE, is_ours, locate};
use crate::leave_out::{IgnoreFile, LeftOut, Rules, Step, Why, holds_secret};

/// Every file that may go in, and what may not. Whether one looks like a secret is
/// asked later, and only of those that changed.
///
/// `before` are the rules of the last commit. What they ignored stays out as well, or an
/// agent could change a `.gitignore` and let in what the user keeps to themselves. Only
/// what is in `agreed` does not.
pub fn list<'a>(
    root: &'a Path,
    before: Option<&[IgnoreFile]>,
    agreed: &'a [LeftOut],
) -> Result<List<'a>, ProjectError> {
    let mut walk = Walk {
        by: By {
            root,
            rules: Rules::since(root, before.unwrap_or_default()),
            has_before: before.is_some(),
            agreed,
        },
        inner: vec![],
        next: vec![Step::Into(String::new())],
        files: vec![],
        left_out: vec![],
    };
    while let Some(step) = walk.next.pop() {
        match step {
            Step::Into(path) => walk.folder(&path)?,
            Step::Out => drop(walk.inner.pop()),
        }
    }
    Ok(List {
        files: walk.files,
        left_out: walk.left_out,
        rules: walk.by,
    })
}

pub struct List<'a> {
    pub files: Vec<String>,
    pub left_out: Vec<LeftOut>,
    pub rules: By<'a>,
}

/// In order, and each once. A file and openform's own copy of it are one to the user.
pub fn tidy(mut left_out: Vec<LeftOut>) -> Vec<LeftOut> {
    left_out.sort_by(|a, b| a.path.cmp(&b.path));
    left_out.dedup_by(|a, b| a.path == b.path);
    left_out
}

/// What says whether something may go in.
pub struct By<'a> {
    root: &'a Path,
    rules: Rules,
    has_before: bool,
    agreed: &'a [LeftOut],
}

impl By<'_> {
    /// `inner` are the rules of the folders on the way, the outermost first.
    fn ignores(&self, inner: &[Gitignore], path: &str, is_folder: bool) -> Option<Why> {
        if self.rules.ignores(self.root, inner, path, is_folder) {
            Some(Why::Ignored)
        } else if self.has_before
            && self.rules.ignored_before(path, is_folder)
            && !self.is_agreed(path)
        {
            Some(Why::IgnoredUntilNow)
        } else {
            None
        }
    }

    /// A folder stands for all that is in it.
    fn is_agreed(&self, path: &str) -> bool {
        let agreed = self.agreed.iter();
        let mut agreed = agreed.filter(|one| one.why == Why::IgnoredUntilNow);
        agreed.any(|one| match one.path.strip_suffix('/') {
            Some(folder) => {
                let rest = path.strip_prefix(folder);
                rest.is_some_and(|rest| rest.is_empty() || rest.starts_with('/'))
            }
            None => one.path == path,
        })
    }

    /// Why a file may not go in under this name, whether it is there or not.
    pub fn why_not(&self, path: &str, start: &[u8]) -> Option<Why> {
        let mut inner = vec![];
        for (end, _) in path.match_indices('/') {
            let above = path[..end].rsplit_once('/').map_or("", |(above, _)| above);
            inner.extend(Rules::inside(self.root, above));
            if let Some(why) = self.ignores(&inner, &path[..end], true) {
                return Some(why);
            }
        }
        let above = path.rsplit_once('/').map_or("", |(above, _)| above);
        inner.extend(Rules::inside(self.root, above));
        let why = self.ignores(&inner, path, false);
        why.or_else(|| holds_secret(path, start).then_some(Why::LooksSecret))
    }
}

/// openform's own records hold none, and a commit without one would be no project.
pub fn is_secret(path: &str, start: &[u8]) -> bool {
    !is_ours(path) && holds_secret(path, start)
}

/// No system lets folders go much deeper, and Git writes one after another for each.
const DEEPEST: usize = 200;

struct Walk<'a> {
    by: By<'a>,
    /// The rules of the folders on the way, the outermost first.
    inner: Vec<Gitignore>,
    next: Vec<Step>,
    files: Vec<String>,
    left_out: Vec<LeftOut>,
}

impl Walk<'_> {
    fn folder(&mut self, path: &str) -> Result<(), ProjectError> {
        let here = match path {
            "" => self.by.root.to_owned(),
            _ => locate(self.by.root, path),
        };
        if let Some(rules) = Rules::inside(self.by.root, path) {
            self.inner.push(rules);
            self.next.push(Step::Out);
        }
        for entry in fs::read_dir(&here).at(&here)? {
            let entry = entry.at(&here)?;
            let name = entry.file_name();
            let name = name.to_string_lossy();
            let is_hidden = |other: &str| name.eq_ignore_ascii_case(other);
            if is_hidden(".git") || (path.is_empty() && is_hidden(PRIVATE)) {
                continue;
            }
            let path = match path {
                "" => name.into_owned(),
                _ => format!("{path}/{name}"),
            };
            // What went away since then is not there.
            if let Ok(kind) = entry.file_type() {
                self.one(path, kind);
            }
        }
        Ok(())
    }

    fn one(&mut self, path: String, kind: fs::FileType) {
        let is_folder = kind.is_dir();
        let why = if let Some(why) = self.by.ignores(&self.inner, &path, is_folder) {
            why
        } else if kind.is_symlink() {
            Why::Link
        } else if path.parse::<ProjectPath>().is_err() || path.split('/').count() > DEEPEST {
            Why::BadName
        } else if is_folder {
            if fs::symlink_metadata(locate(self.by.root, &path).join(".git")).is_err() {
                self.next.push(Step::Into(path));
                return;
            }
            Why::OwnHistory
        } else if kind.is_file() {
            self.files.push(path);
            return;
        } else {
            Why::NotAFile
        };
        let path = if is_folder { path + "/" } else { path };
        self.left_out.push(LeftOut { path, why });
    }
}
