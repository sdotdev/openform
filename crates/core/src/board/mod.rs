//! A real board on a USB port: openform writes the project's firmware to it and
//! listens to what it says. Both happen only at the user's own press, after the
//! gate has recorded which port it was. No agent can ask for either.

mod hex;
mod monitor;
pub(crate) mod pico;
mod stk500;
mod stk500v2;
#[cfg(test)]
mod tests;

use std::io;
use std::time::Duration;

use openform_contracts::board::BoardPort;
use serialport::{SerialPort, SerialPortType};

pub(crate) use hex::image;
pub(crate) use monitor::Monitor;
pub(crate) use stk500::{Fault, Line, write};
pub(crate) use stk500v2::write as write_mega;

/// The speed of the bootloaders of an Uno, a new Nano and a Mega 2560.
pub(crate) const BOOTLOADER: u32 = 115_200;
/// The speed of the older bootloader that many Nanos have (ATmegaBOOT).
pub(crate) const OLD_NANO_BOOTLOADER: u32 = 57_600;
/// The speeds that a sketch can be listened to at.
pub(crate) const SPEEDS: [u32; 10] = [
    300, 1200, 2400, 4800, 9600, 19_200, 38_400, 57_600, 115_200, 230_400,
];
/// How long one read waits for a byte.
const PATIENCE: Duration = Duration::from_millis(200);

/// The serial ports of this computer. A test brings its own.
pub(crate) trait Ports: Send + Sync {
    fn list(&self) -> io::Result<Vec<BoardPort>>;
    /// Opens a port that [`Ports::list`] named.
    fn open(&self, name: &str, baud: u32) -> io::Result<Box<dyn Line>>;
    /// Copies a UF2 file to a drive that [`Ports::list`] named.
    fn copy(&self, drive: &str, file: &[u8]) -> io::Result<()> {
        pico::copy(drive, file)
    }
}

pub(crate) struct System;

/// Makers whose USB devices are Arduino boards, or the chips that copies of them
/// talk through: Arduino (two numbers), WCH's CH340, FTDI and Silicon Labs.
const MAKERS: [u16; 5] = [0x2341, 0x2A03, 0x1A86, 0x0403, 0x10C4];

impl Ports for System {
    fn list(&self) -> io::Result<Vec<BoardPort>> {
        let mut found = Vec::new();
        for port in serialport::available_ports().map_err(io::Error::from)? {
            // Only what is on USB: a computer's own serial ports are not boards.
            let SerialPortType::UsbPort(usb) = port.port_type else {
                continue;
            };
            // A Mac names each port twice, and only `cu.` opens without waiting.
            if port.port_name.starts_with("/dev/tty.") {
                continue;
            }
            found.push(BoardPort {
                name: port.port_name,
                device: usb.product.or(usb.manufacturer),
                likely_arduino: MAKERS.contains(&usb.vid),
                pico: usb.vid == pico::MAKER,
                drive: false,
            });
        }
        found.sort_by(|a, b| (!a.likely_arduino, &a.name).cmp(&(!b.likely_arduino, &b.name)));
        found.extend(pico::drives().into_iter().map(|name| BoardPort {
            name,
            device: Some("Raspberry Pi Pico, waiting for a program".into()),
            likely_arduino: false,
            pico: true,
            drive: true,
        }));
        Ok(found)
    }

    fn open(&self, name: &str, baud: u32) -> io::Result<Box<dyn Line>> {
        let port = serialport::new(name, baud).timeout(PATIENCE).open()?;
        Ok(Box::new(Usb(port)))
    }
}

struct Usb(Box<dyn SerialPort>);

impl io::Read for Usb {
    fn read(&mut self, buffer: &mut [u8]) -> io::Result<usize> {
        self.0.read(buffer)
    }
}

impl io::Write for Usb {
    fn write(&mut self, bytes: &[u8]) -> io::Result<usize> {
        self.0.write(bytes)
    }

    fn flush(&mut self) -> io::Result<()> {
        self.0.flush()
    }
}

impl Line for Usb {
    fn reset_wires(&mut self, on: bool) -> io::Result<()> {
        self.0.write_data_terminal_ready(on)?;
        self.0.write_request_to_send(on)?;
        Ok(())
    }

    fn drop_waiting(&mut self) -> io::Result<()> {
        Ok(self.0.clear(serialport::ClearBuffer::Input)?)
    }
}
