//! openform's engines: the large tools it fetches the first time a project needs
//! one, so that nobody installs anything by hand.
//!
//! This crate puts the question to the gate, and on a yes downloads, checks, unpacks, measures and removes. It starts
//! no program; that goes through the runtime (package 1.3).
//!
//! An engine counts as installed only once its whole download matched the pinned
//! checksum, it unpacked safely with its licence texts, and its folder was moved
//! into place in one step.

mod catalog;
mod download;
mod error;
mod esp32;
mod pico;
mod store;
mod uno;
mod unpack;

pub use catalog::{
    Engine, Format, Keep, Part, Platform, claude_adapter, codex, codex_program, node, opencode,
    opencode_program, ripgrep, speech,
};
pub use download::{Progress, host_of, read};
pub use error::Error;
pub use esp32::{
    ESP32_BOOT_APP, ESP32_COMPILER, ESP32_CORE, ESP32_ESPTOOL, ESP32_GCC_LIBRARIES,
    ESP32_LIBRARIES, ESP32_SDK, ESP32_TOOLCHAIN_LIBRARIES, ESP32_VARIANT, ESP32C3_GCC_LIBRARIES,
    ESP32C3_TOOLCHAIN_LIBRARIES, ESP32C3_VARIANT, esp32, esp32_left_out, esp32c3,
};
pub use pico::{PICO_COMPILER, PICO_CORE, PICO_GCC_LIBRARIES, PICO_TOOLCHAIN_LIBRARIES, pico};
pub use store::{Engines, Installed, download_bytes, hosts, programs};
pub use uno::{
    UNO_COMPILER, UNO_CORE, UNO_LIBRARIES, UNO_MEGA_VARIANT, UNO_NANO_VARIANT, UNO_VARIANT, uno,
};
