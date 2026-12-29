//! The shapes every part of openform shares.
//!
//! Rust is the source. `ts/generated.ts` is written from these types, and a
//! test fails when the two differ. Run `pnpm contracts` after a change.
//!
//! Nothing here reads files, keeps time or knows about a desktop shell.

pub mod agent_list;
pub mod artifact;
pub mod assembly;
pub mod board;
pub mod brand;
pub mod browse;
pub mod buying;
pub mod command;
pub mod connection;
pub mod engine;
pub mod event;
pub mod firmware;
pub mod git;
pub mod guide;
pub mod id;
pub mod kinds;
pub mod material;
pub mod obeyed;
pub mod path;
pub mod preview;
pub mod project;
pub mod record;
pub mod run;
pub mod show;
pub mod simulation;
pub mod skill;
pub mod stream;
pub mod typescript;
pub mod value;
