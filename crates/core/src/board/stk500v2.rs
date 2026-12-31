//! Writes a program to an Arduino Mega 2560 through the bootloader that it comes
//! with (stk500boot), which speaks Atmel's STK500 version 2 protocol (AVR068) at
//! 115,200 baud. Each message is framed, numbered and checksummed.
//!
//! The bootloader erases one page at each write, counting from the start, so the
//! pages are written whole and in order from address 0.

use std::io;

use super::stk500::{Fault, Line, restart};

const SIGN_ON: u8 = 0x01;
const LOAD_ADDRESS: u8 = 0x06;
const ENTER_PROGRAMMING: u8 = 0x10;
const LEAVE_PROGRAMMING: u8 = 0x11;
const PROGRAM_FLASH: u8 = 0x13;
const READ_FLASH: u8 = 0x14;
const READ_SIGNATURE: u8 = 0x1B;
const START: u8 = 0x1B;
const TOKEN: u8 = 0x0E;
const OK: u8 = 0x00;
/// What an ATmega2560 says it is.
const CHIP: [u8; 3] = [0x1E, 0x98, 0x01];
/// The bytes of one page of its flash.
const PAGE: usize = 256;
/// How often the bootloader is asked whether it is there.
const TRIES: usize = 8;

/// Restarts the board, writes `image` from address 0, reads it back, and starts it.
/// Nothing is written unless the chip says that it is an ATmega2560.
pub(crate) fn write(line: &mut dyn Line, image: &[u8]) -> Result<(), Fault> {
    restart(line).map_err(|_| Fault::Silent)?;
    let mut board = Talk { line, number: 0 };
    if !(0..TRIES).any(|_| {
        // What the old program was still sending would be taken for an answer.
        let _ = board.line.drop_waiting();
        board.ask(&[SIGN_ON]).is_ok()
    }) {
        return Err(Fault::Silent);
    }
    let mut chip = [0; 3];
    for (index, byte) in (0u8..).zip(chip.iter_mut()) {
        let answer = board.ask(&[READ_SIGNATURE, 0, 0, 0, index, 0]);
        *byte = *answer
            .map_err(|_| Fault::Silent)?
            .first()
            .ok_or(Fault::Silent)?;
    }
    if chip != CHIP {
        return Err(Fault::OtherChip);
    }
    let broke = |_| Fault::Broke;
    board
        .ask(&[
            ENTER_PROGRAMMING,
            200,
            100,
            25,
            32,
            0,
            0x53,
            3,
            0xAC,
            0x53,
            0,
            0,
        ])
        .map_err(broke)?;
    let pages = || {
        image.chunks(PAGE).map(|part| {
            let mut page = [0xFF; PAGE];
            page[..part.len()].copy_from_slice(part);
            page
        })
    };
    let [high, low] = (PAGE as u16).to_be_bytes();
    // The address counts words, and moves on by itself after each page.
    board.ask(&[LOAD_ADDRESS, 0, 0, 0, 0]).map_err(broke)?;
    for page in pages() {
        let mut asked = vec![PROGRAM_FLASH, high, low, 0xC1, 10, 0x40, 0x4C, 0x20, 0, 0];
        asked.extend_from_slice(&page);
        board.ask(&asked).map_err(broke)?;
    }
    board.ask(&[LOAD_ADDRESS, 0, 0, 0, 0]).map_err(broke)?;
    for page in pages() {
        let read = board.ask(&[READ_FLASH, high, low, 0x20]).map_err(broke)?;
        if read.get(..PAGE) != Some(&page[..]) {
            return Err(Fault::Differs);
        }
    }
    // The program starts by itself after this. It is already on the board, so a
    // lost answer changes nothing.
    let _ = board.ask(&[LEAVE_PROGRAMMING, 1, 1]);
    Ok(())
}

struct Talk<'a> {
    line: &'a mut dyn Line,
    number: u8,
}

impl Talk<'_> {
    /// Sends one message and reads its answer, without the command and status.
    fn ask(&mut self, body: &[u8]) -> io::Result<Vec<u8>> {
        self.number = self.number.wrapping_add(1);
        self.line.write_all(&frame(self.number, body))?;
        self.line.flush()?;
        let bad = || io::Error::from(io::ErrorKind::InvalidData);
        let mut head = [0; 5];
        self.line.read_exact(&mut head)?;
        let [start, number, high, low, token] = head;
        if start != START || number != self.number || token != TOKEN {
            return Err(bad());
        }
        let length = usize::from(u16::from_be_bytes([high, low]));
        // The longest answer is a page with its command and two statuses.
        if !(2..=PAGE + 3).contains(&length) {
            return Err(bad());
        }
        let mut rest = vec![0; length + 1];
        self.line.read_exact(&mut rest)?;
        let sum = head.iter().chain(&rest).fold(0, |all, byte| all ^ byte);
        if sum != 0 || rest[0] != body[0] || rest[1] != OK {
            return Err(bad());
        }
        rest.truncate(length);
        Ok(rest.split_off(2))
    }
}

/// A message as it goes on the wire, ending in the XOR of all before it.
pub(super) fn frame(number: u8, body: &[u8]) -> Vec<u8> {
    let [high, low] = u16::try_from(body.len()).unwrap_or(u16::MAX).to_be_bytes();
    let mut all = vec![START, number, high, low, TOKEN];
    all.extend_from_slice(body);
    all.push(all.iter().fold(0, |sum, byte| sum ^ byte));
    all
}
