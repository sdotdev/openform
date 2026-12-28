//! The scripted stand-in agent: its scripts, and where its program is.
//!
//! It is not an AI. Nothing it says counts as a real reply, and whatever
//! openform records from it must be marked [`SOURCE`].

// A tool for tests, never part of the app, so it does not ask the gate.
#![allow(clippy::disallowed_methods)]

pub mod script;

use std::path::PathBuf;
use std::process::Command;
use std::sync::OnceLock;

use openform_contracts::event::Source;

/// The mark on every event that comes from the fake agent.
pub const SOURCE: Source = Source::Test;

/// How the program names itself in both protocols.
pub const NAME: &str = "openform-fake-agent";

/// Builds the program and says where it is, for the tests of another package.
/// Cargo does not build the programs of a dependency by itself.
pub fn build() -> Result<PathBuf, String> {
    static BUILT: OnceLock<Result<PathBuf, String>> = OnceLock::new();
    BUILT.get_or_init(|| build_now(NAME)).clone()
}

/// The same for the agent that means harm, which plays no scripts. See its file,
/// `src/bin/hostile.rs`.
pub fn build_hostile() -> Result<PathBuf, String> {
    static BUILT: OnceLock<Result<PathBuf, String>> = OnceLock::new();
    BUILT
        .get_or_init(|| build_now("openform-hostile-agent"))
        .clone()
}

fn build_now(name: &str) -> Result<PathBuf, String> {
    let cargo = std::env::var_os("CARGO").unwrap_or_else(|| "cargo".into());
    let done = Command::new(cargo)
        .args(["build", "--quiet", "--locked", "-p", NAME])
        .args(["--message-format", "json"])
        .current_dir(env!("CARGO_MANIFEST_DIR"))
        .output()
        .map_err(|e| format!("could not run cargo: {e}"))?;
    if !done.status.success() {
        return Err(String::from_utf8_lossy(&done.stderr).into_owned());
    }
    String::from_utf8_lossy(&done.stdout)
        .lines()
        .filter_map(|line| serde_json::from_str::<serde_json::Value>(line).ok())
        .filter(|m| m["target"]["name"] == name)
        .find_map(|m| m["executable"].as_str().map(PathBuf::from))
        .ok_or_else(|| "cargo built no program".into())
}
