//! Runs a crew of agents: who does which task, in which copy of the project, at
//! what cost, and how the work comes back.
//!
//! It decides and remembers. It starts no program and talks to no model: whoever
//! uses it does that, and says what happened. The time is passed in as well, so a
//! test can let two hours go by at once. See `docs/decisions/0012-work-copies.md`.
//!
//! [`Runner`] carries out what is decided, with programs that come from outside. See
//! `docs/decisions/0023-carrying-out-a-run.md`.

mod book;
mod budget;
mod choice;
mod crew;
mod decide;
mod disk;
mod drive;
mod error;
mod fit;
mod git;
mod graph;
mod live;
mod merge;
mod models;
mod propose;
mod records;
mod room;
mod runner;
mod runs;
#[cfg(test)]
// Only for tests, which start git and this test program itself.
#[allow(clippy::disallowed_methods)]
mod tests;
mod text;
mod tree;
mod work;

pub use book::{Agreed, AttemptRow, CheckResult, Limits, Passed, RunRow};
pub use budget::{Day, Price, Reached, Used};
pub use choice::{Doing, Next, Silent, Spending, Standing};
pub use crew::{
    Allowed, Begun, Choice, Crew, Cut, EndNow, Events, Plan, Ready, Recovered, Waiting,
};
pub use drive::{Do, Drive, News, Step, Turn};
pub use error::CrewError;
pub use live::join;
pub use merge::Answer;
pub use models::{
    Account, Approved, Model, Most, Rate, Refusal, Refused, Rule, Usage, Wait, Window, limit_in_log,
};
pub use openform_core::leave_out::{LeftOut, Why};
// The same words on the screen and here.
pub use openform_contracts::run::{Paid, RunState};
pub use room::memory_free;
pub use runner::{Around, Command, Heard, Pays, Program, Programs, Runner, Seat};
pub use runs::{Openform, Runs};
pub use work::{Fits, HandedIn, Obeyed, Outcome, Prepared, ToCheck, Wanted};
