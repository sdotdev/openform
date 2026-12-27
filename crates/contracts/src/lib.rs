//! The shapes every part of openform shares.
//!
//! Rust is the source. `ts/generated.ts` is written from these types, and a
//! test fails when the two differ. Run `pnpm contracts` after a change.
//!
//! Nothing here reads files, keeps time or knows about a desktop shell.

pub mod command;
pub mod event;
pub mod id;
pub mod kinds;
pub mod material;
pub mod project;
pub mod record;
pub mod stream;
pub mod typescript;
pub mod value;
