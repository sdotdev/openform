//! Intel HEX, as the compiler writes a program for an AVR board.

/// The bytes that go into the chip from address 0, with 0xFF where the file says
/// nothing. `most` is the room that the chip has.
pub(crate) fn image(text: &str, most: usize) -> Result<Vec<u8>, String> {
    let mut image = Vec::new();
    let mut base = 0usize;
    for line in text.lines().map(str::trim).filter(|line| !line.is_empty()) {
        let bytes = record(line).ok_or("It is not an Intel HEX file.")?;
        let &[count, high, low, kind, ref data @ .., _sum] = &bytes[..] else {
            return Err("It is not an Intel HEX file.".into());
        };
        if data.len() != usize::from(count) {
            return Err("A line of it is cut off.".into());
        }
        let number = || u16::from_be_bytes([high, low]);
        match (kind, data) {
            (0, _) => {
                let from = base + usize::from(number());
                let to = from + data.len();
                if to > most {
                    return Err("It does not fit on the board.".into());
                }
                if to > image.len() {
                    image.resize(to, 0xFF);
                }
                image[from..to].copy_from_slice(data);
            }
            (1, _) if image.is_empty() => return Err("It holds no program.".into()),
            (1, _) => return Ok(image),
            (2, &[a, b]) => base = usize::from(u16::from_be_bytes([a, b])) << 4,
            (4, &[a, b]) => base = usize::from(u16::from_be_bytes([a, b])) << 16,
            // Where the program starts, which a board does not need to be told.
            (3 | 5, _) => {}
            _ => return Err("It has a line of a kind that openform does not know.".into()),
        }
    }
    Err("It is cut off before its end.".into())
}

/// One line's bytes, if it starts with a colon and its checksum is right.
fn record(line: &str) -> Option<Vec<u8>> {
    let digits = line.strip_prefix(':')?.as_bytes();
    let (pairs, odd) = digits.as_chunks::<2>();
    if !odd.is_empty() {
        return None;
    }
    let bytes = pairs
        .iter()
        .map(|pair| {
            let high = char::from(pair[0]).to_digit(16)?;
            let low = char::from(pair[1]).to_digit(16)?;
            u8::try_from(high * 16 + low).ok()
        })
        .collect::<Option<Vec<u8>>>()?;
    let sum = bytes.iter().fold(0u8, |sum, b| sum.wrapping_add(*b));
    (sum == 0).then_some(bytes)
}

#[cfg(test)]
mod tests {
    use super::*;

    const TWO: &str = ":0400000001020304F2\n:020006000506ED\n:00000001FF\n";

    #[test]
    fn a_gap_is_filled_as_erased_flash_is() {
        assert_eq!(image(TWO, 32).unwrap(), [1, 2, 3, 4, 0xFF, 0xFF, 5, 6]);
    }

    #[test]
    fn a_damaged_cut_off_or_too_large_file_is_refused() {
        assert!(image(":0400000001020304F3\n:00000001FF", 32).is_err());
        assert!(image(":0400000001020304F2", 32).is_err());
        assert!(image(":00000001FF", 32).is_err());
        assert!(image(TWO, 7).is_err());
        assert!(image("\u{7f}ELF", 32).is_err());
    }
}
