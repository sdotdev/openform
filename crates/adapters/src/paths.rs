//! Names of files as agents give them, and what is behind them.

use std::fs::{self, File};
use std::io::Read;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

/// What a file holds at this moment.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Now {
    Missing,
    Text(String),
    /// It is there, and is not a text, or too long to show.
    Other,
}

/// How an adapter sees files, to tell the user what a change replaces. An adapter
/// itself holds none, and never opens one to change it.
pub trait Files: Send + Sync {
    /// The path is a whole one.
    fn now(&self, path: &str) -> Now;
    /// Where it leads when every link in it is followed. The last parts of it need
    /// not be there.
    fn real(&self, path: &str) -> String;
    /// The time, in thousandths of a second since 1970.
    fn clock(&self) -> u64 {
        let since = SystemTime::now().duration_since(UNIX_EPOCH);
        since.map_or(0, |since| {
            u64::try_from(since.as_millis()).unwrap_or(u64::MAX)
        })
    }
}

/// For a recording, which has no files.
pub struct NoFiles;

impl Files for NoFiles {
    fn now(&self, _: &str) -> Now {
        Now::Missing
    }

    fn real(&self, path: &str) -> String {
        path.into()
    }
}

/// The files of this computer.
pub struct Disk;

/// More than this could not be shown in a question.
const LONGEST: u64 = 256 * 1024;
/// Links that lead to links. More than this go round in a circle.
const LINKS: usize = 40;

/// Windows writes a resolved path as `\\?\C:\`. Without the start it is the same
/// place, and what the user knows.
pub fn known(path: &Path) -> String {
    let name = path.display().to_string();
    let short = name
        .strip_prefix(r"\\?\")
        .filter(|n| n.get(1..2) == Some(":"));
    short.unwrap_or(&name).to_owned()
}

impl Files for Disk {
    fn now(&self, path: &str) -> Now {
        match fs::metadata(path) {
            Err(why) if why.kind() == std::io::ErrorKind::NotFound => return Now::Missing,
            // Reading from a pipe or a device could wait for ever.
            Ok(about) if about.is_file() && about.len() <= LONGEST => {}
            _ => return Now::Other,
        }
        let mut text = String::new();
        let read = File::open(path).and_then(|file| file.take(LONGEST).read_to_string(&mut text));
        read.map_or(Now::Other, |_| Now::Text(text))
    }

    fn real(&self, path: &str) -> String {
        known(&follow(Path::new(path), LINKS))
    }
}

fn follow(path: &Path, links: usize) -> PathBuf {
    if let Ok(real) = fs::canonicalize(path) {
        return real;
    }
    let (Some(above), Some(name)) = (path.parent(), path.file_name()) else {
        return path.into();
    };
    // A link to what is not there yet. Writing to it would make that.
    if links > 0
        && let Ok(to) = fs::read_link(path)
    {
        return follow(&above.join(to), links - 1);
    }
    follow(above, links).join(name)
}

/// The path as a whole one.
pub fn whole(path: &str, folder: &str) -> String {
    if is_whole(path) {
        return path.into();
    }
    let between = if folder.contains('\\') { '\\' } else { '/' };
    format!("{folder}{between}{path}")
}

/// Tells of each file that is really another one, because its name is a link or goes
/// through one. The session's own folder may be behind a link.
pub fn links<'a>(
    files: &dyn Files,
    folder: &str,
    paths: impl Iterator<Item = &'a str>,
) -> Vec<String> {
    let base = place(folder, "");
    let told = |path: &str| {
        let real = files.real(&whole(path, folder));
        let within = place(path, folder)
            .zip(base.clone())
            .and_then(|(path, base)| {
                let rest = path.strip_prefix(&*base)?.join("/");
                Some(rest)
            });
        let expected = match within {
            Some(rest) => format!("{}/{rest}", files.real(folder)),
            None => whole(path, folder),
        };
        (!same_path(&real, &expected, folder))
            .then(|| format!("Change {real}, which is where {path} leads"))
    };
    let mut all: Vec<_> = paths.filter_map(told).collect();
    all.dedup();
    all
}

/// Whether a path does not depend on the folder it is seen from.
pub fn is_whole(path: &str) -> bool {
    path.starts_with(['/', '\\']) || path.get(1..2) == Some(":")
}

/// The parts of a path, from the top. Agents give one and the same file with the
/// session's folder and without. Nothing when there is no path.
fn place(path: &str, folder: &str) -> Option<Vec<String>> {
    if path.is_empty() {
        return None;
    }
    let from = if is_whole(path) { "" } else { folder };
    let mut parts: Vec<String> = vec![];
    let whole = format!("{from}/{path}").replace('\\', "/");
    // Windows can put this in front of any path.
    let whole = whole.trim_start_matches('/');
    for part in whole.strip_prefix("?/").unwrap_or(whole).split('/') {
        match part {
            "." | "" => {}
            ".." => {
                parts.pop();
            }
            part => parts.push(part.into()),
        }
    }
    // Windows does not tell small letters from capitals. macOS keeps these three
    // elsewhere, and agents name them both ways.
    if parts.first().is_some_and(|p| p.ends_with(':')) {
        parts.iter_mut().for_each(|p| *p = p.to_lowercase());
    }
    if let [first, second, ..] = &*parts
        && first == "private"
        && ["var", "tmp", "etc"].contains(&&**second)
    {
        parts.remove(0);
    }
    Some(parts)
}

pub fn same_path(one: &str, other: &str, folder: &str) -> bool {
    place(one, folder) == place(other, folder)
}

/// What changes from one text to the other, with three lines around it. Agents send
/// the whole file, and no file of some size could be shown otherwise. Nothing when
/// they are the same: an empty new file, or an agent that says nothing of what it
/// changes. Then the screen must not show a change that looks harmless.
pub fn diff(old: &str, new: &str) -> Option<String> {
    const AROUND: usize = 3;
    if old == new {
        return None;
    }
    // A line can differ in nothing but its end.
    let end = |text: &str| text.is_empty() || text.ends_with('\n');
    let ends_differ = end(old) != end(new);
    let old: Vec<_> = old.split_inclusive('\n').collect();
    let new: Vec<_> = new.split_inclusive('\n').collect();
    let same =
        |pairs: &mut dyn Iterator<Item = (&&str, &&str)>| pairs.take_while(|(a, b)| a == b).count();
    let before = same(&mut old.iter().zip(&new));
    let after = same(&mut old[before..].iter().rev().zip(new[before..].iter().rev()));
    let from = before.saturating_sub(AROUND);
    let until = |lines: &[&str]| (lines.len() - after + AROUND).min(lines.len());
    let mut diff = String::new();
    if from > 0 || after > AROUND {
        let place = |lines: &[&str]| format!("{},{}", from + 1, until(lines) - from);
        diff = format!("@@ -{} +{} @@\n", place(&old), place(&new));
    }
    for (sign, lines) in [
        (' ', &old[from..before]),
        ('-', &old[before..old.len() - after]),
        ('+', &new[before..new.len() - after]),
        (' ', &old[old.len() - after..until(&old)]),
    ] {
        for line in lines {
            diff.push(sign);
            diff.push_str(line.strip_suffix('\n').unwrap_or(line));
            diff.push('\n');
            if ends_differ && !line.ends_with('\n') {
                diff.push_str("\\ No newline at end of file\n");
            }
        }
    }
    Some(diff)
}

/// What to say of a file whose old text cannot be shown.
pub fn cannot_show(path: &str) -> String {
    format!("Replace {path}, which openform cannot show, because it is not a text or too long")
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod tests {
    use super::*;

    #[test]
    fn a_file_is_told_as_it_is_now() {
        let dir = tempfile::tempdir().unwrap();
        let at = |name: &str| dir.path().join(name).to_str().unwrap().to_owned();
        assert_eq!(Disk.now(&at("none")), Now::Missing);
        assert_eq!(Disk.now(&at("")), Now::Other, "a folder");
        fs::write(at("text"), "mine\r\n").unwrap();
        assert_eq!(Disk.now(&at("text")), Now::Text("mine\r\n".into()));
        fs::write(at("picture"), [0xff, 0xd8, 0xff]).unwrap();
        assert_eq!(Disk.now(&at("picture")), Now::Other);
        let most = usize::try_from(LONGEST).unwrap();
        fs::write(at("long"), "x".repeat(most)).unwrap();
        assert_eq!(Disk.now(&at("long")), Now::Text("x".repeat(most)));
        fs::write(at("long"), "x".repeat(most + 1)).unwrap();
        assert_eq!(Disk.now(&at("long")), Now::Other);
    }

    #[test]
    fn a_place_goes_by_more_than_one_name_but_not_by_any() {
        for (one, other) in [
            ("a", "/w/a"),
            ("/w/./b/../a", "/w/a"),
            (r"C:\W\a", "c:/w/A"),
            (r"\\?\C:\w\a", r"C:\w\a"),
            ("/private/tmp/a", "/tmp/a"),
        ] {
            assert!(same_path(one, other, "/w"), "{one} {other}");
        }
        for (one, other) in [
            ("/w/?/a", "/w/a"),
            ("/w/A", "/w/a"),
            ("/private/w/a", "/w/a"),
            ("", "/w"),
        ] {
            assert!(!same_path(one, other, "/w"), "{one} {other}");
        }
    }

    #[cfg(unix)]
    #[test]
    fn links_are_followed_also_to_what_is_not_there() {
        use std::os::unix::fs::symlink;
        let dir = tempfile::tempdir().unwrap();
        let root = fs::canonicalize(dir.path()).unwrap();
        let (work, out) = (root.join("work"), root.join("out"));
        fs::create_dir(&work).unwrap();
        fs::create_dir(&out).unwrap();
        fs::write(out.join("mine"), "").unwrap();
        symlink(out.join("mine"), work.join("file")).unwrap();
        symlink(&out, work.join("folder")).unwrap();
        // Writing to it would make the file outside.
        symlink("../out/new", work.join("dangling")).unwrap();
        symlink("round", work.join("round")).unwrap();
        symlink(&work, root.join("link")).unwrap();
        fs::write(work.join("plain"), "").unwrap();
        let folder = root.join("link").to_str().unwrap().to_owned();
        for (path, real) in [
            ("file", Some("mine")),
            ("folder/new", Some("new")),
            ("folder/deep/new", Some("deep/new")),
            ("dangling", Some("new")),
            ("plain", None),
            ("not/there", None),
        ] {
            for path in [path.to_owned(), format!("{folder}/{path}")] {
                let told = links(&Disk, &folder, [&*path].into_iter());
                let real = real.map(|name| {
                    let real = out.join(name);
                    format!("Change {}, which is where {path} leads", real.display())
                });
                assert_eq!(told, real.into_iter().collect::<Vec<_>>());
            }
        }
        // It ends, whatever it gives.
        Disk.real(work.join("round").to_str().unwrap());
    }
}
