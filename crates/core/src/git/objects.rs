//! What a Git repository holds: contents, folders and commits, each named by its SHA-1.

use std::cell::RefCell;
use std::collections::HashMap;
use std::fs::File;
use std::io::{self, BufReader, Read, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};
use std::rc::Rc;

use flate2::Compression;
use flate2::read::ZlibDecoder;
use flate2::write::ZlibEncoder;
use sha1::{Digest, Sha1};

use super::place::Place;
use super::{At as _, GitError, Id, Kind, hex, unhex};
use crate::files::{self, fault};

/// Folders and commits are far smaller. A damaged file must not fill the memory.
const MOST_READ: u64 = 64 << 20;
/// The lists of all packs together, with some 18 million objects.
const MOST_LISTED: u64 = 512 << 20;
/// How often one is described by its difference to another. Git itself stops at 4095.
const DEEPEST: usize = 4096;
/// All differences on the way to one object, and all that is built from them. A pack can
/// name the same one again and again.
const MOST_CHANGED: u64 = 128 << 20;
const MOST_BUILT: u64 = 4 << 30;
/// A pack that is this large is closed, so that no place in it needs more than 31 bits.
const FULL: u64 = 1 << 30;

pub struct Objects<'a> {
    git: &'a Place,
    packs: RefCell<Option<Rc<Vec<Index>>>>,
}

const PACKS: &str = "objects/pack";
/// How often the packs are listed again when one went away meanwhile.
const LISTINGS: usize = 5;

fn loose(id: &Id) -> String {
    let name = hex(id);
    format!("objects/{}/{}", &name[..2], &name[2..])
}

fn damaged(id: &Id) -> GitError {
    GitError::Damaged(format!(".git/{}", loose(id)))
}

/// The list of what is in a pack, and where.
struct Index {
    /// From the `.git` folder.
    pack: String,
    bytes: Vec<u8>,
    count: usize,
}

impl Index {
    /// Nothing when it is not there any more.
    fn read(git: &Place, name: &str, most: u64) -> Result<Option<Self>, GitError> {
        let Some(bytes) = git.read(name, most)? else {
            return Ok(None);
        };
        let count = number(&bytes, 8 + 255 * 4).unwrap_or(0) as usize;
        // Git has written this form since 2008.
        let is_known = bytes.starts_with(b"\xfftOc\0\0\0\x02");
        // Only those past 2 GB take eight more.
        let more = bytes.len().checked_sub(8 + 1024 + count * 28 + 40);
        if !is_known || !more.is_some_and(|m| m % 8 == 0 && m / 8 <= count) {
            return Err(GitError::Damaged(format!(".git/{name}")));
        }
        let pack = name.replace(".idx", ".pack");
        Ok(Some(Self { pack, bytes, count }))
    }

    fn id(&self, n: usize) -> &[u8] {
        let at = 8 + 1024 + n * 20;
        &self.bytes[at..at + 20]
    }

    /// Where an object starts in the pack.
    fn find(&self, id: &Id) -> Option<u64> {
        let (mut low, mut high) = (0, self.count);
        while low < high {
            let middle = usize::midpoint(low, high);
            if self.id(middle) < &id[..] {
                low = middle + 1;
            } else {
                high = middle;
            }
        }
        if low == self.count || self.id(low) != id {
            return None;
        }
        let starts = 8 + 1024 + self.count * 24;
        let start = number(&self.bytes, starts + low * 4)?;
        if start & 0x8000_0000 == 0 {
            return Some(start.into());
        }
        // Those past 2 GB have a longer number further down.
        let long = starts + self.count * 4 + (start & 0x7fff_ffff) as usize * 8;
        let high = u64::from(number(&self.bytes, long)?);
        Some(high << 32 | u64::from(number(&self.bytes, long + 4)?))
    }
}

fn number(bytes: &[u8], at: usize) -> Option<u32> {
    let four = bytes.get(at..at.checked_add(4)?)?;
    four.try_into().ok().map(u32::from_be_bytes)
}

impl<'a> Objects<'a> {
    pub fn new(git: &'a Place) -> Self {
        Self {
            git,
            packs: RefCell::default(),
        }
    }

    /// Git joins packs into new ones by itself, behind everybody's back and at any moment.
    /// The new one is there before an old one goes.
    fn packs(&self) -> Result<Rc<Vec<Index>>, GitError> {
        if let Some(packs) = &*self.packs.borrow() {
            return Ok(packs.clone());
        }
        for _ in 0..LISTINGS {
            if let Some(packs) = self.list()? {
                let packs = Rc::new(packs);
                self.packs.replace(Some(packs.clone()));
                return Ok(packs);
            }
        }
        Err(GitError::Damaged(format!(".git/{PACKS}")))
    }

    /// Nothing when one of them went away meanwhile.
    fn list(&self) -> Result<Option<Vec<Index>>, GitError> {
        let mut packs = Vec::new();
        let mut left = MOST_LISTED;
        for name in self.git.names(PACKS)? {
            if name.ends_with(".idx") {
                let index = Index::read(self.git, &format!("{PACKS}/{name}"), left)?;
                let Some(index) = index else {
                    return Ok(None);
                };
                left -= index.bytes.len() as u64;
                packs.push(index);
            }
        }
        Ok(Some(packs))
    }

    /// Whether these contents are there, whole. Anyone can have put something else
    /// under their name, and the commit would point to that.
    pub fn has(&self, id: &Id, size: u64) -> Result<bool, GitError> {
        let in_a_pack = || -> Result<Option<bool>, GitError> {
            let packs = self.packs()?;
            let mut found = packs.iter().filter_map(|p| Some((p, p.find(id)?)));
            let first = found.next();
            Ok(first.map(|(index, start)| self.is_whole(index, start, id, size)))
        };
        let mut found = in_a_pack()?;
        if found == Some(false) {
            // That pack can have gone since they were listed.
            self.packs.take();
            found = in_a_pack()?;
        }
        if let Some(is_whole) = found {
            return Ok(is_whole);
        }
        let Ok(Some((file, _))) = self.git.open(&loose(id)) else {
            return Ok(false);
        };
        let mut sum = Sha1::new();
        // The longest beginning is "commit " with twenty digits.
        let mut from = ZlibDecoder::new(file).take(size.saturating_add(32));
        let read = io::copy(&mut from, &mut Hashing(&mut sum));
        Ok(read.is_ok() && Id::from(sum.finalize()) == *id)
    }

    fn is_whole(&self, index: &Index, start: u64, id: &Id, size: u64) -> bool {
        let whole = || {
            let (mut file, _) = self.git.open(&index.pack).ok()??;
            file.seek(SeekFrom::Start(start)).ok()?;
            let mut from = BufReader::new(file);
            let first = byte(&mut from).ok()?;
            let mut last = first;
            while last & 0x80 != 0 {
                last = byte(&mut from).ok()?;
            }
            let Some(kind) = Kind::numbered(first >> 4 & 7) else {
                // Built from another one.
                let (kind, bytes) = self.unpack(index, start).ok()?;
                return Some(id_of(kind, &bytes));
            };
            let mut sum = Sha1::new();
            sum.update(format!("{} {size}\0", kind.name()));
            let mut from = ZlibDecoder::new(from).take(size.saturating_add(1));
            io::copy(&mut from, &mut Hashing(&mut sum)).ok()?;
            Some(sum.finalize().into())
        };
        whole() == Some(*id)
    }

    /// Whatever has this name. It must be what it says, because anyone can have
    /// written it.
    pub fn read(&self, id: &Id) -> Result<(Kind, Vec<u8>), GitError> {
        match self.read_once(id) {
            // It can have moved into another pack since they were listed.
            Err(GitError::Damaged(_)) => {
                self.packs.take();
                self.read_once(id)
            }
            read => read,
        }
    }

    fn read_once(&self, id: &Id) -> Result<(Kind, Vec<u8>), GitError> {
        let (kind, bytes) = match self.packed(id)? {
            Some(found) => found,
            None => self.read_loose(id)?,
        };
        if id_of(kind, &bytes) != *id {
            return Err(damaged(id));
        }
        Ok((kind, bytes))
    }

    fn read_loose(&self, id: &Id) -> Result<(Kind, Vec<u8>), GitError> {
        let (file, _) = self.git.open(&loose(id))?.ok_or_else(|| damaged(id))?;
        let bytes = inflate(file, MOST_READ).map_err(|_| damaged(id))?;
        let read = || {
            let end = bytes.iter().position(|b| *b == 0)?;
            let (name, _) = std::str::from_utf8(&bytes[..end]).ok()?.split_once(' ')?;
            Some((Kind::named(name)?, bytes[end + 1..].to_vec()))
        };
        read().ok_or_else(|| damaged(id))
    }

    fn packed(&self, id: &Id) -> Result<Option<(Kind, Vec<u8>)>, GitError> {
        for index in self.packs()?.iter() {
            if let Some(start) = index.find(id) {
                return self.unpack(index, start).map(Some);
            }
        }
        Ok(None)
    }

    fn unpack(&self, index: &Index, mut start: u64) -> Result<(Kind, Vec<u8>), GitError> {
        let bad = || GitError::Damaged(format!(".git/{}", index.pack));
        let (mut file, _) = self.git.open(&index.pack)?.ok_or_else(bad)?;
        let mut changes: Vec<Vec<u8>> = Vec::new();
        let mut left = MOST_CHANGED;
        let (kind, mut bytes) = loop {
            if changes.len() > DEEPEST {
                return Err(bad());
            }
            file.seek(SeekFrom::Start(start)).map_err(|_| bad())?;
            let mut from = BufReader::new(&mut file);
            let first = byte(&mut from).map_err(|_| bad())?;
            let mut last = first;
            while last & 0x80 != 0 {
                last = byte(&mut from).map_err(|_| bad())?;
            }
            match first >> 4 & 7 {
                // The difference to one further ahead in this pack.
                6 => {
                    let mut last = byte(&mut from).map_err(|_| bad())?;
                    let mut back = u64::from(last & 0x7f);
                    while last & 0x80 != 0 {
                        last = byte(&mut from).map_err(|_| bad())?;
                        let more = back.checked_add(1).filter(|b| *b < 1 << 56);
                        back = more.ok_or_else(bad)? << 7 | u64::from(last & 0x7f);
                    }
                    changes.push(inflate(from, left).map_err(|_| bad())?);
                    start = start
                        .checked_sub(back)
                        .filter(|_| back > 0)
                        .ok_or_else(bad)?;
                }
                7 => {
                    let mut base = Id::default();
                    from.read_exact(&mut base).map_err(|_| bad())?;
                    changes.push(inflate(from, left).map_err(|_| bad())?);
                    start = index.find(&base).ok_or_else(bad)?;
                }
                n => {
                    let kind = Kind::numbered(n).ok_or_else(bad)?;
                    break (kind, inflate(from, MOST_READ).map_err(|_| bad())?);
                }
            }
            left -= changes.last().map_or(0, |c| c.len() as u64);
        };
        let mut left = MOST_BUILT;
        for change in changes.iter().rev() {
            bytes = apply(&bytes, change).ok_or_else(bad)?;
            left = left.checked_sub(bytes.len() as u64).ok_or_else(bad)?;
        }
        Ok((kind, bytes))
    }
}

fn byte(from: &mut impl Read) -> io::Result<u8> {
    let mut one = [0];
    from.read_exact(&mut one).map(|()| one[0])
}

fn inflate(from: impl Read, most: u64) -> io::Result<Vec<u8>> {
    let most = most.min(MOST_READ);
    let mut bytes = Vec::new();
    ZlibDecoder::new(from)
        .take(most + 1)
        .read_to_end(&mut bytes)?;
    if bytes.len() as u64 > most {
        return Err(io::Error::other("it is larger than openform reads"));
    }
    Ok(bytes)
}

/// Makes one from another and what is different in it.
fn apply(base: &[u8], change: &[u8]) -> Option<Vec<u8>> {
    let mut rest = change.iter().copied();
    let mut size = || {
        let (mut size, mut shift) = (0u64, 0);
        loop {
            let b = rest.next()?;
            size |= u64::from(b & 0x7f).checked_shl(shift)?;
            shift += 7;
            if b & 0x80 == 0 {
                return Some(size);
            }
        }
    };
    let (from, to) = (size()?, size()?);
    if from != base.len() as u64 || to > MOST_READ {
        return None;
    }
    let mut out = Vec::new();
    while let Some(what) = rest.next() {
        if what & 0x80 == 0 {
            // So many new ones follow. None at all is kept for later use by Git.
            let before = out.len();
            out.extend(rest.by_ref().take(what.into()));
            if what == 0 || out.len() - before != what as usize {
                return None;
            }
        } else {
            let mut place = [0u32; 2];
            for n in 0..7 {
                if what & 1 << n != 0 {
                    let (which, shift) = if n < 4 { (0, n * 8) } else { (1, (n - 4) * 8) };
                    place[which] |= u32::from(rest.next()?) << shift;
                }
            }
            let [start, count] = place.map(|n| n as usize);
            let count = if count == 0 { 0x10000 } else { count };
            out.extend_from_slice(base.get(start..start + count)?);
        }
        if out.len() as u64 > to {
            return None;
        }
    }
    (out.len() as u64 == to).then_some(out)
}

pub fn id_of(kind: Kind, bytes: &[u8]) -> Id {
    let mut sum = Sha1::new();
    sum.update(format!("{} {}\0", kind.name(), bytes.len()));
    sum.update(bytes);
    sum.finalize().into()
}

struct Hashing<'a>(&'a mut Sha1);

impl Write for Hashing<'_> {
    fn write(&mut self, bytes: &[u8]) -> io::Result<usize> {
        self.0.update(bytes);
        Ok(bytes.len())
    }

    fn flush(&mut self) -> io::Result<()> {
        Ok(())
    }
}

/// Adds objects, all in one file, because thousands of small ones are slow to write
/// and to remove, above all on Windows.
pub struct Pack<'a> {
    objects: &'a Objects<'a>,
    /// The one that is being written.
    now: Option<Writing>,
    /// Where each object starts, and a checksum of it as it is stored.
    list: HashMap<Id, (u32, u32)>,
    /// Those of packs that are done.
    done: std::collections::HashSet<Id>,
    /// Whether anybody still wants it. A file can be long.
    is_still: &'a dyn Fn() -> bool,
}

struct Writing {
    path: PathBuf,
    file: File,
    size: u64,
    check: crc32fast::Hasher,
}

impl Write for Writing {
    fn write(&mut self, bytes: &[u8]) -> io::Result<usize> {
        let n = self.file.write(bytes)?;
        self.check.update(&bytes[..n]);
        self.size += n as u64;
        Ok(n)
    }

    fn flush(&mut self) -> io::Result<()> {
        self.file.flush()
    }
}

const HEAD: u64 = 12;
const DRAFT: &str = "objects/pack/tmp_openform";
const DRAFT_LIST: &str = "objects/pack/tmp_openform_idx";

impl<'a> Pack<'a> {
    pub fn new(objects: &'a Objects<'a>, is_still: &'a dyn Fn() -> bool) -> Self {
        Self {
            objects,
            now: None,
            list: HashMap::new(),
            done: std::collections::HashSet::new(),
            is_still,
        }
    }

    fn is_there(&self, id: &Id, size: u64) -> Result<bool, GitError> {
        Ok(self.list.contains_key(id) || self.done.contains(id) || self.objects.has(id, size)?)
    }

    pub fn add(&mut self, kind: Kind, bytes: &[u8]) -> Result<Id, GitError> {
        let id = id_of(kind, bytes);
        if !self.is_there(&id, bytes.len() as u64)? {
            self.write(id, kind, bytes.len() as u64, |out| out.write_all(bytes))?;
        }
        Ok(id)
    }

    /// The contents of a file, piece by piece, because it can be larger than the memory.
    /// `start` is its beginning as it was looked at, and that goes in, whatever another
    /// program has written there since.
    pub fn add_file(
        &mut self,
        file: &mut File,
        start: &[u8],
        size: u64,
        path: &Path,
    ) -> Result<Id, GitError> {
        let is_still = self.is_still;
        // Absent when it is shorter or longer than was said.
        let mut read = |out: &mut dyn Write| {
            let held = start.len() as u64;
            file.seek(SeekFrom::Start(held))?;
            let mut sum = Sha1::new();
            sum.update(format!("blob {size}\0"));
            // No more than that, because it can grow faster than it is read.
            let mut from = start.chain((&mut *file).take((size + 1).saturating_sub(held)));
            let mut done = 0;
            let mut piece = vec![0; 1 << 16];
            loop {
                if !is_still() {
                    return Err(io::Error::other("nobody wants it any more"));
                }
                match from.read(&mut piece)? {
                    0 => return Ok((done == size).then(|| Id::from(sum.finalize()))),
                    n => {
                        done += n as u64;
                        sum.update(&piece[..n]);
                        out.write_all(&piece[..n])?;
                    }
                }
            }
        };
        let told = |why: GitError| if is_still() { why } else { GitError::Moved };
        let changed = || GitError::Changed(path.display().to_string());
        let id = read(&mut io::sink()).at(path).map_err(told)?;
        let id = id.ok_or_else(changed)?;
        if !self.is_there(&id, size)? {
            fault::before("read again", path);
            let mut again = None;
            let write = |out: &mut dyn Write| read(out).map(|id| again = id);
            self.write(id, Kind::Blob, size, write).map_err(told)?;
            if again != Some(id) {
                return Err(changed());
            }
        }
        Ok(id)
    }

    fn write(
        &mut self,
        id: Id,
        kind: Kind,
        mut size: u64,
        write: impl FnOnce(&mut dyn Write) -> io::Result<()>,
    ) -> Result<(), GitError> {
        if self.now.as_ref().is_some_and(|now| now.size > FULL) {
            self.finish()?;
        }
        if self.now.is_none() {
            self.objects.git.make_folder(PACKS)?;
            let (mut file, path) = self.objects.git.create(DRAFT)?;
            file.write_all(&[0; HEAD as usize]).at(&path)?;
            self.now = Some(Writing {
                path,
                file,
                size: HEAD,
                check: crc32fast::Hasher::new(),
            });
        }
        let Some(now) = &mut self.now else {
            return Ok(());
        };
        let start = now.size as u32;
        now.check = crc32fast::Hasher::new();
        let path = now.path.clone();
        let put = || -> io::Result<()> {
            let mut byte = kind.number() << 4 | (size & 0xf) as u8;
            size >>= 4;
            while size > 0 {
                now.write_all(&[byte | 0x80])?;
                byte = (size & 0x7f) as u8;
                size >>= 7;
            }
            now.write_all(&[byte])?;
            let mut squeeze = ZlibEncoder::new(&mut *now, Compression::fast());
            write(&mut squeeze)?;
            squeeze.finish().map(drop)
        };
        put().at(&path)?;
        let check = now.check.clone().finalize();
        self.list.insert(id, (start, check));
        Ok(())
    }

    /// Puts what was written in place, on the disk for good.
    pub fn finish(&mut self) -> Result<(), GitError> {
        let Some(mut now) = self.now.take() else {
            return Ok(());
        };
        let list = std::mem::take(&mut self.list);
        let mut sum = Sha1::new();
        let mut close = || -> io::Result<Id> {
            now.file.seek(SeekFrom::Start(0))?;
            now.file.write_all(b"PACK\0\0\0\x02")?;
            now.file.write_all(&(list.len() as u32).to_be_bytes())?;
            now.file.seek(SeekFrom::Start(0))?;
            io::copy(&mut now.file, &mut Hashing(&mut sum))?;
            let id: Id = sum.finalize_reset().into();
            now.file.write_all(&id)?;
            fault::step("pack written, not flushed", &now.path)?;
            files::flush(&now.file, &now.path)?;
            Ok(id)
        };
        let id = close().at(&now.path)?;
        drop(now.file);

        let mut all: Vec<_> = list.into_iter().collect();
        all.sort_unstable();
        let mut index = b"\xfftOc\0\0\0\x02".to_vec();
        for first in 0..=255u8 {
            let up_to = all.partition_point(|(id, _)| id[0] <= first);
            index.extend((up_to as u32).to_be_bytes());
        }
        all.iter().for_each(|(id, _)| index.extend(id));
        let numbers = |of: fn(&(u32, u32)) -> u32| {
            let each = all.iter().flat_map(move |(_, one)| of(one).to_be_bytes());
            each.collect::<Vec<u8>>()
        };
        index.extend(numbers(|one| one.1));
        index.extend(numbers(|one| one.0));
        index.extend(id);
        index.extend(Id::from(Sha1::digest(&index)));

        let git = self.objects.git;
        let name = format!("{PACKS}/pack-{}", hex(&id));
        git.write_draft(DRAFT_LIST, &index)?;
        git.put(DRAFT, &format!("{name}.pack"))?;
        // Git takes a pack for there once its list is.
        git.put(DRAFT_LIST, &format!("{name}.idx"))?;
        git.flush_folder(PACKS)?;
        self.done.extend(all.into_iter().map(|(id, _)| id));
        Ok(())
    }
}

impl Drop for Pack<'_> {
    fn drop(&mut self) {
        if let Some(now) = self.now.take() {
            drop(now.file);
            let _ = self.objects.git.remove(DRAFT);
        }
    }
}

/// What a commit says of itself.
pub struct Said {
    pub tree: Id,
    pub parent: Option<Id>,
    /// The first line of its message.
    pub subject: String,
    /// When it was made.
    pub seconds: i64,
}

impl Objects<'_> {
    pub fn commit(&self, id: &Id) -> Result<Said, GitError> {
        let bad = || damaged(id);
        let (kind, bytes) = self.read(id)?;
        let text = String::from_utf8_lossy(&bytes);
        let mut lines = text.lines();
        let mut next = |name: &str| unhex(lines.next()?.strip_prefix(name)?);
        if kind != Kind::Commit {
            return Err(bad());
        }
        let tree = next("tree ").ok_or_else(bad)?;
        let parent = next("parent ");
        let (head, message) = text.split_once("\n\n").unwrap_or((&text, ""));
        let mut by = head.lines().filter_map(|l| l.strip_prefix("committer "));
        // "Name <address> seconds zone"
        let seconds = by.next().and_then(|by| by.rsplit(' ').nth(1)?.parse().ok());
        Ok(Said {
            tree,
            parent,
            subject: message.trim_start().lines().next().unwrap_or("").into(),
            seconds: seconds.unwrap_or(0),
        })
    }
}
