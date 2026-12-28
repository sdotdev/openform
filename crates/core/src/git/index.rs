//! Git's list of the files that the next commit holds.

use std::collections::BTreeMap;

use sha1::{Digest, Sha1};

use super::{GitError, Id, Kind, is_foul};

/// Names are bytes, because Git takes any. In the order that Git keeps them in.
pub type Entries = BTreeMap<Vec<u8>, Entry>;

#[derive(Debug, Clone, PartialEq)]
pub struct Entry {
    pub mode: u32,
    pub id: Id,
    /// The size and the date of the file when it was looked at last, to see whether it
    /// has to be read again. Zero when nobody knows.
    pub size: u32,
    pub changed: (u32, u32),
    /// When it was last touched in any way.
    pub touched: (u32, u32),
    /// The user told Git not to look at this file.
    pub leave: bool,
}

/// What a mode says of the kind of a file, and that it is an ordinary one.
pub const KIND: u32 = 0o170_000;
pub const ORDINARY: u32 = 0o100_000;
pub const FILE: u32 = 0o100_644;
#[cfg(unix)]
pub const PROGRAM: u32 = 0o100_755;
/// Another repository inside this one.
pub const INNER: u32 = 0o160_000;

/// No system lets folders go so deep. Each level takes some of the stack.
const DEEPEST: usize = 500;

/// No system takes a longer name.
const LONGEST: usize = 4096;
/// Of all names together. Each can be built from the one before, so a small list could
/// ask for any amount.
const MOST_NAMED: usize = if cfg!(test) { 16 << 20 } else { 256 << 20 };

/// Of all folders together.
const MOST_FOLDERS: usize = 1_000_000;

const LEAVE: u16 = 0x8000;
const MORE: u16 = 0x4000;
const SIDES: u16 = 0x3000;

pub fn read(bytes: &[u8]) -> Result<Entries, GitError> {
    parse(bytes).unwrap_or_else(|| Err(GitError::Damaged(".git/index".into())))
}

fn parse(bytes: &[u8]) -> Option<Result<Entries, GitError>> {
    let (all, sum) = bytes.split_at_checked(bytes.len().checked_sub(20)?)?;
    // Git can be told not to work it out, and then writes zeros.
    if sum != [0; 20] && sum != &Sha1::digest(all)[..] {
        return None;
    }
    let number = |at: usize| -> Option<u32> {
        let four = all.get(at..at.checked_add(4)?)?;
        four.try_into().ok().map(u32::from_be_bytes)
    };
    let version = number(4).filter(|v| (2..=4).contains(v))?;
    if !all.starts_with(b"DIRC") {
        return None;
    }
    let mut entries = Entries::new();
    let mut path = Vec::new();
    let mut last = Vec::new();
    let (mut named, mut folders) = (0, 0);
    let mut at = 12;
    for _ in 0..number(8)? {
        let start = at;
        let entry = Entry {
            touched: (number(at)?, number(at + 4)?),
            changed: (number(at + 8)?, number(at + 12)?),
            mode: number(at + 24)?,
            size: number(at + 36)?,
            id: all.get(at + 40..at + 60)?.try_into().ok()?,
            leave: false,
        };
        let flags = all.get(at + 60..at + 62)?;
        let flags = u16::from_be_bytes([flags[0], flags[1]]);
        at += 62;
        if flags & SIDES != 0 {
            return Some(Err(GitError::Unfinished("a merge")));
        }
        if flags & MORE != 0 {
            // Files that are not in the folder, or only announced.
            return Some(Err(GitError::NotThis(
                "it holds only some of its files here",
            )));
        }
        if version == 4 {
            let (mut last, mut cut) = (0x80, 0usize);
            let mut is_first = true;
            while last & 0x80 != 0 {
                last = *all.get(at)?;
                at += 1;
                let more = if is_first { 0 } else { cut.checked_add(1)? };
                cut = more.checked_mul(128)? | usize::from(last & 0x7f);
                is_first = false;
            }
            path.truncate(path.len().checked_sub(cut)?);
        } else {
            path.clear();
        }
        let end = at + all.get(at..)?.iter().position(|b| *b == 0)?;
        path.extend_from_slice(&all[at..end]);
        named += path.len();
        let same = path.iter().zip(&last).take_while(|(a, b)| a == b).count();
        folders += path[same..].iter().filter(|b| **b == b'/').count();
        last.clone_from(&path);
        if path.len() > LONGEST || named > MOST_NAMED || folders > MOST_FOLDERS || is_foul(&path) {
            return None;
        }
        if path.iter().filter(|b| **b == b'/').count() > DEEPEST {
            return None;
        }
        at = match version {
            4 => end + 1,
            _ => start + ((end - start) / 8 + 1) * 8,
        };
        let leave = flags & LEAVE != 0;
        entries.insert(path.clone(), Entry { leave, ..entry });
    }
    while at < all.len() {
        // One that begins with a small letter changes what the list means.
        if !all[at].is_ascii_uppercase() {
            return Some(Err(GitError::NotThis(
                "it keeps its list of files in a way that openform does not know",
            )));
        }
        at = at.checked_add(8)?.checked_add(number(at + 4)? as usize)?;
    }
    Some(Ok(entries))
}

pub fn write(entries: &Entries) -> Vec<u8> {
    let mut out = b"DIRC\0\0\0\x02".to_vec();
    out.extend((entries.len() as u32).to_be_bytes());
    for (path, entry) in entries {
        let start = out.len();
        out.extend(entry.touched.0.to_be_bytes());
        out.extend(entry.touched.1.to_be_bytes());
        out.extend(entry.changed.0.to_be_bytes());
        out.extend(entry.changed.1.to_be_bytes());
        out.extend([0; 8]);
        out.extend(entry.mode.to_be_bytes());
        out.extend([0; 8]);
        out.extend(entry.size.to_be_bytes());
        out.extend(entry.id);
        let leave = if entry.leave { LEAVE } else { 0 };
        out.extend((path.len().min(0xfff) as u16 | leave).to_be_bytes());
        out.extend(path);
        // One to eight zeros, up to a multiple of eight.
        let length = out.len() - start;
        out.resize(start + (length / 8 + 1) * 8, 0);
    }
    let sum = Id::from(Sha1::digest(&out));
    out.extend(sum);
    out
}

/// Takes an object, and says what it is called.
pub type Add<'a> = &'a mut dyn FnMut(Kind, &[u8]) -> Result<Id, GitError>;

/// What a folder holds, in the order that Git keeps it in: a folder counts as if its name
/// ended with a slash.
type Lines<'a> = BTreeMap<Vec<u8>, (u32, &'a [u8], Id)>;

fn close(lines: &Lines, add: Add) -> Result<Id, GitError> {
    let mut bytes = Vec::new();
    for (mode, name, id) in lines.values() {
        bytes.extend(format!("{mode:o} ").as_bytes());
        bytes.extend(*name);
        bytes.push(0);
        bytes.extend(id);
    }
    add(Kind::Tree, &bytes)
}

/// Closes the innermost folders until so many are open.
fn up<'a>(open: &mut Vec<(&'a [u8], Lines<'a>)>, to: usize, add: Add) -> Result<(), GitError> {
    while open.len() > to {
        let Some((name, lines)) = open.pop() else {
            break;
        };
        let id = close(&lines, add)?;
        if let Some((_, above)) = open.last_mut() {
            above.insert([name, b"/"].concat(), (0o40_000, name, id));
        }
    }
    Ok(())
}

/// Gives each folder to `add`, the innermost first, and says what the whole is called.
/// The files of one folder follow each other in the list, so only the folders on the way
/// to the last one are kept.
pub fn trees(entries: &Entries, add: Add) -> Result<Id, GitError> {
    let mut open: Vec<(&[u8], Lines)> = vec![(b"", Lines::new())];
    for (path, entry) in entries {
        let mut parts: Vec<&[u8]> = path.split(|b| *b == b'/').collect();
        let name = parts.pop().unwrap_or_default();
        let on_the_way = open[1..].iter().map(|(name, _)| *name);
        let same = on_the_way.zip(&parts).take_while(|(a, b)| a == *b).count();
        up(&mut open, same + 1, add)?;
        open.extend(parts[same..].iter().map(|part| (*part, Lines::new())));
        if let Some((_, lines)) = open.last_mut() {
            lines.insert(name.to_vec(), (entry.mode, name, entry.id));
        }
    }
    up(&mut open, 1, add)?;
    close(&open[0].1, add)
}
