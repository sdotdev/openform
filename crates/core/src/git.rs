//! Adds a commit to the Git repository that a folder is in, or makes one for it.
//!
//! openform writes it itself, so the user need not have Git installed, and nothing in
//! the folder can start a program: no hook runs and no setting is followed. It takes
//! the same lock files as Git, so both can work on one repository.

mod index;
mod objects;
mod place;
#[cfg(test)]
#[allow(clippy::disallowed_methods)]
pub(crate) mod tests;

use std::collections::{BTreeMap, BTreeSet};
use std::fs::{self, File};
use std::io::{self, Read as _, Write as _};
use std::path::Path;
use std::time::UNIX_EPOCH;

use openform_contracts::command::ErrorCode;

use index::{Entries, Entry, FILE, INNER, KIND, ORDINARY};
use objects::{Objects, Pack};
use place::Place;

use crate::files::{self, fault};
use crate::folder::{PRIVATE, locate};
use crate::leave_out::{ALL, IgnoreFile, LOOK, MOST_RULES, can_be_used, shows_more};
use crate::owner::Owner;

type Id = [u8; 20];

/// Why nothing was added. The repository is as it was.
#[derive(Debug, thiserror::Error)]
pub enum GitError {
    #[error("Another program is working on this Git repository.")]
    Busy,
    #[error("Something is ready for the next commit already, and openform did not put it there.")]
    Staged,
    #[error("{0} has begun in this Git repository and is not finished.")]
    Unfinished(&'static str),
    #[error("openform cannot add to this Git repository, because {0}.")]
    NotThis(&'static str),
    #[error("{0} is a link, and openform does not follow links there.")]
    Link(String),
    #[error("{0} changed while it was added.")]
    Changed(String),
    #[error("The project changed while it was added.")]
    Moved,
    #[error("It took too long, so it was given up.")]
    Slow,
    #[error("{0} belongs to another account, so openform does not use the Git repository there.")]
    NotMine(String),
    #[error("openform did not make this Git repository, so it does not add to it by itself.")]
    Theirs,
    #[error(
        "This project's history was begun in another place, so openform does not add to it by itself here."
    )]
    Elsewhere,
    #[error("The branch is now \"{0}\", and not the one that you were shown.")]
    OtherBranch(String),
    #[error("This project is not kept in Git.")]
    None,
    #[error("The project's files could not be read: {0}")]
    List(String),
    #[error("{0} is damaged.")]
    Damaged(String),
    #[error("{file} could not be used: {why}")]
    Disk { file: String, why: io::Error },
}

impl GitError {
    fn damaged(path: &Path) -> Self {
        Self::Damaged(path.display().to_string())
    }

    pub fn code(&self) -> ErrorCode {
        match self {
            Self::Damaged(_) | Self::Link(_) => ErrorCode::Damaged,
            Self::None => ErrorCode::NotFound,
            Self::OtherBranch(_) => ErrorCode::Conflict,
            Self::NotMine(_) => ErrorCode::NotAllowed,
            Self::Disk { why, .. } => match why.kind() {
                io::ErrorKind::StorageFull | io::ErrorKind::QuotaExceeded => ErrorCode::DiskFull,
                io::ErrorKind::PermissionDenied | io::ErrorKind::ReadOnlyFilesystem => {
                    ErrorCode::NotAllowed
                }
                _ => ErrorCode::Internal,
            },
            Self::List(_) => ErrorCode::Internal,
            _ => ErrorCode::Invalid,
        }
    }

    pub fn next_step(&self) -> &'static str {
        match self {
            Self::Busy => "Wait until it is done, then try again.",
            Self::Staged => "Commit it with the program that you use for Git, then try again.",
            Self::Unfinished(_) => {
                "Finish it with the program that you use for Git, then try again."
            }
            Self::NotThis(_) => "Commit with the program that you use for Git.",
            Self::Link(_) => {
                "Put the file or folder itself there, or commit with the program that you use for Git."
            }
            Self::NotMine(_) => {
                "Move the project to a folder of your own, or ask that account's user about it."
            }
            Self::Changed(_) | Self::Moved | Self::Slow => "Try again.",
            Self::Theirs => "Save a state yourself whenever you want a commit.",
            Self::Elsewhere => {
                "To go on with it here, press \"Start again\" under the project's history in Settings."
            }
            Self::OtherBranch(_) => "Look which branch it is, then save the state again.",
            Self::None => "Press \"Keep the history in Git\" first.",
            Self::List(_) => "Check that you may read all of the project's folder, then try again.",
            Self::Damaged(_) => "Look at the repository with the program that you use for Git.",
            Self::Disk { .. } => {
                "Check that the disk is connected and has space, and that you may change this folder. Then try again."
            }
        }
    }
}

trait At<T> {
    fn at(self, path: &Path) -> Result<T, GitError>;
}

impl<T> At<T> for io::Result<T> {
    fn at(self, path: &Path) -> Result<T, GitError> {
        self.map_err(|why| GitError::Disk {
            file: path.display().to_string(),
            why,
        })
    }
}

#[derive(Debug, Clone, Copy, PartialEq)]
enum Kind {
    Commit,
    Tree,
    Blob,
    Tag,
}

impl Kind {
    const ALL: [Self; 4] = [Self::Commit, Self::Tree, Self::Blob, Self::Tag];

    fn name(self) -> &'static str {
        match self {
            Self::Commit => "commit",
            Self::Tree => "tree",
            Self::Blob => "blob",
            Self::Tag => "tag",
        }
    }

    fn number(self) -> u8 {
        self as u8 + 1
    }

    fn named(name: &str) -> Option<Self> {
        Self::ALL.into_iter().find(|k| k.name() == name)
    }

    fn numbered(number: u8) -> Option<Self> {
        Self::ALL.into_iter().find(|k| k.number() == number)
    }
}

fn hex(id: &Id) -> String {
    id.iter().map(|b| format!("{b:02x}")).collect()
}

fn unhex(text: &str) -> Option<Id> {
    let mut id = Id::default();
    if text.len() != 40 || !text.bytes().all(|b| b.is_ascii_hexdigit()) {
        return None;
    }
    for (n, byte) in id.iter_mut().enumerate() {
        *byte = u8::from_str_radix(&text[2 * n..2 * n + 2], 16).ok()?;
    }
    Some(id)
}

/// How a commit is made.
pub struct How<'a> {
    /// Who it says made it.
    pub name: &'a str,
    pub at: jiff::Timestamp,
    /// Finds the words for what is different.
    pub message: &'a dyn Fn(&Changes) -> String,
    /// The branch that the user was shown, when they were.
    pub branch: Option<&'a str>,
    /// Asked before the contents of a file go in for the first time. One that may not
    /// stays out, or as it was. It gets how the file starts, and exactly that goes in,
    /// and whether the last commit has a file of this name.
    pub may_go_in: &'a dyn Fn(&str, &[u8], bool) -> bool,
    /// Asked about a `.gitignore` that would let in what was ignored until now. With a no
    /// it stays as it was. Absent when nothing was ignored.
    pub shows_more: Option<&'a dyn Fn(&str) -> bool>,
    /// Whether the folder is still in the state that the commit is to hold.
    pub is_still: &'a dyn Fn() -> bool,
}

/// What a commit changes, by path from the folder that is committed.
pub struct Changes<'a> {
    pub is_first: bool,
    /// The names of the contents before and after.
    all: BTreeMap<String, (Option<Id>, Option<Id>)>,
    objects: &'a Objects<'a>,
    top: &'a Place,
    prefix: &'a str,
}

impl Changes<'_> {
    /// Each path, and whether it was there before and is there now.
    pub fn paths(&self) -> impl Iterator<Item = (&str, bool, bool)> {
        let all = self.all.iter();
        all.map(|(path, (old, new))| (path.as_str(), old.is_some(), new.is_some()))
    }

    /// What a file held before.
    pub fn before(&self, path: &str) -> Option<Vec<u8>> {
        let id = self.all.get(path)?.0?;
        self.objects.read(&id).ok().map(|(_, bytes)| bytes)
    }

    /// What a file of the project holds now.
    pub fn now(&self, path: &str) -> Option<Vec<u8>> {
        let path = format!("{}{path}", self.prefix);
        self.top.read(&path, MOST_LINES).ok().flatten()
    }
}

/// The commit that a branch is at.
pub struct Newest {
    pub id: String,
    pub subject: String,
    pub seconds: i64,
}

/// openform knows no address of the user, and Git wants one.
const NAME: &str = "openform";
const ADDRESS: &str = "openform@openform.invalid";
/// The rest of openform writes files as they are, so Git must not change them.
const CONFIG: &str = "[core]
\trepositoryformatversion = 0
\tbare = false
\tlogallrefupdates = true
\tautocrlf = false
";
/// openform's own private folder. It has a list like this too, which other programs
/// follow, but a project can be older than that.
const EXCLUDE: &str = "/.openform/\n";
const HEAD: &str = "HEAD";
const INDEX: &str = "index";
/// The next list, before the commit counts. See [`Repository::finish_last`].
const NEXT: &str = "openform-index";
const DRAFT: &str = "openform-draft";
/// Written under another lock than the rest.
const DRAFT_CONFIG: &str = "openform-config";

/// Far more than any list of files or of branches takes.
const MOST_READ: u64 = 128 << 20;
/// A text that is larger is kept as it is, whatever the ends of its lines.
const MOST_LINES: u64 = 8 << 20;

/// How much of a file is read before anything is decided about it: all that anybody
/// looks at, and one more, which says that it is longer.
const START: u64 = MOST_RULES + 1;
const _: () = assert!(START > LOOK);
/// Of what a commit says, for the screen.
const LONGEST_LINE: usize = 300;
const IGNORE: &str = ".gitignore";
/// All of them together, some ten thousand short ones.
const MOST_IGNORED: usize = 2 << 20;

pub struct Repository {
    /// The folder that the repository is about.
    top: Place,
    git: Place,
    /// The folder that is committed, with `/` at its end. Empty when it is the whole.
    prefix: String,
    settings: Settings,
}

struct Settings {
    is_ours: bool,
    is_on: bool,
    name: String,
    /// Whether the system says which files are programs.
    knows_programs: bool,
    /// What only the press on this computer can have written. See
    /// [`crate::registry::Registry::keep_in_git`].
    mark: Option<String>,
    /// What openform would do wrong in it.
    why_not: Option<&'static str>,
}

impl Repository {
    /// The repository that a folder is in, if there is one.
    pub fn find(folder: &Path) -> Result<Option<Self>, GitError> {
        for top in folder.ancestors() {
            let git = top.join(".git");
            match fs::symlink_metadata(&git) {
                Err(e) if e.kind() == io::ErrorKind::NotFound => continue,
                Err(e) => return Err(e).at(&git),
                Ok(found) if !found.is_dir() => {
                    return Err(GitError::NotThis(
                        "its history is kept in another folder, as in a second work folder or a submodule",
                    ));
                }
                Ok(_) => {}
            }
            let top = Place::new(top.to_owned())?;
            let git = top.inside(".git")?;
            // Without this Git does not take it for one either.
            if !git.has(HEAD)? {
                continue;
            }
            let Ok(inside) = folder.strip_prefix(top.folder()) else {
                continue;
            };
            let is_above = inside.components().next().is_some();
            for place in [&top, &git] {
                // Git does the same. Whoever left one above the project could read all
                // that is added to it.
                match place.owner()? {
                    Owner::User => {}
                    Owner::Unknown if !is_above => {}
                    _ => return Err(GitError::NotMine(place.folder().display().to_string())),
                }
            }
            let mut prefix = String::new();
            for part in inside {
                let part = part.to_str().ok_or(GitError::NotThis(
                    "a folder above the project has a name that openform cannot write",
                ))?;
                prefix.push_str(part);
                prefix.push('/');
            }
            let settings = Settings::read(&git)?;
            return Ok(Some(Self {
                top,
                git,
                prefix,
                settings,
            }));
        }
        Ok(None)
    }

    /// Makes one in a folder that is in none.
    pub fn make(folder: &Path) -> Result<Self, GitError> {
        let top = Place::new(folder.to_owned())?;
        top.make_folder(".git")?;
        let git = top.inside(".git")?;
        // Without `HEAD` it is no repository, but it can have been one. And with it, Git
        // would run any hook that waits there. So only what openform puts there counts as
        // nothing.
        let is_as = |name: &str, begins: &str| -> Result<bool, GitError> {
            let text = git.read(name, MOST_LINES)?;
            Ok(text.is_none_or(|text| text.starts_with(begins.as_bytes())))
        };
        let mut holds = !is_as("config", CONFIG)? || !is_as("info/exclude", EXCLUDE)?;
        let of_ours = ["config", "info", "objects", "refs", DRAFT, DRAFT_CONFIG];
        holds |= git.names(".")?.iter().any(|n| !of_ours.contains(&&**n));
        holds |= git.names("info")?.iter().any(|n| n != "exclude");
        for name in ["objects/pack", "objects/info", "refs/heads", "refs/tags"] {
            holds |= !git.names(name)?.is_empty();
        }
        let folders = ["pack", "info", "heads", "tags"];
        for name in ["objects", "refs"] {
            holds |= git.names(name)?.iter().any(|n| !folders.contains(&&**n));
        }
        if holds {
            return Err(GitError::NotThis(
                "its .git folder is not whole, and something is still in it",
            ));
        }
        for name in ["objects/pack", "objects/info", "refs/heads", "refs/tags"] {
            git.make_folder(name)?;
        }
        let programs = format!("[core]\n\tfilemode = {}\n", cfg!(unix));
        let ours = Settings::ours(true, NAME, "");
        let config = format!("{CONFIG}{programs}{ours}");
        git.write("config", DRAFT_CONFIG, config.as_bytes())?;
        git.make_folder("info")?;
        git.write("info/exclude", DRAFT, EXCLUDE.as_bytes())?;
        // It is a repository from the moment that this one is there.
        git.write(HEAD, DRAFT, b"ref: refs/heads/main\n")?;
        git.flush_folder("")?;
        Ok(Self {
            top,
            settings: Settings::read(&git)?,
            git,
            prefix: String::new(),
        })
    }

    /// Whether openform made it for this folder. To any other it adds nothing without
    /// being asked.
    pub fn is_ours(&self) -> bool {
        self.settings.is_ours && self.prefix.is_empty()
    }

    /// Whether openform adds commits by itself.
    pub fn is_on(&self) -> bool {
        self.is_ours() && self.settings.is_on
    }

    /// Where it is, when that is above the folder that is committed.
    pub fn above(&self) -> Option<&Path> {
        (!self.prefix.is_empty()).then(|| self.top.folder())
    }

    pub fn mark(&self) -> Option<&str> {
        self.settings.mark.as_deref()
    }

    /// Who the commits say made them.
    pub fn name(&self) -> &str {
        &self.settings.name
    }

    /// Changes what openform has written of itself, and nothing else in that file.
    pub fn set(&mut self, is_on: bool, name: &str, mark: &str) -> Result<(), GitError> {
        let lock = Lock::take(&self.git, "config")?;
        let text = self.git.read("config", MOST_LINES)?.unwrap_or_default();
        let text = String::from_utf8(text).map_err(|_| GitError::Damaged(".git/config".into()))?;
        let mut out = String::new();
        let mut is_ours = false;
        for line in text.lines() {
            if line.trim_start().starts_with('[') {
                is_ours = line.trim().eq_ignore_ascii_case("[openform]");
            }
            if !is_ours {
                out.push_str(line);
                out.push('\n');
            }
        }
        out.push_str(&Settings::ours(is_on, name, mark));
        self.git.write("config", DRAFT_CONFIG, out.as_bytes())?;
        drop(lock);
        self.settings = Settings::read(&self.git)?;
        Ok(())
    }

    /// The commit that the chosen branch is at.
    pub fn newest(&self) -> Result<Option<Newest>, GitError> {
        self.is_known()?;
        let Some(id) = self.resolve(&self.branch()?)? else {
            return Ok(None);
        };
        let said = Objects::new(&self.git).commit(&id)?;
        Ok(Some(Newest {
            id: hex(&id),
            subject: said.subject.chars().take(LONGEST_LINE).collect(),
            seconds: said.seconds,
        }))
    }

    /// Adds one commit with these files as they are now, on the branch that is chosen. A
    /// file that the repository has already goes in too, and one that is gone leaves it.
    /// Gives nothing when nothing is different. The paths are from the folder that was
    /// given to [`Self::find`], with `/` between the parts.
    pub fn commit(&self, paths: &[String], how: &How) -> Result<Option<String>, GitError> {
        self.is_known()?;
        let _lock = Lock::take(&self.git, INDEX)?;
        self.is_at_rest()?;
        self.changes_nothing(paths)?;
        let branch = self.branch()?;
        let short = short(&branch);
        if how.branch.is_some_and(|shown| shown != short) {
            return Err(GitError::OtherBranch(short.into()));
        }
        let last = self.resolve(&branch)?;
        let objects = Objects::new(&self.git);
        let said = last.map(|id| objects.commit(&id)).transpose()?;
        self.finish_last(&objects, said.as_ref())?;

        let (old, looked) = self.list()?;
        let is_committed = match &said {
            Some(said) => tree_of(&old)? == said.tree,
            None => old.is_empty(),
        };
        if !is_committed {
            return Err(GitError::Staged);
        }
        let mut pack = Pack::new(&objects, how.is_still);
        let entries = self.entries(&old, looked, paths, how, &objects, &mut pack)?;
        let tree = index::trees(&entries, &mut |kind, bytes| pack.add(kind, bytes))?;
        if said.is_some_and(|said| said.tree == tree) {
            return Ok(None);
        }
        let name = plain(how.name);
        let name = if name.is_empty() { NAME } else { &name };
        let who = format!("{name} <{ADDRESS}> {} +0000", how.at.as_second());
        let parent = last.map_or(String::new(), |id| format!("parent {}\n", hex(&id)));
        let changes = Changes {
            is_first: last.is_none(),
            all: self.between(&old, &entries),
            objects: &objects,
            top: &self.top,
            prefix: &self.prefix,
        };
        let message = (how.message)(&changes).replace('\0', "");
        let message = message.trim();
        let text = format!(
            "tree {}\n{parent}author {who}\ncommitter {who}\n\n{message}\n",
            hex(&tree)
        );
        let id = pack.add(Kind::Commit, text.as_bytes())?;
        pack.finish()?;

        self.git.write_draft(NEXT, &index::write(&entries))?;
        if !(how.is_still)() {
            return Err(GitError::Moved);
        }
        self.move_branch(&branch, last, &id)?;
        // The commit counts from here on. What is left is done by the next one as well.
        let subject = message.lines().next().unwrap_or_default();
        self.note(&branch, last, &id, &format!("{who}\tcommit: {subject}\n"));
        if self.git.put(NEXT, INDEX).is_ok() {
            let _ = self.git.flush_folder("");
        }
        Ok(Some(hex(&id)))
    }

    fn between(&self, old: &Entries, new: &Entries) -> BTreeMap<String, (Option<Id>, Option<Id>)> {
        let mut all = BTreeMap::new();
        for path in old.keys().chain(new.keys()) {
            let [before, after] = [old, new].map(|list| list.get(path));
            let same = |a: &Entry, b: &Entry| (a.id, a.mode) == (b.id, b.mode);
            if before.zip(after).is_some_and(|(a, b)| same(a, b)) {
                continue;
            }
            let path = path.strip_prefix(self.prefix.as_bytes()).unwrap_or(path);
            let path = String::from_utf8_lossy(path).into_owned();
            all.insert(path, (before.map(|e| e.id), after.map(|e| e.id)));
        }
        all
    }

    fn is_known(&self) -> Result<(), GitError> {
        self.settings
            .why_not
            .map_or(Ok(()), |why| Err(GitError::NotThis(why)))
    }

    /// Git has begun something that a commit in between would spoil.
    fn is_at_rest(&self) -> Result<(), GitError> {
        for (name, what) in [
            ("MERGE_HEAD", "A merge"),
            ("CHERRY_PICK_HEAD", "A cherry-pick"),
            ("REVERT_HEAD", "A revert"),
            ("rebase-merge", "A rebase"),
            ("rebase-apply", "A rebase"),
            ("BISECT_LOG", "A bisect"),
        ] {
            if self.git.has(name)? {
                return Err(GitError::Unfinished(what));
            }
        }
        for (name, why) in [
            ("commondir", "its history is kept in another folder"),
            (
                "objects/info/alternates",
                "a part of its history is kept in another folder",
            ),
        ] {
            if self.git.has(name)? {
                return Err(GitError::NotThis(why));
            }
        }
        Ok(())
    }

    /// Git LFS and the like keep something else than the file. openform would put the
    /// file itself in, for all who use the repository.
    fn changes_nothing(&self, paths: &[String]) -> Result<(), GitError> {
        const NAME: &str = ".gitattributes";
        let above = self
            .prefix
            .match_indices('/')
            .map(|(n, _)| &self.prefix[..=n]);
        let above = std::iter::once("").chain(above);
        let mut all: Vec<String> = above.map(|folder| format!("{folder}{NAME}")).collect();
        let inside = paths.iter().filter(|p| p.rsplit('/').next() == Some(NAME));
        all.extend(inside.map(|p| format!("{}{p}", self.prefix)));
        let mut texts = vec![self.git.read("info/attributes", MOST_LINES)?];
        for path in &all {
            texts.push(self.top.read(path, MOST_LINES)?);
        }
        for text in texts.into_iter().flatten() {
            let text = String::from_utf8_lossy(&text);
            let mut words = text
                .lines()
                .filter(|line| !line.trim_start().starts_with('#'))
                .flat_map(str::split_whitespace);
            if words.any(|w| {
                w == "ident" || w.starts_with("filter=") || w.starts_with("working-tree-encoding=")
            }) {
                return Err(GitError::NotThis(
                    "it keeps some files in another form, as Git LFS does",
                ));
            }
        }
        Ok(())
    }

    /// As the user knows it, such as "main".
    pub fn short_branch(&self) -> Result<String, GitError> {
        self.branch().map(|branch| short(&branch).into())
    }

    /// Each `.gitignore` of the project as the last commit has it. When they are too many,
    /// one that names everything.
    pub fn ignored(&self) -> Result<Vec<IgnoreFile>, GitError> {
        let objects = Objects::new(&self.git);
        let mut all = Vec::new();
        let mut left = MOST_IGNORED;
        for (path, entry) in self.list()?.0 {
            let Ok(path) = String::from_utf8(path) else {
                continue;
            };
            let Some(path) = path.strip_prefix(&self.prefix) else {
                continue;
            };
            let (folder, name) = path.rsplit_once('/').unwrap_or(("", path));
            if name == IGNORE && entry.mode & KIND == ORDINARY {
                let text = objects.read(&entry.id)?.1;
                // A list can name the same one again and again, and what is made of each
                // takes far more than its text.
                let Some(rest) = left.checked_sub(text.len().min(MOST_RULES as usize) + 100) else {
                    return Ok(vec![IgnoreFile {
                        folder: String::new(),
                        text: ALL.into(),
                    }]);
                };
                left = rest;
                let text = match text.len() as u64 > MOST_RULES {
                    true => ALL.into(),
                    false => String::from_utf8_lossy(&text).into_owned(),
                };
                let folder = folder.into();
                all.push(IgnoreFile { folder, text });
            }
        }
        Ok(all)
    }

    fn branch(&self) -> Result<String, GitError> {
        let bad = || GitError::Damaged(".git/HEAD".into());
        let text = self.git.read(HEAD, 4096)?.ok_or_else(bad)?;
        let text = String::from_utf8(text).map_err(|_| bad())?;
        let text = text.trim_end();
        if unhex(text).is_some() {
            return Err(GitError::NotThis("no branch is chosen in it"));
        }
        let name = text.strip_prefix("ref:").map(str::trim);
        name.filter(|name| is_branch(name))
            .map(str::to_owned)
            .ok_or_else(bad)
    }

    fn resolve(&self, branch: &str) -> Result<Option<Id>, GitError> {
        if let Some(text) = self.git.read(branch, 4096)? {
            let id = unhex(String::from_utf8_lossy(&text).trim_end());
            let bad = || GitError::Damaged(format!(".git/{branch}"));
            return id.map(Some).ok_or_else(bad);
        }
        // Where Git puts them when it tidies up.
        let text = self.git.read("packed-refs", MOST_READ)?.unwrap_or_default();
        let text = String::from_utf8_lossy(&text);
        let mut lines = text.lines().filter_map(|line| line.split_once(' '));
        Ok(lines.find_map(|(id, name)| unhex(id).filter(|_| name == branch)))
    }

    /// The list of files, and when it was written.
    fn list(&self) -> Result<(Entries, u64), GitError> {
        let Some((_, found)) = self.git.open(INDEX)? else {
            return Ok(Default::default());
        };
        let bytes = self.git.read(INDEX, MOST_READ)?.unwrap_or_default();
        Ok((index::read(&bytes)?, date(&found).0.into()))
    }

    /// After a crash the commit can be there and the list still be the old one. Git
    /// would show all of it as undone.
    fn finish_last(&self, objects: &Objects, said: Option<&objects::Said>) -> Result<(), GitError> {
        let Some(bytes) = self.git.read(NEXT, MOST_READ)? else {
            return Ok(());
        };
        if let (Some(said), Ok(entries)) = (said, index::read(&bytes)) {
            let before = match &said.parent {
                Some(id) => Some(objects.commit(id)?.tree),
                None => None,
            };
            let (old, _) = self.list()?;
            let was_before = match before {
                Some(tree) => tree_of(&old)? == tree,
                None => old.is_empty(),
            };
            if was_before && tree_of(&entries)? == said.tree {
                return self.git.put(NEXT, INDEX);
            }
        }
        self.git.remove(NEXT)
    }

    fn entries(
        &self,
        old: &Entries,
        looked: u64,
        paths: &[String],
        how: &How,
        objects: &Objects,
        pack: &mut Pack,
    ) -> Result<Entries, GitError> {
        let mut entries = Entries::new();
        let mut inner = Vec::new();
        let mut held = BTreeSet::new();
        for (path, entry) in old {
            let stays = match path.strip_prefix(self.prefix.as_bytes()) {
                None => true,
                Some(_) if entry.mode == INNER || entry.leave => true,
                Some(_) if is_there(self.top.folder(), path) => true,
                Some(name) => {
                    let is_held = self.is_held(name, Some(entry), None, how, objects)?;
                    if is_held {
                        held.insert(path);
                    }
                    is_held
                }
            };
            if stays {
                entries.insert(path.clone(), entry.clone());
            }
            if entry.mode == INNER {
                inner.push([path, &b"/"[..]].concat());
            }
        }
        // Whether each was asked for, or is only in the repository.
        let mut all: BTreeMap<String, bool> = BTreeMap::new();
        // On Windows and macOS one file can answer to two names. The new one counts.
        let mut folded: BTreeMap<String, Vec<u8>> = BTreeMap::new();
        for path in entries.keys() {
            let text = String::from_utf8_lossy(path).to_lowercase();
            folded.insert(text, path.clone());
        }
        for path in paths {
            if path.split('/').any(is_git) {
                return Err(GitError::NotThis(
                    "a file has a name that belongs to Git itself",
                ));
            }
            let name = format!("{}{path}", self.prefix);
            let place = locate(self.top.folder(), &name);
            if let Some(other) = folded.get(&name.to_lowercase())
                && *other != name.as_bytes()
                && std::str::from_utf8(other).is_ok_and(|other| {
                    let other = locate(self.top.folder(), other);
                    fs::symlink_metadata(&other).is_ok_and(|found| found.is_file())
                        && same_file::is_same_file(other, &place).unwrap_or(false)
                })
            {
                entries.remove(other);
            }
            all.insert(name, true);
        }
        let private = format!("{}{PRIVATE}/", self.prefix);
        for (path, entry) in &entries {
            if entry.mode & KIND == ORDINARY
                && let Ok(path) = std::str::from_utf8(path)
                && path.starts_with(&self.prefix)
                && !path.starts_with(&private)
            {
                all.entry(path.to_owned()).or_insert(false);
            }
        }
        for (name, is_given) in all {
            let path = name.clone().into_bytes();
            let before = old.get(&path).filter(|e| e.mode & KIND == ORDINARY);
            if held.contains(&path)
                || inner.iter().any(|inner| path.starts_with(inner))
                || before.is_some_and(|b| b.leave)
            {
                continue;
            }
            let (mut file, found) = match self.top.open(&name) {
                Ok(Some(open)) => open,
                // It went just now, so the commit is made without it.
                Ok(None) => {
                    entries.remove(&path);
                    continue;
                }
                // Something else is in its place, which nobody asked for.
                Err(GitError::Link(_) | GitError::Damaged(_)) if !is_given => continue,
                Err(why) => return Err(why),
            };
            let place = locate(self.top.folder(), &name);
            let entry = Entry {
                mode: self.mode(&found, before),
                size: found.len() as u32,
                changed: date(&found),
                touched: touched(&found),
                ..before.cloned().unwrap_or(Entry {
                    mode: FILE,
                    id: Id::default(),
                    size: 0,
                    changed: (0, 0),
                    touched: (0, 0),
                    leave: false,
                })
            };
            // As Git does it. A file that changed right before the list was written can
            // have changed again within the same tick of the clock.
            let is_known = before.is_some_and(|b| {
                (b.size, b.changed, b.touched) == (entry.size, entry.changed, entry.touched)
                    && u64::from(entry.changed.0) + 3 < looked
            });
            let id = if let Some(before) = before.filter(|_| is_known) {
                before.id
            } else {
                // Read once. Another program can write in the file at any moment, so what
                // is looked at and what goes in have to be the same bytes.
                let mut start = Vec::new();
                let mut most = (&mut file).take(START);
                most.read_to_end(&mut start).at(&place)?;
                let inside = &name[self.prefix.len()..];
                if !(how.may_go_in)(inside, &start, before.is_some())
                    || self.is_held(inside.as_bytes(), before, Some(&start), how, objects)?
                {
                    continue;
                }
                fault::before("looked at", &place);
                let lines = match before {
                    Some(before) => {
                        self.as_before(&mut file, &start, &place, found.len(), before, objects)?
                    }
                    None => None,
                };
                let id = match lines {
                    Some(bytes) => pack.add(Kind::Blob, &bytes)?,
                    None => pack.add_file(&mut file, &start, found.len(), &place)?,
                };
                // Or a long one could begin as it was and end as it is.
                let now = file.metadata().at(&place)?;
                if (now.len(), date(&now)) != (found.len(), date(&found)) {
                    return Err(GitError::Changed(place.display().to_string()));
                }
                id
            };
            entries.insert(path, Entry { id, ..entry });
        }
        Ok(entries)
    }

    /// Whether this is a `.gitignore` that lets in what was ignored until now, and the
    /// user has not agreed to that. `now` is absent when it is gone.
    fn is_held(
        &self,
        name: &[u8],
        before: Option<&Entry>,
        now: Option<&[u8]>,
        how: &How,
        objects: &Objects,
    ) -> Result<bool, GitError> {
        let Some(may) = how.shows_more else {
            return Ok(false);
        };
        let Some(name) = std::str::from_utf8(name)
            .ok()
            .filter(|name| name.rsplit('/').next() == Some(IGNORE))
        else {
            return Ok(false);
        };
        let old = match before {
            Some(before) => objects.read(&before.id)?.1,
            None => vec![],
        };
        let new = now.unwrap_or_default();
        let [old, new] = [&old, new].map(|text| String::from_utf8_lossy(text).into_owned());
        let is_more = !can_be_used(&new) || shows_more(&old, &new);
        Ok(is_more && !may(name))
    }

    /// Git for Windows gives lines another end in the folder than in the repository. A
    /// text that has none of them there gets none from openform either, or each line of
    /// it would count as changed.
    fn as_before(
        &self,
        file: &mut File,
        start: &[u8],
        place: &Path,
        size: u64,
        before: &Entry,
        objects: &Objects,
    ) -> Result<Option<Vec<u8>>, GitError> {
        if self.is_ours() || size > MOST_LINES {
            return Ok(None);
        }
        let mut bytes = start.to_vec();
        file.take((MOST_LINES + 1).saturating_sub(start.len() as u64))
            .read_to_end(&mut bytes)
            .at(place)?;
        if bytes.len() as u64 != size {
            return Err(GitError::Changed(place.display().to_string()));
        }
        let has_ends = bytes.windows(2).any(|two| two == b"\r\n");
        if !has_ends || bytes.contains(&0) || objects.read(&before.id)?.1.contains(&b'\r') {
            return Ok(None);
        }
        let mut out = Vec::with_capacity(bytes.len());
        for (n, byte) in bytes.iter().enumerate() {
            if *byte != b'\r' || bytes.get(n + 1) != Some(&b'\n') {
                out.push(*byte);
            }
        }
        Ok(Some(out))
    }

    fn mode(&self, found: &fs::Metadata, before: Option<&Entry>) -> u32 {
        #[cfg(unix)]
        if self.settings.knows_programs {
            use std::os::unix::fs::PermissionsExt as _;
            let is_program = found.permissions().mode() & 0o100 != 0;
            return if is_program { index::PROGRAM } else { FILE };
        }
        let _ = found;
        before.map_or(FILE, |b| b.mode)
    }

    fn move_branch(&self, branch: &str, last: Option<Id>, id: &Id) -> Result<(), GitError> {
        let folder = branch.rsplit_once('/').map_or("refs", |(folder, _)| folder);
        self.git.make_folder(folder)?;
        let _lock = Lock::take(&self.git, branch)?;
        if self.resolve(branch)? != last {
            return Err(GitError::Busy);
        }
        let text = format!("{}\n", hex(id));
        self.git.write(branch, DRAFT, text.as_bytes())?;
        // It counts already, so a failure here must not say that it does not.
        let _ = self.git.flush_folder(folder);
        Ok(())
    }

    /// Git's own record of where a branch was, from which it can be brought back. The
    /// commit does not depend on it.
    fn note(&self, branch: &str, last: Option<Id>, id: &Id, what: &str) {
        let line = format!("{} {} {what}", hex(&last.unwrap_or_default()), hex(id));
        for name in [HEAD, branch] {
            let add = || -> Result<(), GitError> {
                let name = format!("logs/{name}");
                let folder = name.rsplit_once('/').map_or("logs", |(folder, _)| folder);
                self.git.make_folder(folder)?;
                self.git.append(&name, line.as_bytes())
            };
            let _ = add();
        }
    }
}

impl Settings {
    fn ours(is_on: bool, name: &str, mark: &str) -> String {
        let name = plain(name).replace('\\', "\\\\").replace('"', "\\\"");
        format!(
            "[openform]\n\tmade = true\n\tcommits = {is_on}\n\tname = \"{name}\"\n\tmark = \"{mark}\"\n"
        )
    }

    /// Finds what openform would do wrong. All else is Git's own affair.
    fn read(git: &Place) -> Result<Self, GitError> {
        let text = git.read("config", MOST_LINES)?.unwrap_or_default();
        let text = String::from_utf8_lossy(&text);
        let mut settings = Self {
            knows_programs: true,
            why_not: None,
            mark: None,
            is_ours: false,
            is_on: false,
            name: NAME.into(),
        };
        let mut section = String::new();
        // Git passes over the mark that some editors begin a text with.
        for line in text.trim_start_matches('\u{feff}').lines() {
            let mut line = line.trim();
            if let Some(rest) = line.strip_prefix('[')
                && let Some((name, rest)) = rest.split_once(']')
            {
                section = name.trim().to_lowercase();
                line = rest.trim();
                if section
                    .split(|c: char| !c.is_alphanumeric())
                    .next()
                    .is_some_and(|first| matches!(first, "include" | "includeif"))
                {
                    let why = "it takes some of its settings from another file";
                    settings.why_not.get_or_insert(why);
                }
            }
            if section == "openform"
                && let Some(("name", name)) = line.split_once('=').map(|(k, v)| (k.trim(), v))
            {
                let name = name.trim().trim_matches('"');
                let name = plain(&name.replace("\\\"", "\"").replace("\\\\", "\\"));
                if !name.is_empty() {
                    settings.name = name;
                }
                continue;
            }
            let line = line.split(['#', ';']).next().unwrap_or_default();
            let (key, value) = line.split_once('=').unwrap_or((line, "true"));
            let (key, value) = (key.trim().to_lowercase(), value.replace('"', ""));
            let value = value.trim().to_lowercase();
            let is_on = matches!(&*value, "true" | "yes" | "on" | "1");
            let why = match (&*section, &*key) {
                (_, "") => continue,
                ("extensions", _) => "it uses a newer way to keep its history",
                ("core", "bare") if is_on => "it has no files of its own",
                ("core", "worktree") => "its files are in another folder",
                ("core", "sparsecheckout") if is_on => "it holds only some of its files here",
                // Such a path can lead to anywhere, and to another computer.
                ("core", "excludesfile") => {
                    "it has a list of files to ignore that openform does not read"
                }
                ("core", "attributesfile") => {
                    "it has rules for files in a place where openform does not look"
                }
                ("core", "filemode") => {
                    settings.knows_programs = is_on;
                    continue;
                }
                ("openform", "made") => {
                    settings.is_ours = is_on;
                    continue;
                }
                ("openform", "mark") => {
                    settings.mark = Some(value).filter(|mark| !mark.is_empty());
                    continue;
                }
                ("openform", "commits") => {
                    settings.is_on = is_on;
                    continue;
                }
                _ => continue,
            };
            settings.why_not.get_or_insert(why);
        }
        Ok(settings)
    }
}

/// Holds what Git holds while it changes a file: one beside it that ends in `.lock`.
struct Lock<'a> {
    git: &'a Place,
    name: String,
    /// Held as long as openform runs, so that one of openform's that was left behind
    /// by a crash can be told from one that is used.
    file: Option<File>,
}

const OURS: &[u8] = b"openform\n";

impl<'a> Lock<'a> {
    fn take(git: &'a Place, name: &str) -> Result<Self, GitError> {
        let name = format!("{name}.lock");
        let path = git.at(&name)?;
        match Self::make(git, &name, &path) {
            Err(e) if e.kind() == io::ErrorKind::AlreadyExists => {}
            made => return made.at(&path),
        }
        if !Self::remove_left_behind(git, &name, &path)? {
            return Err(GitError::Busy);
        }
        match Self::make(git, &name, &path) {
            Err(e) if e.kind() == io::ErrorKind::AlreadyExists => Err(GitError::Busy),
            made => made.at(&path),
        }
    }

    fn make(git: &'a Place, name: &str, path: &Path) -> io::Result<Self> {
        files::fault::step("lock", path)?;
        let mut file = git.make(name)?;
        let lock = |file: &mut File| {
            file.write_all(OURS)?;
            file.try_lock().map_err(io::Error::from)
        };
        let locked = lock(&mut file);
        let made = Self {
            git,
            name: name.to_owned(),
            file: Some(file),
        };
        locked.map(|()| made)
    }

    fn remove_left_behind(git: &Place, name: &str, path: &Path) -> Result<bool, GitError> {
        let mut file = match git.open(name) {
            // It is gone by now.
            Ok(None) => return Ok(true),
            Ok(Some((file, _))) => file,
            Err(GitError::Damaged(_)) => return Ok(false),
            Err(why) => return Err(why),
        };
        // Held until it is removed, so that no other openform removes a newer one.
        if file.try_lock().is_err() {
            return Ok(false);
        }
        let mut bytes = Vec::new();
        io::Read::by_ref(&mut file)
            .take(100)
            .read_to_end(&mut bytes)
            .at(path)?;
        if bytes != OURS {
            return Ok(false);
        }
        git.remove(name).map(|()| true)
    }
}

impl Drop for Lock<'_> {
    fn drop(&mut self) {
        // Windows does not remove a file that is open.
        drop(self.file.take());
        let _ = self.git.remove(&self.name);
    }
}

fn tree_of(entries: &Entries) -> Result<Id, GitError> {
    index::trees(entries, &mut |kind, bytes| Ok(objects::id_of(kind, bytes)))
}

/// Whether a file or a link is still there. A folder in its place is not it.
fn is_there(top: &Path, path: &[u8]) -> bool {
    #[cfg(unix)]
    let path = {
        use std::os::unix::ffi::OsStrExt as _;
        top.join(std::ffi::OsStr::from_bytes(path))
    };
    #[cfg(not(unix))]
    let path = locate(top, &String::from_utf8_lossy(path));
    fs::symlink_metadata(path).is_ok_and(|found| !found.is_dir())
}

fn date(found: &fs::Metadata) -> (u32, u32) {
    let since = found.modified().ok();
    let since = since.and_then(|at| at.duration_since(UNIX_EPOCH).ok());
    since.map_or((0, 0), |s| (s.as_secs() as u32, s.subsec_nanos()))
}

/// When a file was last written to or given another date, which nobody can choose.
/// Windows does not say.
fn touched(found: &fs::Metadata) -> (u32, u32) {
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt as _;
        (found.ctime() as u32, found.ctime_nsec() as u32)
    }
    #[cfg(not(unix))]
    {
        let _ = found;
        (0, 0)
    }
}

/// Whether Git, or a system that forgets capitals, takes this name for `.git`.
fn is_git(part: &str) -> bool {
    let is_backwards = part.contains('\\');
    is_backwards || is_of_git(part)
}

/// Whether a name in a list of files leads out of the folder, or into `.git`.
fn is_foul(path: &[u8]) -> bool {
    let path = String::from_utf8_lossy(path);
    path.split('/').any(|part| {
        matches!(part, "" | "." | "..")
            || (cfg!(windows) && (part.contains([':', '\\']) || is_of_git(part)))
            || (part.chars().any(|c| !matches!(c, '.' | ' ')) && is_of_git(part))
    })
}

fn is_of_git(part: &str) -> bool {
    let is_seen = |c: &char| !matches!(c, '\u{200c}'..='\u{200f}' | '\u{202a}'..='\u{202e}' | '\u{206a}'..='\u{206f}' | '\u{feff}');
    let part: String = part.to_lowercase().chars().filter(is_seen).collect();
    // Windows ends a name at a colon.
    let part = part.split(':').next().unwrap_or_default();
    let part = part.trim_end_matches(['.', ' ']);
    part.is_empty() || part == ".git" || part == "git~1"
}

/// Whether a name can be a branch, and a file below `refs/heads`.
fn is_branch(name: &str) -> bool {
    let is_part = |part: &str| {
        !part.is_empty()
            && !part.starts_with('.')
            && !part.ends_with('.')
            && !part.ends_with(".lock")
    };
    name.strip_prefix("refs/heads/")
        .is_some_and(|rest| rest.split('/').all(is_part))
        && !name.contains(['\\', ':', '?', '*', '[', '~', '^', ' ', '"', '<', '>', '|'])
        && !name.contains("..")
        && !name.chars().any(char::is_control)
}

fn short(branch: &str) -> &str {
    branch.strip_prefix("refs/heads/").unwrap_or(branch)
}

/// Whether a letter changes how others are shown: the direction of writing, or what a
/// terminal does.
pub fn is_unseen(c: char) -> bool {
    c.is_control()
        || matches!(c, '\u{061c}' | '\u{200b}'..='\u{200f}' | '\u{2028}'..='\u{202e}' | '\u{2060}'..='\u{206f}' | '\u{feff}')
}

/// A name as a commit can hold it.
fn plain(name: &str) -> String {
    let name: String = name
        .chars()
        .filter(|&c| !is_unseen(c) && !matches!(c, '<' | '>'))
        .collect();
    name.trim().chars().take(200).collect()
}
