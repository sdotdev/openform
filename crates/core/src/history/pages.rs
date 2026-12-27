//! Reads rows straight from the pages of a SQLite file.
//!
//! SQLite finds a row by walking down from the first page of its table, so one
//! bad page near the top hides thousands of good rows. This looks at every page
//! by itself instead. It follows <https://sqlite.org/fileformat2.html>.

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

/// Where a row starts: its page, counted from 0, and its place in it.
pub type Place = (usize, usize);

/// Where every row is, whatever table it belongs to. `size` is the size of a page.
pub fn places(file: &[u8], size: usize) -> impl Iterator<Item = Place> + '_ {
    (0..file.len().div_ceil(size)).flat_map(move |n| {
        let page = file.get(n * size..(n + 1) * size).unwrap_or_default();
        // The first page starts with a header about the whole file.
        let start = if n == 0 { 100 } else { 0 };
        let count = match page.get(start) {
            Some(&LEAF) => number(page, start + 3, 2).unwrap_or(0),
            _ => 0,
        };
        (0..count).filter_map(move |i| Some((n, number(page, start + 8 + 2 * i, 2)?)))
    })
}

/// Reads one row, or nothing if any of it is damaged.
pub fn row(file: &[u8], size: usize, (page, mut at): Place) -> Option<Row> {
    let page = file.get(page * size..(page + 1) * size)?;
    let length = usize::try_from(varint(page, &mut at)?).ok()?;
    let row_number = varint(page, &mut at)?;
    // No row is longer than the file. A damaged length would fill the memory.
    if length > file.len() {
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
            let start = next.checked_sub(1)?.checked_mul(size)?;
            let more = file.get(start..start.checked_add(size)?)?;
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
