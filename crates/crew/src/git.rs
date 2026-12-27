//! A git repository of its own for each copy, so that an agent that uses git has
//! one, and it is not the user's.
//!
//! It is written directly, because the user need not have git installed. It holds
//! one commit, the project as the attempt began. It knows no other repository, so
//! there is nothing to push to and no history of the user's in it. openform never
//! reads it again: work is judged by the files alone.

use std::collections::BTreeMap;
use std::io::Write as _;
use std::path::Path;

use flate2::Compression;
use flate2::write::ZlibEncoder;
use sha1::{Digest, Sha1};

use crate::disk;
use crate::error::{At as _, CrewError};
use crate::tree::{Store, Tree};

/// Larger files are not put in the commit, because each copy would then hold them
/// twice. Git is told to pass over them.
const MOST_IN_ONE: u64 = 8 << 20;
/// And all of them together, because they are in memory for a moment.
const MOST_IN_ALL: u64 = 64 << 20;

type Id = [u8; 20];

/// The settings hold for this copy, and win over the user's own. No name, no
/// password helper and no hook of the user's reaches it.
const CONFIG: &str = "[core]
\trepositoryformatversion = 0
\tbare = false
\tlogallrefupdates = true
\tautocrlf = false
\tsafecrlf = false
\tfsmonitor = false
\thooksPath = .git/hooks
[user]
\tname = openform agent
\temail = agent@openform.invalid
\tuseConfigOnly = true
[commit]
\tgpgSign = false
[tag]
\tgpgSign = false
[credential]
\thelper =
[push]
\tdefault = nothing
[gc]
\tauto = 0
[maintenance]
\tauto = false
";

/// Puts a repository in a folder that already holds the files of `tree`.
pub fn make(folder: &Path, tree: &Tree, store: &Store, seconds: i64) -> Result<(), CrewError> {
    let git = folder.join(".git");
    for name in [
        "objects/pack",
        "objects/info",
        "refs/heads",
        "refs/tags",
        "hooks",
        "info",
    ] {
        let at = disk::locate(&git, name);
        disk::make_folder(&at).at(&at)?;
    }
    let mut pack = Pack::default();
    let mut files: BTreeMap<&str, (Id, bool, u32)> = BTreeMap::new();
    let mut passed_over = String::from(".openform/\n");
    let mut total = 0;
    for (path, entry) in tree {
        if entry.bytes > MOST_IN_ONE || total + entry.bytes > MOST_IN_ALL {
            passed_over.push_str(&format!("/{}\n", escape(path.as_str())));
            continue;
        }
        total += entry.bytes;
        let id = pack.add(3, "blob", &store.read(entry)?)?;
        files.insert(path.as_str(), (id, entry.program, entry.bytes as u32));
    }
    let root = tree_of(&files, &mut pack)?;
    let who = format!("openform agent <agent@openform.invalid> {seconds} +0000");
    let commit = format!(
        "tree {}\nauthor {who}\ncommitter {who}\n\nThe project as this attempt began\n",
        disk::hex(&root)
    );
    let commit = disk::hex(&pack.add(1, "commit", commit.as_bytes())?);

    let put = |name: &str, contents: &[u8]| {
        let at = disk::locate(&git, name);
        disk::write(&at, contents).at(&at)
    };
    let (bytes, index, id) = pack.finish();
    put(&format!("objects/pack/pack-{id}.pack"), &bytes)?;
    put(&format!("objects/pack/pack-{id}.idx"), &index)?;
    put("index", &index_of(&files))?;
    put("info/exclude", passed_over.as_bytes())?;
    let filemode = format!("[core]\n\tfilemode = {}\n", cfg!(unix));
    put("config", format!("{CONFIG}{filemode}").as_bytes())?;
    put("refs/heads/work", format!("{commit}\n").as_bytes())?;
    put("HEAD", b"ref: refs/heads/work\n")
}

fn escape(path: &str) -> String {
    let mut out = String::new();
    for c in path.chars() {
        if matches!(c, '[' | ']' | '!' | '#' | ' ') {
            out.push('\\');
        }
        out.push(c);
    }
    out
}

/// Adds the folders to the pack, the innermost first, and gives the id of the
/// whole.
fn tree_of(files: &BTreeMap<&str, (Id, bool, u32)>, pack: &mut Pack) -> Result<Id, CrewError> {
    #[derive(Default)]
    struct Folder<'a> {
        files: BTreeMap<&'a str, (Id, bool)>,
        folders: BTreeMap<&'a str, Folder<'a>>,
    }
    fn write(folder: &Folder, pack: &mut Pack) -> Result<Id, CrewError> {
        // Git sorts a folder as if its name ended with a slash.
        let mut lines: BTreeMap<String, (&str, &str, Id)> = BTreeMap::new();
        for (name, (id, program)) in &folder.files {
            let mode = if *program { "100755" } else { "100644" };
            lines.insert((*name).into(), (mode, name, *id));
        }
        for (name, inner) in &folder.folders {
            lines.insert(format!("{name}/"), ("40000", name, write(inner, pack)?));
        }
        let mut bytes = Vec::new();
        for (mode, name, id) in lines.values() {
            bytes.extend_from_slice(format!("{mode} {name}\0").as_bytes());
            bytes.extend_from_slice(id);
        }
        pack.add(2, "tree", &bytes)
    }
    let mut root = Folder::default();
    for (path, (id, program, _)) in files {
        let mut parts: Vec<&str> = path.split('/').collect();
        let name = parts.pop().unwrap_or_default();
        let at = parts
            .into_iter()
            .fold(&mut root, |at, part| at.folders.entry(part).or_default());
        at.files.insert(name, (*id, *program));
    }
    write(&root, pack)
}

/// The list of files that git compares with. It leaves the dates out, so git
/// reads each file once and then fills them in.
fn index_of(files: &BTreeMap<&str, (Id, bool, u32)>) -> Vec<u8> {
    let mut out = b"DIRC".to_vec();
    out.extend_from_slice(&2u32.to_be_bytes());
    out.extend_from_slice(&(files.len() as u32).to_be_bytes());
    for (path, (id, program, size)) in files {
        let start = out.len();
        out.extend_from_slice(&[0; 24]);
        let mode: u32 = if *program { 0o100_755 } else { 0o100_644 };
        out.extend_from_slice(&mode.to_be_bytes());
        out.extend_from_slice(&[0; 8]);
        out.extend_from_slice(&size.to_be_bytes());
        out.extend_from_slice(id);
        out.extend_from_slice(&(path.len().min(0xfff) as u16).to_be_bytes());
        out.extend_from_slice(path.as_bytes());
        // One to eight zeros, up to a multiple of eight.
        let length = out.len() - start;
        out.resize(start + (length / 8 + 1) * 8, 0);
    }
    let sum: Id = Sha1::digest(&out).into();
    out.extend_from_slice(&sum);
    out
}

/// All objects in one file, because thousands of small ones are slow to write and
/// to remove, above all on Windows.
#[derive(Default)]
struct Pack {
    body: Vec<u8>,
    /// Where each object starts, and a checksum of it as it is stored.
    objects: BTreeMap<Id, (u32, u32)>,
}

const HEAD: usize = 12;

impl Pack {
    fn add(&mut self, kind: u8, name: &str, contents: &[u8]) -> Result<Id, CrewError> {
        let mut sum = Sha1::new();
        sum.update(format!("{name} {}\0", contents.len()));
        sum.update(contents);
        let id: Id = sum.finalize().into();
        if self.objects.contains_key(&id) {
            return Ok(id);
        }
        let start = self.body.len();
        let mut size = contents.len();
        let mut byte = kind << 4 | (size & 0xf) as u8;
        size >>= 4;
        while size > 0 {
            self.body.push(byte | 0x80);
            byte = (size & 0x7f) as u8;
            size >>= 7;
        }
        self.body.push(byte);
        let mut squeeze = ZlibEncoder::new(&mut self.body, Compression::fast());
        squeeze.write_all(contents).at(".git")?;
        squeeze.finish().at(".git")?;
        let check = crc32fast::hash(&self.body[start..]);
        self.objects.insert(id, ((start + HEAD) as u32, check));
        Ok(id)
    }

    /// The pack, its index and its name.
    fn finish(self) -> (Vec<u8>, Vec<u8>, String) {
        let count = self.objects.len() as u32;
        let mut pack = b"PACK".to_vec();
        pack.extend_from_slice(&2u32.to_be_bytes());
        pack.extend_from_slice(&count.to_be_bytes());
        pack.extend_from_slice(&self.body);
        let sum: Id = Sha1::digest(&pack).into();
        pack.extend_from_slice(&sum);

        let mut index = b"\xfftOc".to_vec();
        index.extend_from_slice(&2u32.to_be_bytes());
        for first in 0..=255u8 {
            let up_to = self.objects.keys().filter(|id| id[0] <= first).count();
            index.extend_from_slice(&(up_to as u32).to_be_bytes());
        }
        for id in self.objects.keys() {
            index.extend_from_slice(id);
        }
        for (_, check) in self.objects.values() {
            index.extend_from_slice(&check.to_be_bytes());
        }
        for (start, _) in self.objects.values() {
            index.extend_from_slice(&start.to_be_bytes());
        }
        index.extend_from_slice(&sum);
        let end: Id = Sha1::digest(&index).into();
        index.extend_from_slice(&end);
        (pack, index, disk::hex(&sum))
    }
}
