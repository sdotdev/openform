//! Lists and reads the files of a project's folder, for the user to look at.
//!
//! Nothing here writes, and nothing a file says is followed. Each step is taken from
//! the project's folder, which is held open, so a link cannot lead out of it. What
//! was opened is then asked where it really is, so a link or another spelling cannot
//! reach git's folder or openform's either.

use std::fs::File;
use std::io::{self, Read as _};
use std::path::{Path, PathBuf};

use cap_std::ambient_authority;
use cap_std::fs::{Dir, OpenOptions};
use openform_contracts::browse::{EntryKind, FileEntry, FolderList, ProjectFile, Withheld};
use openform_contracts::path::{ProjectPath, is_private};

use crate::error::{At, ProjectError};

/// The most of a file that is read for the screen.
const CAP: u32 = 1024 * 1024;
/// The most entries of one folder that are listed.
const MOST: usize = 2000;
/// Git looks this far for a zero byte to call a file binary.
const LOOK: usize = 8000;

pub fn list(root: &Path, folder: Option<&ProjectPath>) -> Result<FolderList, ProjectError> {
    let top = Top::open(root)?;
    let at = folder.map_or("", ProjectPath::as_str);
    let dir = if at.is_empty() {
        top.dir.try_clone().at(".")?
    } else {
        let dir = top.dir.open_dir(at).map_err(|e| top.not_opened(at, e))?;
        let open = dir.try_clone().at(at)?.into_std_file();
        if top.why_not(&open).at(at)?.is_some() {
            return Err(ProjectError::Invalid(format!(
                "openform does not open {at}"
            )));
        }
        dir
    };

    let mut found = Vec::new();
    for entry in dir.entries().at(at)? {
        let entry = entry.at(at)?;
        let name = entry.file_name();
        let kind = entry.file_type().at(at)?;
        let kind = if kind.is_dir() {
            EntryKind::Folder
        } else if kind.is_file() {
            EntryKind::File
        } else if kind.is_symlink() {
            EntryKind::Link
        } else {
            EntryKind::Other
        };
        // A name that is not text can be shown, but not asked for again.
        let (name, is_text) = match name.into_string() {
            Ok(name) => (name, true),
            Err(name) => (name.to_string_lossy().into_owned(), false),
        };
        let mut entry = FileEntry {
            name,
            path: None,
            kind,
            size: None,
            withheld: None,
        };
        let path = if at.is_empty() {
            entry.name.clone()
        } else {
            format!("{at}/{}", entry.name)
        };
        if let Some(why) = private(&entry.name) {
            entry.withheld = Some(why);
        } else if let Some(path) = is_text.then(|| path.parse::<ProjectPath>().ok()).flatten() {
            entry.path = Some(path);
            if kind == EntryKind::Other {
                entry.path = None;
                entry.withheld = Some(Withheld::Other);
            }
        } else {
            entry.withheld = Some(Withheld::Name);
        }
        found.push(entry);
    }

    sort(&mut found);
    let left_out = found.len().saturating_sub(MOST);
    found.truncate(MOST);
    // Only for those that are listed, as each one asks the disk. A link is cut as a
    // file, and then takes its place among the folders if it leads to one.
    for entry in &mut found {
        if entry.kind == EntryKind::Link {
            top.follow(entry);
        }
        if entry.kind == EntryKind::File
            && let Some(path) = &entry.path
        {
            entry.size = top.dir.metadata(path.as_str()).ok().map(|m| m.len());
        }
    }
    sort(&mut found);
    Ok(FolderList {
        entries: found,
        left_out: u32::try_from(left_out).unwrap_or(u32::MAX),
    })
}

/// Folders first, then by name.
fn sort(entries: &mut [FileEntry]) {
    entries.sort_by_cached_key(|entry| {
        let after = entry.kind != EntryKind::Folder;
        (after, entry.name.to_lowercase(), entry.name.clone())
    });
}

pub fn read(root: &Path, path: &ProjectPath) -> Result<ProjectFile, ProjectError> {
    let top = Top::open(root)?;
    let at = path.as_str();
    let mut answer = ProjectFile {
        path: path.clone(),
        size: 0,
        text: None,
        binary: false,
        cut: false,
        cap: CAP,
        withheld: None,
    };
    // Asked before it is opened, because Windows only says "access denied" about a
    // folder in the place of a file.
    let found = match top.dir.metadata(at) {
        Ok(found) => found,
        Err(e) if e.kind() == io::ErrorKind::PermissionDenied => {
            answer.withheld = Some(top.refused(at));
            return Ok(answer);
        }
        Err(e) => return Err(top.not_opened(at, e)),
    };
    if !found.is_file() {
        answer.withheld = Some(Withheld::Other);
        return Ok(answer);
    }
    let file = match top.open_file(at) {
        Ok(file) => file,
        Err(e) if e.kind() == io::ErrorKind::PermissionDenied => {
            answer.withheld = Some(top.refused(at));
            return Ok(answer);
        }
        Err(e) => return Err(top.not_opened(at, e)),
    };
    // And again, as it may be another one by now.
    let found = file.metadata().at(at)?;
    answer.withheld = if found.is_file() {
        top.why_not(&file).at(at)?
    } else {
        Some(Withheld::Other)
    };
    if answer.withheld.is_some() {
        return Ok(answer);
    }
    let mut bytes = Vec::new();
    file.take(u64::from(CAP) + 1)
        .read_to_end(&mut bytes)
        .at(at)?;
    answer.cut = bytes.len() > CAP as usize;
    bytes.truncate(CAP as usize);
    // It may have grown since it was looked at.
    answer.size = found.len().max(bytes.len() as u64);
    answer.text = text(bytes, answer.cut);
    answer.binary = answer.text.is_none();
    Ok(answer)
}

/// The bytes as text, unless they are not. A cut can fall inside a letter.
fn text(mut bytes: Vec<u8>, cut: bool) -> Option<String> {
    if bytes.iter().take(LOOK).any(|b| *b == 0) {
        return None;
    }
    if cut
        && let Err(e) = std::str::from_utf8(&bytes)
        && e.error_len().is_none()
    {
        bytes.truncate(e.valid_up_to());
    }
    String::from_utf8(bytes).ok()
}

/// Whether a name is that of git's folder or openform's.
fn private(name: &str) -> Option<Withheld> {
    is_private(name).then_some(Withheld::Private)
}

/// The project's folder, held open.
struct Top {
    root: PathBuf,
    dir: Dir,
    /// Where it really is.
    real: PathBuf,
}

impl Top {
    fn open(root: &Path) -> Result<Self, ProjectError> {
        let shown = || root.display().to_string();
        let dir = Dir::open_ambient_dir(root, ambient_authority()).at(shown())?;
        let open = dir.try_clone().at(shown())?.into_std_file();
        let real = openform_gate::place(&open).at(shown())?;
        Ok(Self {
            root: root.into(),
            dir,
            real,
        })
    }

    /// Opens a file to read it. What is there can be swapped at any moment, so it is
    /// looked at again once it is open.
    fn open_file(&self, path: &str) -> io::Result<File> {
        let mut options = OpenOptions::new();
        options.read(true);
        // Opening a named pipe would wait for ever.
        #[cfg(unix)]
        cap_std::fs::OpenOptionsExt::custom_flags(
            &mut options,
            rustix::fs::OFlags::NONBLOCK.bits().cast_signed(),
        );
        Ok(self.dir.open_with(path, &options)?.into_std())
    }

    /// Why what was opened may not be shown, by where it really is.
    fn why_not(&self, open: &File) -> io::Result<Option<Withheld>> {
        let place = openform_gate::place(open)?;
        let Ok(inside) = place.strip_prefix(&self.real) else {
            return Ok(Some(Withheld::Outside));
        };
        let mut parts = Vec::new();
        for part in inside {
            let Some(part) = part.to_str() else {
                return Ok(Some(Withheld::Name));
            };
            if let Some(why) = private(part) {
                return Ok(Some(why));
            }
            parts.push(part);
        }
        let usable = parts.is_empty() || parts.join("/").parse::<ProjectPath>().is_ok();
        Ok((!usable).then_some(Withheld::Name))
    }

    /// Why the system would not open a path: a link that leads out, or something else.
    fn refused(&self, path: &str) -> Withheld {
        match crate::folder::no_link(&self.root, path) {
            Err(ProjectError::Link(_)) => Withheld::Outside,
            _ => Withheld::Other,
        }
    }

    fn not_opened(&self, path: &str, why: io::Error) -> ProjectError {
        match why.kind() {
            io::ErrorKind::NotFound | io::ErrorKind::NotADirectory => {
                ProjectError::Missing(format!("There is nothing at {path}"))
            }
            _ => ProjectError::Disk {
                file: path.into(),
                why,
            },
        }
    }

    /// Fills in what a link leads to, or why it is not followed.
    fn follow(&self, entry: &mut FileEntry) {
        let Some(path) = entry.path.take() else {
            return;
        };
        let at = path.as_str();
        let opened = self.dir.metadata(at).and_then(|found| {
            let (kind, open) = if found.is_dir() {
                (EntryKind::Folder, self.dir.open_dir(at)?.into_std_file())
            } else if found.is_file() {
                let file = self.open_file(at)?;
                if !file.metadata()?.is_file() {
                    return Err(io::ErrorKind::Unsupported.into());
                }
                (EntryKind::File, file)
            } else {
                return Err(io::ErrorKind::Unsupported.into());
            };
            Ok((kind, self.why_not(&open)?))
        });
        match opened {
            Ok((kind, None)) => {
                entry.kind = kind;
                entry.path = Some(path);
            }
            Ok((_, why)) => entry.withheld = why,
            Err(e) if e.kind() == io::ErrorKind::PermissionDenied => {
                entry.withheld = Some(self.refused(at));
            }
            // It leads nowhere, or to a pipe.
            Err(_) => entry.withheld = Some(Withheld::Other),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    fn path(text: &str) -> ProjectPath {
        text.parse().unwrap()
    }

    fn entry<'a>(list: &'a FolderList, name: &str) -> &'a FileEntry {
        list.entries.iter().find(|e| e.name == name).unwrap()
    }

    #[test]
    fn a_folder_is_listed_with_folders_first_and_its_files_are_read() {
        let folder = tempfile::tempdir().unwrap();
        let root = folder.path();
        fs::create_dir(root.join("src")).unwrap();
        fs::create_dir(root.join(".git")).unwrap();
        fs::write(root.join("A.ino"), "void setup() {}\n").unwrap();
        fs::write(root.join("src/main.c"), "int x;\n").unwrap();
        fs::write(root.join(".git/config"), "secret").unwrap();

        let top = list(root, None).unwrap();
        let names: Vec<_> = top.entries.iter().map(|e| e.name.as_str()).collect();
        assert_eq!(names, [".git", "src", "A.ino"]);
        let git = entry(&top, ".git");
        assert_eq!((&git.path, git.withheld), (&None, Some(Withheld::Private)));
        assert_eq!(entry(&top, "A.ino").size, Some(16));

        let inner = list(root, Some(&path("src"))).unwrap();
        assert_eq!(entry(&inner, "main.c").path, Some(path("src/main.c")));
        let file = read(root, &path("src/main.c")).unwrap();
        assert_eq!(file.text.as_deref(), Some("int x;\n"));
        assert!(!file.binary && !file.cut);

        assert!(matches!(
            read(root, &path("gone.txt")),
            Err(ProjectError::Missing(_))
        ));
        assert_eq!(
            read(root, &path("src")).unwrap().withheld,
            Some(Withheld::Other)
        );
    }

    #[test]
    fn a_binary_file_has_no_text_and_a_long_one_is_cut_between_letters() {
        let folder = tempfile::tempdir().unwrap();
        let root = folder.path();
        fs::write(root.join("part.stl"), [b's', 0, 1]).unwrap();
        fs::write(root.join("latin.txt"), [b'a', 0xe9]).unwrap();
        // The two bytes of "é" are on both sides of the cap.
        let mut long = vec![b'a'; CAP as usize - 1];
        long.extend_from_slice("é and more".as_bytes());
        fs::write(root.join("long.txt"), &long).unwrap();

        for name in ["part.stl", "latin.txt"] {
            let file = read(root, &path(name)).unwrap();
            assert!(file.binary && file.text.is_none(), "{name}");
        }
        let file = read(root, &path("long.txt")).unwrap();
        assert!(file.cut && !file.binary);
        assert_eq!(file.text.unwrap().len(), CAP as usize - 1);
        assert_eq!(file.size, long.len() as u64);
    }

    #[test]
    fn a_folder_with_very_many_files_says_how_many_it_left_out() {
        let folder = tempfile::tempdir().unwrap();
        for n in 0..MOST + 3 {
            fs::write(folder.path().join(format!("{n}.txt")), "").unwrap();
        }
        let top = list(folder.path(), None).unwrap();
        assert_eq!((top.entries.len(), top.left_out), (MOST, 3));
    }

    #[cfg(unix)]
    #[test]
    fn a_link_leads_neither_out_of_the_project_nor_into_a_private_folder() {
        use std::os::unix::fs::symlink;
        let outside = tempfile::tempdir().unwrap();
        fs::write(outside.path().join("key"), "secret").unwrap();
        let folder = tempfile::tempdir().unwrap();
        let root = folder.path();
        fs::create_dir(root.join(".git")).unwrap();
        fs::write(root.join(".git/config"), "secret").unwrap();
        fs::create_dir(root.join("src")).unwrap();
        fs::write(root.join("src/a"), "a").unwrap();
        symlink(outside.path(), root.join("out")).unwrap();
        symlink(outside.path().join("key"), root.join("key")).unwrap();
        symlink("../key", root.join("src/up")).unwrap();
        symlink(".git", root.join("g")).unwrap();
        symlink(".git/config", root.join("config")).unwrap();
        symlink("src", root.join("also")).unwrap();
        symlink("nowhere", root.join("broken")).unwrap();

        let top = list(root, None).unwrap();
        for (name, why) in [
            ("out", Withheld::Outside),
            ("key", Withheld::Outside),
            ("g", Withheld::Private),
            ("config", Withheld::Private),
            ("broken", Withheld::Other),
        ] {
            let found = entry(&top, name);
            assert_eq!((&found.path, found.withheld), (&None, Some(why)), "{name}");
        }
        assert_eq!(entry(&top, "also").kind, EntryKind::Folder);
        assert_eq!(
            read(root, &path("also/a")).unwrap().text.as_deref(),
            Some("a")
        );

        // Also when the path is asked for without having been listed.
        for name in ["key", "out/key", "config", "g/config"] {
            let file = read(root, &path(name)).unwrap();
            assert!(file.text.is_none() && file.withheld.is_some(), "{name}");
        }
        for name in ["out", "g"] {
            assert!(list(root, Some(&path(name))).is_err(), "{name}");
        }
        // A link that leads out through the folder above it, one level down.
        let inner = list(root, Some(&path("src"))).unwrap();
        assert_eq!(entry(&inner, "up").withheld, Some(Withheld::Outside));
    }

    #[cfg(unix)]
    #[test]
    fn a_link_past_the_cut_is_not_followed() {
        let folder = tempfile::tempdir().unwrap();
        let root = folder.path();
        fs::create_dir(root.join("sub")).unwrap();
        for n in 0..MOST - 1 {
            fs::write(root.join(format!("{n}.txt")), "").unwrap();
        }
        // Were it followed first, it would be listed among the folders.
        std::os::unix::fs::symlink("sub", root.join("zz")).unwrap();
        let top = list(root, None).unwrap();
        assert!(top.entries.iter().all(|e| e.name != "zz"));
        assert_eq!((top.entries.len(), top.left_out), (MOST, 1));
    }

    #[cfg(unix)]
    #[test]
    fn a_pipe_is_not_waited_for() {
        let folder = tempfile::tempdir().unwrap();
        let pipe = folder.path().join("pipe");
        rustix::fs::mknodat(
            rustix::fs::CWD,
            &pipe,
            rustix::fs::FileType::Fifo,
            rustix::fs::Mode::RUSR,
            0,
        )
        .unwrap();
        let top = list(folder.path(), None).unwrap();
        assert_eq!(entry(&top, "pipe").withheld, Some(Withheld::Other));
        let file = read(folder.path(), &path("pipe")).unwrap();
        assert_eq!(file.withheld, Some(Withheld::Other));
    }
}
