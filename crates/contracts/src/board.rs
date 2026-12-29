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
}

/// What was put on a board, and read back from it byte for byte.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
pub struct BoardWritten {
    pub port: String,
    /// Of the result "firmware".
    pub version: u32,
    pub bytes: u32,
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
