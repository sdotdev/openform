//! Which models may do which work, what is in the way of one, and what a prompt
//! to it can cost.
//!
//! The user names the models for each kind of work, the first choice first. The
//! others are the stand-ins that they approve in advance. Work goes nowhere else.

use std::fmt;
use std::time::Duration;

use openform_contracts::kinds::{Discipline, ProblemKind};
use openform_contracts::run::{Cost, Money, Paid, Tokens};
use serde::{Deserialize, Serialize};

use crate::budget::Price;

/// How long to wait before asking again, when nobody says when a limit ends.
pub const NO_WORD: Duration = Duration::from_secs(60 * 60);

/// One way to have work done. The same model on a plan and with a paid key are two
/// of them, because a yes to one is no yes to the other.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Model {
    /// The connection's short name, such as "codex" or "opencode".
    pub provider: String,
    /// Absent for whatever the provider picks.
    pub name: Option<String>,
    pub paid: Paid,
}

impl fmt::Display for Model {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{}", self.provider)?;
        if let Some(name) = &self.name {
            write!(f, " ({name})")?;
        }
        f.write_str(match self.paid {
            Paid::Plan => " on your plan",
            Paid::Key => " with a paid key",
        })
    }
}

impl Model {
    /// Limits and keys belong to this, whatever the model.
    pub fn account(&self) -> Account {
        Account {
            provider: self.provider.clone(),
            paid: self.paid,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Account {
    pub provider: String,
    pub paid: Paid,
}

/// The user's choice for one project.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct Approved(pub Vec<Rule>);

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Rule {
    /// Absent for all work that has no rule of its own.
    pub work: Option<Discipline>,
    /// The first choice first. An empty list means that nobody does it.
    pub models: Vec<Model>,
    /// openform orders them for each task, and the user did not. See 0047.
    #[serde(default)]
    pub auto: bool,
}

impl Approved {
    /// The same models for every kind of work.
    pub fn for_all(models: Vec<Model>) -> Self {
        Self(vec![Rule {
            work: None,
            models,
            auto: false,
        }])
    }

    pub fn models(&self, work: Option<Discipline>) -> &[Model] {
        self.rule(work).map_or(&[], |r| &r.models)
    }

    /// The rule that holds for this kind of work.
    pub fn rule(&self, work: Option<Discipline>) -> Option<&Rule> {
        let of = |wanted| self.0.iter().find(|r| r.work == wanted);
        work.and_then(|_| of(work)).or_else(|| of(None))
    }
}

impl Model {
    /// The one that "Auto" keeps for hard work, among those that it may use: Claude
    /// Code's "opus", and Codex's usual model where an everyday one is listed beside it.
    pub fn is_for_hard_work(&self, among: &[Model]) -> bool {
        match self.provider.as_str() {
            "claude" => self.name.as_deref() == Some("opus"),
            "codex" => {
                let named = |m: &Model| m.provider == self.provider && m.name.is_some();
                self.name.is_none() && among.iter().any(named)
            }
            _ => false,
        }
    }
}

/// What a provider said when it took no more work.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Refusal {
    pub why: Refused,
    /// In the provider's words, for the user.
    pub said: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "why", rename_all = "snake_case")]
pub enum Refused {
    /// The limit of a plan or a key is reached.
    Limit {
        /// Absent when the provider does not say.
        resets: Option<jiff::Timestamp>,
    },
    /// Only the program's log tells of a limit, so it may be none. It can move work to
    /// another plan, and never to a paid key.
    LogSays {
        /// An hour ahead at the most.
        resets: Option<jiff::Timestamp>,
    },
    /// The key is wrong or was withdrawn, or nobody is signed in.
    Key,
}

impl Refused {
    pub fn kind(self) -> ProblemKind {
        match self {
            Self::Limit { .. } | Self::LogSays { .. } => ProblemKind::UsageLimit,
            Self::Key => ProblemKind::SignInNeeded,
        }
    }
}

/// openform's notes on one account, for every project.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct AccountRow {
    pub account: Account,
    pub refused: Option<Since>,
    pub usage: Option<Usage>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Since {
    pub refusal: Refusal,
    pub since: jiff::Timestamp,
}

/// Why a model does nothing now, and until when if that is known.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Wait {
    pub why: String,
    /// When openform goes on by itself. Absent when the user has to do something.
    pub until: Option<jiff::Timestamp>,
    /// Whether the provider named that time. If not, openform only tries again then.
    pub promised: bool,
    /// A paid key that could do the work, if the user says that the limit is real. See
    /// [`crate::Crew::limit_is_real`].
    pub ask: Option<Model>,
}

impl AccountRow {
    pub fn new(account: Account) -> Self {
        Self {
            account,
            refused: None,
            usage: None,
        }
    }

    /// Whether only a log says that this account takes no work.
    pub fn guessed(&self) -> bool {
        let why = self.refused.as_ref().map(|r| r.refusal.why);
        matches!(why, Some(Refused::LogSays { .. }))
    }

    /// What is in the way now, if anything is.
    pub fn wait(&self, now: jiff::Timestamp) -> Option<Wait> {
        let standing = self.refused.as_ref()?;
        let provider = &self.account.provider;
        match standing.refusal.why {
            Refused::Key => Some(Wait {
                why: format!("{provider} did not accept the key or the sign-in."),
                until: None,
                promised: false,
                ask: None,
            }),
            Refused::Limit { resets } | Refused::LogSays { resets } => {
                // A time that had passed already when it was named says nothing.
                let named = resets.filter(|at| *at > standing.since);
                let until = named.unwrap_or_else(|| after(standing.since, NO_WORD));
                let sure = !self.guessed();
                (until > now).then(|| Wait {
                    why: if sure {
                        format!("{provider} has reached its usage limit.")
                    } else {
                        format!("The log of {provider} says that it has reached its usage limit.")
                    },
                    until: Some(until),
                    promised: sure && named.is_some(),
                    ask: None,
                })
            }
        }
    }
}

pub fn after(from: jiff::Timestamp, wait: Duration) -> jiff::Timestamp {
    from.checked_add(wait).unwrap_or(jiff::Timestamp::MAX)
}

/// How much of a plan is used, only as the provider reported it.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Usage {
    pub windows: Vec<Window>,
    pub at: jiff::Timestamp,
}

/// Such as five hours, or a week.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Window {
    pub name: String,
    /// Absent means unknown, and is shown so.
    pub used_percent: Option<f64>,
    pub resets: Option<jiff::Timestamp>,
}

impl Usage {
    /// What it still says at a later time. After a reset, an older number is wrong.
    pub fn seen_at(&self, now: jiff::Timestamp) -> Self {
        let mut usage = self.clone();
        for window in &mut usage.windows {
            let over = window.resets.is_some_and(|at| at <= now);
            window.used_percent = window
                .used_percent
                .filter(|p| p.is_finite() && *p >= 0.0 && !over);
            window.resets = window.resets.filter(|_| !over);
        }
        usage
    }
}

/// What a paid key costs, from the provider's price list or from the user.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "per", rename_all = "snake_case")]
pub enum Rate {
    /// In millionths of the currency for each million tokens.
    Tokens {
        currency: String,
        input: u64,
        output: u64,
    },
    /// The user says what one prompt may cost at the most.
    Prompt { at_most: Money },
}

/// The most that one prompt can take, with every request that it leads to.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct Most {
    pub input: Option<u64>,
    pub output: Option<u64>,
}

impl Most {
    pub fn tokens(self) -> Option<u64> {
        Some(self.input?.saturating_add(self.output?))
    }
}

impl Rate {
    fn at_most(&self, most: Most) -> Option<Money> {
        match self {
            Self::Prompt { at_most } => Some(at_most.clone()),
            Self::Tokens {
                currency,
                input,
                output,
            } => {
                let part = |tokens: u64, price: u64| u128::from(tokens) * u128::from(price);
                let all = part(most.input?, *input).saturating_add(part(most.output?, *output));
                Some(Money {
                    // Rounded up, because it is the most that it can be.
                    millionths: u64::try_from(all.div_ceil(1_000_000)).unwrap_or(u64::MAX),
                    currency: currency.clone(),
                })
            }
        }
    }

    fn is_free(&self) -> bool {
        match self {
            Self::Tokens { input, output, .. } => *input == 0 && *output == 0,
            Self::Prompt { at_most } => at_most.millionths == 0,
        }
    }
}

pub fn price(model: &Model, rate: Option<&Rate>, most: Most) -> Price {
    match model.paid {
        Paid::Plan => Price::Included,
        Paid::Key => rate
            .and_then(|r| r.at_most(most))
            .map_or(Price::Unknown, |money| Price::AtMost { money }),
    }
}

/// A report that cannot be right is a cost that nobody knows, and never nothing.
pub fn believed(cost: Cost, model: &Model, rate: Option<&Rate>, tokens: &Tokens) -> Cost {
    let unknown = |reason: &str| Cost::Unknown {
        reason: reason.into(),
    };
    match (model.paid, &cost) {
        // Nobody reports a price for what has none.
        (Paid::Plan, Cost::Unknown { .. }) => Cost::Included,
        (Paid::Key, Cost::Included) => {
            unknown("The provider reported no cost for a prompt on a paid key.")
        }
        (Paid::Key, Cost::Known { money })
            if money.millionths == 0
                && !rate.is_some_and(Rate::is_free)
                && *tokens
                    != (Tokens {
                        input: Some(0),
                        output: Some(0),
                    }) =>
        {
            unknown("The provider reported a cost of nothing for a prompt on a paid key.")
        }
        _ => cost,
    }
}

/// Which of two reports on the same prompt counts. One without a cost never replaces
/// one with a cost, and of two costs the higher counts.
pub fn more(before: Cost, now: Cost) -> Cost {
    match (&before, &now) {
        (Cost::Known { money: a }, Cost::Known { money: b })
            if a.currency == b.currency && a.millionths > b.millionths =>
        {
            before
        }
        (_, Cost::Known { .. }) => now,
        (Cost::Known { .. }, _) => before,
        _ => now,
    }
}

/// Finds a usage limit in what a program wrote to its log, for one that says
/// nothing about it to openform. Pass only what it wrote since the prompt began.
///
/// Logs also hold healthy reports on limits, and text of the project. So only an
/// error counts, and only when nothing but errors and new tries came after it. The
/// lines that belong to an error, such as where in the program it was, change nothing.
pub fn limit_in_log(log: &str, now: jiff::Timestamp) -> Option<Refusal> {
    let mut found = None;
    for line in log.lines() {
        let lower = line.to_lowercase();
        let error = is_error(&lower);
        if error && names_a_limit(&lower) {
            found = Some((line, lower));
        } else if !error && !belongs_to_an_error(&lower) && !lower.contains("retrying") {
            found = None;
        }
    }
    let (line, lower) = found?;
    let latest = after(now, NO_WORD);
    Some(Refusal {
        why: Refused::LogSays {
            resets: reset_in(&lower, now).map(|at| at.min(latest)),
        },
        said: line.trim().chars().take(300).collect(),
    })
}

fn words(line: &str) -> impl Iterator<Item = &str> {
    line.split(|c: char| !(c.is_ascii_alphanumeric() || c == '_'))
}

/// Nothing, or a line that goes on from the one before it.
fn belongs_to_an_error(line: &str) -> bool {
    line.trim().is_empty()
        || line.starts_with([' ', '\t', '}'])
        || ["at ", "stack", "caused by", "note:"]
            .iter()
            .any(|start| line.starts_with(start))
}

/// By the first word that names a level.
fn is_error(line: &str) -> bool {
    words(line)
        .find_map(|word| match word {
            "error" | "fatal" | "critical" => Some(true),
            "trace" | "debug" | "info" | "notice" | "warn" | "warning" => Some(false),
            _ => None,
        })
        .unwrap_or(false)
}

fn names_a_limit(line: &str) -> bool {
    words(line).any(|word| matches!(word, "usage_limit_reached" | "insufficient_quota"))
        || line.match_indices("429").any(|(at, _)| {
            let (before, rest) = (&line[..at], &line[at + 3..]);
            let inside = |c: char| c.is_ascii_alphanumeric() || "_-.,".contains(c);
            // Not a part of a time, of another number, or of the place in a file.
            let place = |text: &str| {
                text.strip_suffix(':')
                    .is_some_and(|t| t.ends_with(|c: char| c.is_ascii_alphanumeric()))
            };
            let mut next = rest.chars();
            let goes_on = match next.next() {
                Some('.' | ',' | ':') => next.next().is_some_and(|c| c.is_ascii_digit()),
                Some(c) => c.is_ascii_alphanumeric() || c == '_' || c == '-',
                None => false,
            };
            !before.ends_with(inside) && !place(before) && !goes_on && is_status(before, rest)
        })
}

/// Whether a number is what a server answered, by the words around it. "took 429 ms" is
/// something else.
fn is_status(before: &str, rest: &str) -> bool {
    let mut after = words(rest).filter(|w| !w.is_empty());
    if matches!(after.next(), Some("too" | "rate" | "quota")) {
        return true;
    }
    // After a comma it is one of several values, as in `equal(status, 429)`.
    let last = before.rsplit(',').next().unwrap_or(before);
    let word = words(last)
        .filter(|w| w.contains(|c: char| c.is_ascii_alphabetic()))
        .last();
    matches!(
        word,
        Some(
            "http"
                | "https"
                | "status"
                | "status_code"
                | "statuscode"
                | "code"
                | "error"
                | "fatal"
                | "critical"
        )
    )
}

fn reset_in(line: &str, now: jiff::Timestamp) -> Option<jiff::Timestamp> {
    // The number that comes straight after a name, past quotes, colons and so on.
    let number = |name: &str| -> Option<i64> {
        let rest = &line[line.find(name)? + name.len()..];
        let start = rest.find(|c: char| c.is_ascii_digit())?;
        if !rest[..start].chars().all(|c| "\"': =".contains(c)) {
            return None;
        }
        let digits = &rest[start..];
        let end = digits.find(|c: char| !c.is_ascii_digit());
        digits[..end.unwrap_or(digits.len())].parse().ok()
    };
    let in_seconds = ["resets_in_seconds", "retry-after", "retry_after"]
        .into_iter()
        .find_map(number)
        .and_then(|s| u64::try_from(s).ok())
        .map(|s| after(now, Duration::from_secs(s)));
    in_seconds.or_else(|| {
        let at = number("resets_at").or_else(|| number("resetsat"))?;
        jiff::Timestamp::from_second(at).ok()
    })
}

/// Such as "0.25 USD".
pub fn in_words(money: &Money) -> String {
    let (whole, part) = (money.millionths / 1_000_000, money.millionths % 1_000_000);
    let part = format!("{part:06}");
    let part = part.trim_end_matches('0');
    format!("{whole}.{part:0<2} {}", money.currency)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_codex_model_is_for_hard_work_only_beside_an_everyday_one() {
        let codex = |name: Option<&str>| Model {
            provider: "codex".into(),
            name: name.map(Into::into),
            paid: Paid::Plan,
        };
        let both = [codex(Some("gpt-6.2-sol")), codex(None)];
        assert!(both[1].is_for_hard_work(&both));
        assert!(!both[0].is_for_hard_work(&both));
        assert!(!codex(None).is_for_hard_work(&[codex(None)]));
    }
}
