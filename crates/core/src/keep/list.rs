//! Which files of a project go into its Git repository.

use std::fs::{self, File};
use std::path::Path;

use ignore::gitignore::Gitignore;
use openform_contracts::path::ProjectPath;

use crate::error::{At as _, ProjectError};
use crate::folder::{PRIVATE, is_ours, locate};
use crate::leave_out::{IgnoreFile, LeftOut, Rules, Why, holds_secret};

/// Every file that may go in, and what may not. Whether one looks like a secret is
/// asked later, and only of those that changed.
///
/// `before` are the rules of the last commit. What they ignored stays out as well, or an
/// agent could change a `.gitignore` and let in what the user keeps to themselves.
pub fn list(
    root: &Path,
    before: Option<&[IgnoreFile]>,
) -> Result<(Vec<String>, Vec<LeftOut>), ProjectError> {
    let mut walk = Walk {
        root,
        rules: Rules::since(root, before.unwrap_or_default()),
        has_before: before.is_some(),
        inner: vec![],
        files: vec![],
        left_out: vec![],
    };
    walk.folder("")?;
    walk.left_out.sort_by(|a, b| a.path.cmp(&b.path));
    Ok((walk.files, walk.left_out))
}

/// openform's own records hold none, and a commit without one would be no project.
pub fn is_secret(path: &str, file: &mut File) -> bool {
    // One that cannot be read is not said to be harmless.
    !is_ours(path) && holds_secret(path, file).unwrap_or(true)
}

/// No system lets folders go much deeper, and each level takes some of the stack.
const DEEPEST: usize = 200;

struct Walk<'a> {
    root: &'a Path,
    rules: Rules,
    has_before: bool,
    /// The rules of the folders on the way, the outermost first.
    inner: Vec<Gitignore>,
    files: Vec<String>,
    left_out: Vec<LeftOut>,
}

impl Walk<'_> {
    fn folder(&mut self, path: &str) -> Result<(), ProjectError> {
        let here = match path {
            "" => self.root.to_owned(),
            _ => locate(self.root, path),
        };
        let rules = Rules::inside(self.root, path);
        let has_rules = rules.is_some();
        self.inner.extend(rules);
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
                self.one(path, kind)?;
            }
        }
        if has_rules {
            self.inner.pop();
        }
        Ok(())
    }

    fn one(&mut self, path: String, kind: fs::FileType) -> Result<(), ProjectError> {
        let is_folder = kind.is_dir();
        let why = if self.rules.ignores(self.root, &self.inner, &path, is_folder) {
            Why::Ignored
        } else if self.has_before && self.rules.ignored_before(&path, is_folder) {
            Why::IgnoredUntilNow
        } else if kind.is_symlink() {
            Why::Link
        } else if path.parse::<ProjectPath>().is_err() || path.split('/').count() > DEEPEST {
            Why::BadName
        } else if is_folder {
            if fs::symlink_metadata(locate(self.root, &path).join(".git")).is_err() {
                return self.folder(&path);
            }
            Why::OwnHistory
        } else if kind.is_file() {
            self.files.push(path);
            return Ok(());
        } else {
            Why::NotAFile
        };
        let path = if is_folder { path + "/" } else { path };
        self.left_out.push(LeftOut { path, why });
        Ok(())
    }
}
