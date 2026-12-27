//! Reads rows straight from the pages of a SQLite file and its journal.
//!
//! SQLite finds a row by walking down from the first page of its table, so one
//! bad page near the top hides thousands of good rows. It also stops reading the
//! journal at the first bad entry. This looks at every page by itself instead,
//! and the rows have checksums of their own. It follows
//! <https://sqlite.org/fileformat2.html>.

use std::collections::HashMap;

/// One value of a row. The tables here hold nothing else.
#[derive(Debug, Clone, PartialEq)]
pub enum Cell {
    Null,
    Number(i64),
    Text(String),
}

pub struct Row {
    pub number: i64,
    pub cells: Vec<Cell>,
}

/// The kind of page that holds rows of a table.
const LEAF: u8 = 0x0d;
const JOURNAL_HEADER: usize = 32;
const FRAME_HEADER: usize = 24;

/// A copy of one page in the journal.
struct Frame<'a> {
    /// Counted from 0.
    page: usize,
    /// Whether a saving ends here.
    ends: bool,
    /// SQLite starts the journal anew when all of it is in the file, with another
    /// number here. It writes over old rounds, and their ends stay until then.
    round: usize,
    /// Whether it is from the journal's present round.
    present: bool,
    bytes: &'a [u8],
}

/// Every page in the journal that belongs to a finished saving.
///
/// A saving that failed, as on a full disk, can leave pages behind that have no
/// end after them. What is in those was never confirmed, and `add` said so.
fn frames(journal: &[u8], size: usize) -> Vec<Frame<'_>> {
    let salt = journal.get(16..24).unwrap_or_default();
    let mut all: Vec<Frame<'_>> = journal
        .get(JOURNAL_HEADER..)
        .unwrap_or_default()
        .chunks_exact(FRAME_HEADER + size)
        .filter_map(|frame| {
            let (header, bytes) = frame.split_at(FRAME_HEADER);
            Some(Frame {
                page: number(header, 0, 4)?.checked_sub(1)?,
                ends: number(header, 4, 4)? != 0,
                round: number(header, 8, 8)?,
                present: header[8..16] == *salt,
                bytes,
            })
        })
        .collect();
    let mut last_ends = HashMap::new();
    for (at, frame) in all.iter().enumerate().filter(|(_, f)| f.ends) {
        last_ends.insert(frame.round, at);
    }
    let mut at = 0;
    all.retain(|frame| {
        at += 1;
        last_ends
            .get(&frame.round)
            .is_some_and(|end| at - 1 <= *end)
    });
    all
}

/// How many savings the journal holds after its first `read` pages, which are
/// those that SQLite could read.
pub fn savings_after(journal: &[u8], size: usize, read: usize) -> usize {
    frames(journal, size)
        .iter()
        .skip(read)
        .filter(|f| f.present && f.ends)
        .count()
}

/// Every version of every page there is.
pub struct Pages<'a> {
    size: usize,
    /// With the number of each page, counted from 0.
    all: Vec<(usize, &'a [u8])>,
    main: &'a [u8],
    /// The newest version in the journal's present round, and in any round.
    present: HashMap<usize, &'a [u8]>,
    any: HashMap<usize, &'a [u8]>,
}

/// Where a row starts: which of all the pages, and its place in it.
pub type Place = (usize, usize);

impl<'a> Pages<'a> {
    /// `size` is the size of a page.
    pub fn new(main: &'a [u8], journal: &'a [u8], size: usize) -> Self {
        let frames = frames(journal, size);
        let of = |f: &Frame<'a>| (f.page, f.bytes);
        Self {
            size,
            main,
            present: frames.iter().filter(|f| f.present).map(of).collect(),
            any: frames.iter().map(of).collect(),
            all: main
                .chunks(size)
                .enumerate()
                .chain(frames.iter().map(of))
                .collect(),
        }
    }

    /// Where every row is, whatever table it belongs to.
    pub fn places(&self) -> impl Iterator<Item = Place> + '_ {
        self.all
            .iter()
            .enumerate()
            .flat_map(|(n, (page_number, page))| {
                // The first page starts with a header about the whole file.
                let start = if *page_number == 0 { 100 } else { 0 };
                let count = match page.get(start) {
                    Some(&LEAF) => number(page, start + 3, 2).unwrap_or(0),
                    _ => 0,
                };
                (0..count).filter_map(move |i| Some((n, number(page, start + 8 + 2 * i, 2)?)))
            })
    }

    /// Reads one row, and gives the first version of it that is `good`.
    pub fn row<T>(&self, place: Place, good: impl Fn(&Row) -> Option<T>) -> Option<T> {
        // A long row goes on in other pages, and one version of those can be bad.
        let main = |n: usize| self.main.get(n * self.size..(n + 1) * self.size);
        let present = |n: usize| self.present.get(&n).copied();
        let any = |n: usize| self.any.get(&n).copied();
        let read = |more: &dyn Fn(usize) -> Option<&'a [u8]>| {
            self.read(place, more).and_then(|row| good(&row))
        };
        read(&|n| present(n).or_else(|| main(n)).or_else(|| any(n)))
            .or_else(|| read(&|n| main(n).or_else(|| any(n))))
            .or_else(|| read(&|n| any(n).or_else(|| main(n))))
    }

    /// Nothing if any of it is damaged.
    fn read(&self, (page, mut at): Place, more: &dyn Fn(usize) -> Option<&'a [u8]>) -> Option<Row> {
        let size = self.size;
        let page = self.all.get(page)?.1;
        let length = usize::try_from(varint(page, &mut at)?).ok()?;
        let row_number = varint(page, &mut at)?;
        // No row is longer than the files. A damaged length would fill the memory.
        if length > self.all.len() * size {
            return None;
        }
        // A long row goes on in other pages. These sums are SQLite's own.
        let most = size - 35;
        let here = if length <= most {
            length
        } else {
            let least = (size - 12) * 32 / 255 - 23;
            let wanted = least + (length - least) % (size - 4);
            if wanted <= most { wanted } else { least }
        };
        let mut bytes = page.get(at..at + here)?.to_vec();
        if here < length {
            let mut next = number(page, at + here, 4)?;
            while bytes.len() < length {
                let more = more(next.checked_sub(1)?)?;
                next = number(more, 0, 4)?;
                let take = (length - bytes.len()).min(size - 4);
                bytes.extend_from_slice(&more[4..4 + take]);
            }
        }
        let mut kind_at = 0;
        let mut at = usize::try_from(varint(&bytes, &mut kind_at)?).ok()?;
        let kinds_end = at;
        let mut cells = Vec::new();
        while kind_at < kinds_end {
            let kind = varint(&bytes, &mut kind_at)?;
            let (cell, length) = match kind {
                0 => (Cell::Null, 0),
                1..=6 => {
                    let length = [1, 2, 3, 4, 6, 8][usize::try_from(kind).ok()? - 1];
                    let value = bytes.get(at..at + length)?;
                    let sign = if value[0] & 0x80 == 0 { 0 } else { -1 };
                    let value = value.iter().fold(sign, |n, b| n << 8 | i64::from(*b));
                    (Cell::Number(value), length)
                }
                8 | 9 => (Cell::Number(kind - 8), 0),
                n if n >= 13 && n % 2 == 1 => {
                    let length = usize::try_from((n - 13) / 2).ok()?;
                    let text = bytes.get(at..at.checked_add(length)?)?;
                    (Cell::Text(String::from_utf8(text.to_vec()).ok()?), length)
                }
                _ => return None,
            };
            at += length;
            cells.push(cell);
        }
        Some(Row {
            number: row_number,
            cells,
        })
    }
}

fn number(bytes: &[u8], at: usize, length: usize) -> Option<usize> {
    let bytes = bytes.get(at..at + length)?;
    Some(bytes.iter().fold(0, |n, b| n << 8 | usize::from(*b)))
}

/// SQLite's numbers of one to nine bytes.
fn varint(bytes: &[u8], at: &mut usize) -> Option<i64> {
    let mut value: i64 = 0;
    for n in 0..9 {
        let byte = *bytes.get(*at)?;
        *at += 1;
        if n == 8 {
            return Some(value << 8 | i64::from(byte));
        }
        value = value << 7 | i64::from(byte & 0x7f);
        if byte & 0x80 == 0 {
            break;
        }
    }
    Some(value)
}
