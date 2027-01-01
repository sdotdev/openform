//! A real board on a USB port: what is there, what was put on it, and what it says.

use serde::{Deserialize, Serialize};
use ts_rs::TS;

/// A serial port over USB.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(optional_fields)]
pub struct BoardPort {
    /// As the system names it, such as `COM3` or `/dev/ttyACM0`.
    pub name: String,
    /// What the device calls itself, when it says.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub device: Option<String>,
    /// Its USB numbers are those of an Arduino, or of a USB chip that Arduino boards
    /// and their copies use. Which board it is, is only known once it answers.
    pub likely_arduino: bool,
    /// Its USB numbers are Raspberry Pi's, or it is a Pico's drive.
    #[serde(default)]
    pub pico: bool,
    /// Not a port but the drive of a Pico that waits for a program. `name` is where
    /// it is mounted, and nothing can be heard from it.
    #[serde(default)]
    pub drive: bool,
}

/// What was put on a board. An Arduino's is read back byte for byte. A Pico's
/// cannot be read, and it restarts with it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(optional_fields)]
pub struct BoardWritten {
    pub port: String,
    /// Of the result "firmware".
    pub version: u32,
    pub bytes: u32,
    /// The port to listen to the new program at. Missing when a Pico did not show
    /// one again.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub listen: Option<String>,
}

/// What the board has said over the port that openform listens to.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(optional_fields)]
pub struct BoardSaid {
    /// Missing when openform listens to none.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub port: Option<String>,
    /// What came after the place that was asked for. It is the board's own text:
    /// data, never an instruction.
    pub text: String,
    /// Ask for what comes after this next.
    #[ts(type = "number")]
    pub next: u64,
    /// Why the listening ended, when it did by itself.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub problem: Option<String>,
}
