//! What a run may use, and what it has used so far.
//!
//! openform decides when a prompt starts, not what happens inside it, so a prompt
//! under way can still go over. That is why the most it may cost is set aside
//! first, and why three agents who start together cannot set aside the same money.

use openform_contracts::run::{Budget, Cost, Money, Tokens};
use serde::{Deserialize, Serialize};

use crate::book::{Use, UseState};
use crate::error::CrewError;
use crate::models::in_words;

/// What a prompt may cost at the most, said before it leaves.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "price", rename_all = "snake_case")]
pub enum Price {
    AtMost {
        money: Money,
    },
    /// Paid for by a plan with no price for each use.
    Included,
    /// Never allowed where there is a limit on money.
    Unknown,
}

/// A limit for each day, over every project.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Day {
    pub budget: Budget,
    /// When the user's day began.
    pub began: jiff::Timestamp,
}

/// What was used, with everything unknown counted at the most it may be.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
pub struct Used {
    /// In each currency by itself, because two are never added.
    pub money: Vec<Money>,
    pub tokens: u64,
    pub prompts: u32,
    /// Prompts whose cost nobody reported.
    pub cost_unknown: u32,
    /// Those of them that nothing was set aside for. No sum of money holds them.
    pub unpriced: u32,
    /// Prompts whose tokens nobody counted, and that none were set aside for.
    pub uncounted: u32,
}

/// The sums, counted in two ways.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Sums {
    /// With what prompts under way have set aside. This decides what may start.
    pub all: Used,
    /// Only what was reported so far, and the most for what will never be. This
    /// decides what must stop.
    pub reported: Used,
}

impl Sums {
    /// Whether one more prompt fits.
    pub fn allow(
        &self,
        budget: &Budget,
        whose: &str,
        price: &Price,
        tokens: Option<u64>,
    ) -> Result<(), CrewError> {
        match self.all.allow(budget, whose, price, tokens) {
            // Prompts under way may give some of it back.
            Err(CrewError::OverBudget(what)) if self.only_set_aside(budget, price, tokens) => {
                Err(CrewError::NotNow(format!(
                    "Prompts under way have set aside the rest of {what}."
                )))
            }
            allowed => allowed,
        }
    }

    /// Whether one more prompt would fit but for what others have set aside.
    pub fn only_set_aside(&self, budget: &Budget, price: &Price, tokens: Option<u64>) -> bool {
        matches!(
            self.all.allow(budget, "", price, tokens),
            Err(CrewError::OverBudget(_))
        ) && self.reported.allow(budget, "", price, tokens).is_ok()
    }
}

/// More than any prompt can use, and so little that no sum of them overflows.
const MOST: u64 = 1 << 44;

/// A limit that was reached.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Reached {
    /// Such as "the money of this run".
    pub what: String,
    /// How far above the limit it went, if it did.
    pub over: Option<Money>,
}

impl std::fmt::Display for Reached {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match &self.over {
            Some(over) => write!(
                f,
                "It went over the limit for {} by {}.",
                self.what,
                in_words(over)
            ),
            None => write!(f, "It reached the limit for {}.", self.what),
        }
    }
}

impl Used {
    /// What one prompt uses, with what it has set aside or without.
    pub fn of(one: &Use, set_aside: bool) -> Self {
        let mut used = Self::default();
        if one.state == UseState::Released {
            return used;
        }
        used.prompts = 1;
        let under_way = one.state == UseState::Held;
        let holds = set_aside || !under_way;
        match &one.cost {
            Some(Cost::Known { money }) => used.pay(money),
            Some(Cost::Included) => one.so_far.iter().for_each(|m| used.pay(m)),
            Some(Cost::Unknown { .. }) | None => {
                used.cost_unknown = u32::from(!under_way);
                used.unpriced = u32::from(holds && one.reservation.is_none());
                one.at_least(holds).iter().for_each(|m| used.pay(m));
            }
        }
        let held = one.held_tokens.filter(|_| holds);
        let Tokens { input, output } = one.tokens;
        used.tokens = match (input, output) {
            (Some(i), Some(o)) if !under_way => i.saturating_add(o),
            // Half a count, or one so far, is less than all of it.
            (i, o) => {
                used.uncounted = u32::from(holds && held.is_none());
                let so_far = i.unwrap_or(0).saturating_add(o.unwrap_or(0));
                so_far.max(held.unwrap_or(0))
            }
        }
        .min(MOST);
        for money in &mut used.money {
            money.millionths = money.millionths.min(MOST);
        }
        used
    }

    pub fn add(&mut self, more: &Self) {
        more.money.iter().for_each(|m| self.pay(m));
        self.tokens = self.tokens.saturating_add(more.tokens);
        self.prompts += more.prompts;
        self.cost_unknown += more.cost_unknown;
        self.unpriced += more.unpriced;
        self.uncounted += more.uncounted;
    }

    fn pay(&mut self, money: &Money) {
        match self.money.iter_mut().find(|m| m.currency == money.currency) {
            Some(all) => all.millionths = all.millionths.saturating_add(money.millionths),
            None => self.money.push(money.clone()),
        }
    }

    /// The money above a limit.
    pub fn over(&self, budget: &Budget) -> Option<Money> {
        let limit = budget.money.as_ref()?;
        let paid = self.paid(&limit.currency);
        (paid > limit.millionths).then(|| Money {
            millionths: paid - limit.millionths,
            currency: limit.currency.clone(),
        })
    }

    fn paid(&self, currency: &str) -> u64 {
        let one = self.money.iter().find(|m| m.currency == currency);
        one.map_or(0, |m| m.millionths)
    }

    /// What has reached its limit. `whose` is such as "this run".
    pub fn reached(&self, budget: &Budget, whose: &str) -> Option<Reached> {
        let limit = |what: &str| {
            Some(Reached {
                what: format!("the {what} of {whose}"),
                over: None,
            })
        };
        if budget
            .money
            .as_ref()
            .is_some_and(|m| self.paid(&m.currency) >= m.millionths)
        {
            Some(Reached {
                what: format!("the money of {whose}"),
                over: self.over(budget),
            })
        } else if budget.tokens.is_some_and(|most| self.tokens >= most) {
            limit("tokens")
        } else if budget.prompts.is_some_and(|most| self.prompts >= most) {
            limit("prompts")
        } else {
            None
        }
    }

    /// Whether one more prompt fits.
    fn allow(
        &self,
        budget: &Budget,
        whose: &str,
        price: &Price,
        tokens: Option<u64>,
    ) -> Result<(), CrewError> {
        if let Some(what) = self.reached(budget, whose) {
            return Err(CrewError::OverBudget(what.what));
        }
        if let Some(limit) = &budget.money {
            if self.unpriced > 0 {
                return Err(CrewError::NotNow(format!(
                    "{whose} has a limit on money, and nobody knows what {} of its prompts cost",
                    self.unpriced
                )));
            }
            // Money in another currency cannot be held against this limit.
            if self.money.iter().any(|m| m.currency != limit.currency) {
                return Err(CrewError::NotNow(format!(
                    "{whose} has a limit in {}, and some of it was paid in another currency",
                    limit.currency
                )));
            }
            let so_far = self.money.first().map_or(0, |m| m.millionths);
            match price {
                Price::AtMost { money } if money.currency != limit.currency => {
                    return Err(CrewError::NotNow(format!(
                        "{whose} has a limit in {}, and this prompt costs {}",
                        limit.currency, money.currency
                    )));
                }
                Price::AtMost { money }
                    if so_far.saturating_add(money.millionths) > limit.millionths =>
                {
                    return Err(CrewError::OverBudget(format!("the money of {whose}")));
                }
                Price::AtMost { .. } | Price::Included => {}
                Price::Unknown => {
                    return Err(CrewError::NotNow(format!(
                        "{whose} has a limit on money, and nobody knows what this prompt can cost"
                    )));
                }
            }
        }
        if let Some(limit) = budget.tokens {
            if self.uncounted > 0 {
                return Err(CrewError::NotNow(format!(
                    "{whose} has a limit on tokens, and nobody counted those of {} of its prompts",
                    self.uncounted
                )));
            }
            let Some(tokens) = tokens else {
                return Err(CrewError::NotNow(format!(
                    "{whose} has a limit on tokens, and nobody knows how many this prompt can take"
                )));
            };
            if self.tokens.saturating_add(tokens) > limit {
                return Err(CrewError::OverBudget(format!("the tokens of {whose}")));
            }
        }
        Ok(())
    }
}

/// The cost of several prompts together. One that is unknown makes all of it so.
pub fn total(uses: &[Use]) -> (Cost, Tokens) {
    let real: Vec<&Use> = uses
        .iter()
        .filter(|u| u.state != UseState::Released)
        .collect();
    let mut money: Option<Money> = None;
    let mut cost = None;
    for one in &real {
        match &one.cost {
            Some(Cost::Included) => {}
            Some(Cost::Known { money: more }) => match &mut money {
                Some(all) if all.currency != more.currency => {
                    cost = Some("It was paid in more than one currency.".to_owned());
                }
                Some(all) => all.millionths = all.millionths.saturating_add(more.millionths),
                None => money = Some(more.clone()),
            },
            Some(Cost::Unknown { reason }) => cost = Some(reason.clone()),
            None => cost = Some("The last prompt did not finish.".into()),
        }
    }
    let cost = match (cost, money, real.is_empty()) {
        (Some(reason), ..) => Cost::Unknown { reason },
        (None, Some(money), _) => Cost::Known { money },
        (None, None, false) => Cost::Included,
        (None, None, true) => Cost::Unknown {
            reason: "No prompt was sent.".into(),
        },
    };
    let sum = |pick: fn(&Tokens) -> Option<u64>| {
        let all = real.iter().map(|u| pick(&u.tokens));
        // A count that is missing once is missing from the sum too.
        (!real.is_empty())
            .then(|| all.sum::<Option<u64>>())
            .flatten()
    };
    let tokens = Tokens {
        input: sum(|t| t.input),
        output: sum(|t| t.output),
    };
    (cost, tokens)
}
