//! What a setup screen shows of each agent program, and what the user chooses there.

use serde::{Deserialize, Serialize};
use ts_rs::TS;

use crate::kinds::AccountStatus;

/// One agent program, as it is now on this computer.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(optional_fields)]
pub struct ConnectionSetup {
    /// The short name, as in `start_session`. One that openform does not know begins
    /// with `other/`.
    pub provider: String,
    pub title: String,
    pub state: ConnectionState,
    /// Whether the user connected it and it worked the last time openform looked. Only
    /// such a program is offered for a new session or used by "Auto".
    #[serde(default)]
    pub connected: bool,
    /// Why it is in this state, in words for the user.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub says: Option<String>,
    /// What openform is doing with it now. It may wait for the user's answer to a
    /// question in openform's own stream.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub busy: Option<ConnectionWork>,
    /// The check that `state` comes from. Show its time with the state: whatever it
    /// found may have changed since. Gone when openform closes, and when the user
    /// chooses something else or signs in or out.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub check: Option<ConnectionCheck>,
    /// Since when openform keeps the user's key for it. Absent when it keeps none. The
    /// key itself is never told to anyone but the program.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional, type = "string")]
    pub key_since: Option<jiff::Timestamp>,
    /// The engines that openform can download that this program needs and that are missing. Show
    /// each with all of its facts beside the button, because the press is the user's yes.
    /// Empty when nothing is missing, or when only the maker's own installer helps.
    #[serde(default)]
    pub gets: Vec<String>,
    pub choice: ConnectionChoice,
    /// The models that the program last listed for this account, and which of them
    /// openform may use. Empty until the program was checked or used.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    #[ts(as = "Option<Vec<ListedModel>>", optional)]
    pub models: Vec<ListedModel>,
    /// What it last reported of its plan since openform started. Absent: not known.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub usage: Option<crate::kinds::UsageReported>,
    pub facts: ConnectionFacts,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
pub enum ConnectionState {
    /// This version of openform cannot start it.
    NotSupported,
    NotInstalled,
    /// The user turned it off, or has not turned it on.
    Off,
    /// It is there. Whether it works is not known.
    NotChecked,
    SignedOut,
    /// It opened a session. Only `check.reply` shows that its AI also answers.
    Ready,
    /// The provider says that the plan has no more use left for now.
    Limited,
    Broken,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
pub enum ConnectionWork {
    Checking,
    SigningIn,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(optional_fields)]
pub struct ConnectionCheck {
    /// When it ended. UTC, as in "2026-12-27T04:00:00Z".
    #[ts(type = "string")]
    pub at: jiff::Timestamp,
    /// Absent when the program does not say.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub version: Option<String>,
    /// Whether openform was tested with that version.
    pub tested: bool,
    pub account: AccountStatus,
    /// What its AI said to the test prompt, when one was sent.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub reply: Option<String>,
}

/// A key that the user typed. Only [`crate::command::Command::KeepKey`] carries one,
/// from the screen to the core. It is never in an answer, an event or an error, and
/// shows nothing when it is printed.
#[derive(Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
pub struct TypedKey(pub String);

impl std::fmt::Debug for TypedKey {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("TypedKey(hidden)")
    }
}

/// Who pays.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
pub enum Pays {
    /// The account that the user is signed in with, and its plan.
    Plan,
    /// The user's own key. The provider charges for each use.
    Key,
}

/// Only the user makes this choice.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(optional_fields)]
pub struct ConnectionChoice {
    pub on: bool,
    /// Absent until the user chose. See `facts.asks_who_pays`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub pays: Option<Pays>,
    /// Whether the user chose their plan in spite of `facts.plan_warning`. Without it
    /// the choice of the plan is refused there.
    #[serde(default)]
    pub accepts_plan_risk: bool,
    /// Whether a crew may use the user's plan, where `facts.crew_warning` is.
    pub crew_on_plan: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
pub struct ListedModel {
    pub id: String,
    pub name: String,
    pub on: bool,
}

/// What the user should know before they connect.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(optional_fields)]
pub struct ConnectionFacts {
    pub needs: String,
    pub costs: String,
    /// Who can see what the user sends.
    pub data: String,
    pub links: Vec<String>,
    /// What an agent can do to the project. Show it beside Start: when openform has
    /// nothing else to warn of, pressing Start is the user's yes and no question comes.
    pub at_start: String,
    /// The day on which openform's makers read those pages, as in "2026-12-27".
    /// Absent: never. Say so on the screen.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub terms_read: Option<String>,
    /// Whether it needs `pays`. OpenCode does not: each of its models has its own.
    pub asks_who_pays: bool,
    /// The risk that the user accepts with `accepts_plan_risk`. Show it before the plan
    /// is chosen. Absent when there is none.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub plan_warning: Option<String>,
    /// Whether `key` can be chosen in this version of openform.
    pub takes_key: bool,
    /// Whether openform keeps that key, with `keep_key`. Else the program has its own
    /// place for it.
    pub keeps_key: bool,
    /// The risk that the user accepts with `crew_on_plan`. Absent when there is none.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub crew_warning: Option<String>,
    /// Whether `sign_in` works for it. Else `sign_in` here says what the user does.
    pub can_sign_in: bool,
    pub sign_in: String,
    /// The same for `sign_out`, with what signing out leaves.
    pub can_sign_out: bool,
    pub sign_out: String,
}
