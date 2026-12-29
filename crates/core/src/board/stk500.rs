//! Writes a program to an Arduino Uno through the bootloader that it comes with
//! (Optiboot), which speaks a small part of Atmel's STK500 version 1 protocol at
//! 115,200 baud. A Nano's is the same, or the older ATmegaBOOT at 57,600.
//! openform does this itself, so it needs no further program.
//!
//! The bootloader writes only the program's part of the flash: it cannot change
//! itself or the chip's fuses, so a write that fails can always be done again.

use std::io::{self, Read, Write};
use std::thread;
use std::time::Duration;

/// A serial line to a board, which can restart the board.
pub(crate) trait Line: Read + Write + Send {
    /// Sets the DTR and RTS wires. On an Arduino, turning them on restarts the chip.
    fn reset_wires(&mut self, on: bool) -> io::Result<()>;
    /// Drops what has arrived and was not read.
    fn drop_waiting(&mut self) -> io::Result<()>;
}

const GET_SYNC: u8 = 0x30;
const ENTER_PROGRAMMING: u8 = 0x50;
const LEAVE_PROGRAMMING: u8 = 0x51;
const LOAD_ADDRESS: u8 = 0x55;
const WRITE_PAGE: u8 = 0x64;
const READ_PAGE: u8 = 0x74;
const READ_SIGNATURE: u8 = 0x75;
/// Ends each thing that is asked.
const END: u8 = 0x20;
/// Starts and ends each answer.
const IN_SYNC: u8 = 0x14;
const OK: u8 = 0x10;
const FLASH: u8 = b'F';
/// What an ATmega328P and the ATmega328PB of some copies say they are.
const CHIPS: [[u8; 3]; 2] = [[0x1E, 0x95, 0x0F], [0x1E, 0x95, 0x16]];
/// The most bytes of one page of flash.
const PAGE: usize = 128;
/// How often the bootloader is asked whether it is there. It waits about a second.
const TRIES: usize = 8;

#[derive(Debug, thiserror::Error)]
pub(crate) enum Fault {
    #[error("The board did not answer as an Arduino does.")]
    Silent,
    #[error("The board has another chip than the design's board, so nothing was written to it.")]
    OtherChip,
    #[error("The board stopped answering while the program was written.")]
    Broke,
    #[error("What was read back from the board is not what was written.")]
    Differs,
}

/// Restarts the board, writes `image` from address 0, reads it back, and starts it.
/// Nothing is written unless the chip says that it is an Uno's.
pub(crate) fn write(line: &mut dyn Line, image: &[u8]) -> Result<(), Fault> {
    restart(line).map_err(|_| Fault::Silent)?;
    if !(0..TRIES).any(|_| synced(line)) {
        return Err(Fault::Silent);
    }
    let chip = ask(line, &[READ_SIGNATURE], 3).map_err(|_| Fault::Silent)?;
    if !CHIPS.iter().any(|known| chip == known) {
        return Err(Fault::OtherChip);
    }
    ask(line, &[ENTER_PROGRAMMING], 0).map_err(|_| Fault::Broke)?;
    for (number, page) in image.chunks(PAGE).enumerate() {
        load(line, number * PAGE)?;
        let mut asked = vec![WRITE_PAGE, 0, length(page), FLASH];
        asked.extend_from_slice(page);
        ask(line, &asked, 0).map_err(|_| Fault::Broke)?;
    }
    for (number, page) in image.chunks(PAGE).enumerate() {
        load(line, number * PAGE)?;
        let asked = [READ_PAGE, 0, length(page), FLASH];
        if ask(line, &asked, page.len()).map_err(|_| Fault::Broke)? != page {
            return Err(Fault::Differs);
        }
    }
    // The program starts by itself after this. It is already on the board, so a
    // lost answer changes nothing.
    let _ = ask(line, &[LEAVE_PROGRAMMING], 0);
    Ok(())
}

fn length(page: &[u8]) -> u8 {
    u8::try_from(page.len()).unwrap_or(u8::MAX)
}

pub(super) fn restart(line: &mut dyn Line) -> io::Result<()> {
    line.reset_wires(false)?;
    thread::sleep(Duration::from_millis(250));
    line.reset_wires(true)?;
    thread::sleep(Duration::from_millis(50));
    line.drop_waiting()
}

fn synced(line: &mut dyn Line) -> bool {
    // What the old program was still sending would be taken for an answer.
    let _ = line.drop_waiting();
    ask(line, &[GET_SYNC], 0).is_ok()
}

/// The chip counts its flash in words of two bytes.
fn load(line: &mut dyn Line, at: usize) -> Result<(), Fault> {
    let [low, high] = u16::try_from(at / 2)
        .map_err(|_| Fault::Broke)?
        .to_le_bytes();
    ask(line, &[LOAD_ADDRESS, low, high], 0)
        .map(drop)
        .map_err(|_| Fault::Broke)
}

/// Sends one thing and reads its answer of `length` bytes.
fn ask(line: &mut dyn Line, asked: &[u8], length: usize) -> io::Result<Vec<u8>> {
    let mut all = asked.to_vec();
    all.push(END);
    line.write_all(&all)?;
    line.flush()?;
    let mut answer = vec![0; length + 2];
    line.read_exact(&mut answer)?;
    if answer.first() != Some(&IN_SYNC) || answer.last() != Some(&OK) {
        return Err(io::Error::from(io::ErrorKind::InvalidData));
    }
    Ok(answer[1..=length].to_vec())
}
