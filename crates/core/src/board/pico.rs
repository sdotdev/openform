//! Writing to a Raspberry Pi Pico. Its chip's own boot program shows it as a USB
//! drive, and a UF2 file copied there is written to its flash, after which the
//! Pico restarts. Nothing of it can be read back. A Pico that runs an Arduino
//! program goes to that drive when its port is opened at 1200 baud and let go.

use std::fs;
use std::io::{self, Read, Write};
use std::path::{Path, PathBuf};
use std::thread;
use std::time::{Duration, Instant};

use openform_contracts::board::BoardPort;

use super::Line;

/// The speed that tells arduino-pico to restart into the drive.
pub(crate) const RESTART: u32 = 1200;
/// Raspberry Pi's USB number.
pub(crate) const MAKER: u16 = 0x2E8A;

/// `program`, as the linker laid it from the start of the flash, as a UF2 file.
pub(crate) fn uf2(program: &[u8]) -> Vec<u8> {
    const FLASH_START: u32 = 0x1000_0000;
    const FAMILY: u32 = 0xE48B_FF56; // RP2040
    let total = program.len().div_ceil(256) as u32;
    let mut file = Vec::with_capacity(total as usize * 512);
    for (number, page) in (0u32..).zip(program.chunks(256)) {
        let head = [
            0x0A32_4655,
            0x9E5D_5157,
            0x2000, // the last word of the head is the family
            FLASH_START + number * 256,
            256,
            number,
            total,
            FAMILY,
        ];
        let end = file.len() + 512;
        file.extend(head.iter().flat_map(|word: &u32| word.to_le_bytes()));
        file.extend_from_slice(page);
        file.resize(end - 4, 0);
        file.extend(0x0AB1_6F30u32.to_le_bytes());
    }
    file
}

/// Lets go of the port the way that restarts the Pico into its drive. The port
/// must be open at [`RESTART`].
pub(crate) fn restart(line: &mut dyn Line) -> io::Result<()> {
    line.reset_wires(true)?;
    thread::sleep(Duration::from_millis(100));
    line.reset_wires(false)
}

/// Whether `folder` is the drive of an RP2040, and not of a Pico 2 or of another
/// chip that takes UF2 files.
fn is_drive(folder: &Path) -> bool {
    let mut said = String::new();
    fs::File::open(folder.join("INFO_UF2.TXT"))
        .and_then(|file| file.take(4096).read_to_string(&mut said))
        .is_ok()
        && said.lines().any(|line| line.trim() == "Board-ID: RPI-RP2")
}

/// The mounted drives of the Picos that wait for a program.
pub(super) fn drives() -> Vec<String> {
    mounted()
        .into_iter()
        .filter(|folder| is_drive(folder))
        .map(|folder| folder.to_string_lossy().into_owned())
        .collect()
}

#[cfg(target_os = "linux")]
fn mounted() -> Vec<PathBuf> {
    let table = fs::read_to_string("/proc/mounts").unwrap_or_default();
    table
        .lines()
        .filter_map(|line| {
            let mut words = line.split(' ').skip(1);
            let (folder, kind) = (words.next()?, words.next()?);
            // A space in a folder's name is written as `\040`.
            (kind == "vfat").then(|| PathBuf::from(folder.replace("\\040", " ")))
        })
        .collect()
}

#[cfg(target_os = "macos")]
fn mounted() -> Vec<PathBuf> {
    fs::read_dir("/Volumes")
        .map(|all| all.flatten().map(|entry| entry.path()).collect())
        .unwrap_or_default()
}

#[cfg(target_os = "windows")]
fn mounted() -> Vec<PathBuf> {
    ('D'..='Z')
        .map(|letter| PathBuf::from(format!("{letter}:\\")))
        .collect()
}

/// Copies the program to the drive. The Pico restarts as the last of it arrives,
/// and the drive can go before the system has closed the file.
pub(super) fn copy(drive: &str, file: &[u8]) -> io::Result<()> {
    let folder = Path::new(drive);
    if !is_drive(folder) {
        return Err(io::Error::from(io::ErrorKind::NotFound));
    }
    let mut to = fs::File::create(folder.join("openform.uf2"))?;
    to.write_all(file)?;
    match to.sync_all() {
        Err(error) if is_drive(folder) => Err(error),
        _ => Ok(()),
    }
}

/// Looks at the ports again and again until `found` says something of them.
pub(crate) fn wait<T>(
    most: Duration,
    mut list: impl FnMut() -> Vec<BoardPort>,
    mut found: impl FnMut(&[BoardPort]) -> Option<T>,
) -> Option<T> {
    let begun = Instant::now();
    loop {
        if let Some(it) = found(&list()) {
            return Some(it);
        }
        if begun.elapsed() >= most {
            return None;
        }
        thread::sleep(Duration::from_millis(200));
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn each_block_holds_256_bytes_and_says_where_they_go() {
        let file = uf2(&[7; 300]);
        assert_eq!(file.len(), 1024);
        let word = |at: usize| u32::from_le_bytes(file[at..at + 4].try_into().unwrap());
        assert_eq!((word(0), word(4)), (0x0A32_4655, 0x9E5D_5157));
        assert_eq!(
            (word(512 + 12), word(512 + 20), word(512 + 24)),
            (0x1000_0100, 1, 2)
        );
        assert_eq!((word(28), word(508)), (0xE48B_FF56, 0x0AB1_6F30));
        // The page that is not full is filled up with zeros.
        assert_eq!((file[512 + 32 + 43], file[512 + 32 + 44]), (7, 0));
    }

    #[test]
    fn only_the_drive_of_an_rp2040_takes_a_program() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().to_str().unwrap();
        assert!(copy(path, b"x").is_err());
        fs::write(dir.path().join("INFO_UF2.TXT"), "Board-ID: RP2350\r\n").unwrap();
        assert!(copy(path, b"x").is_err());
        fs::write(dir.path().join("INFO_UF2.TXT"), "Board-ID: RPI-RP2\r\n").unwrap();
        copy(path, b"x").unwrap();
        assert_eq!(fs::read(dir.path().join("openform.uf2")).unwrap(), b"x");
    }
}
