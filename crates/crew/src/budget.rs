//! What a run may use, and what it has used so far.
//!
//! openform decides when a prompt starts, not what happens inside it, so a prompt
//! under way can still go over. That is why the most it may cost is set aside
//! first, and why three agents who start together cannot set aside the same money.

use openform_contracts::run::{Budget, Cost, Money, Tokens};
use serde::{Deserialize, Serialize};

use crate::book::{Use, UseState};
use crate::error::CrewError;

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
}

impl Used {
    pub fn count<'a>(uses: impl IntoIterator<Item = &'a Use>) -> Self {
        let mut used = Self::default();
        for one in uses {
            if one.state == UseState::Released {
                continue;
            }
            used.prompts += 1;
            let held = || one.reservation.as_ref().map(|r| r.held.clone());
            match &one.cost {
                Some(Cost::Known { money }) => used.pay(money.clone()),
                Some(Cost::Included) => {}
                Some(Cost::Unknown { .. }) => {
                    used.cost_unknown += 1;
                    held().into_iter().for_each(|m| used.pay(m));
                }
                None => held().into_iter().for_each(|m| used.pay(m)),
            }
            let Tokens { input, output } = one.tokens;
            let counted = match (input, output) {
                (None, None) => one.held_tokens,
                // Half a count is less than was used, so it only raises the other.
                (Some(n), None) | (None, Some(n)) => Some(n.max(one.held_tokens.unwrap_or(0))),
                (Some(i), Some(o)) => Some(i.saturating_add(o)),
            };
            used.tokens = used.tokens.saturating_add(counted.unwrap_or(0));
        }
        used
    }

    fn pay(&mut self, money: Money) {
        match self.money.iter_mut().find(|m| m.currency == money.currency) {
            Some(all) => all.millionths = all.millionths.saturating_add(money.millionths),
            None => self.money.push(money),
        }
    }

    /// What has reached its limit, in words. `whose` is such as "this run".
    pub fn reached(&self, budget: &Budget, whose: &str) -> Option<String> {
        let paid = |currency: &str| {
            let one = self.money.iter().find(|m| m.currency == currency);
            one.map_or(0, |m| m.millionths)
        };
        if budget
            .money
            .as_ref()
            .is_some_and(|m| paid(&m.currency) >= m.millionths)
        {
            Some(format!("the money of {whose}"))
        } else if budget.tokens.is_some_and(|most| self.tokens >= most) {
            Some(format!("the tokens of {whose}"))
        } else if budget.prompts.is_some_and(|most| self.prompts >= most) {
            Some(format!("the prompts of {whose}"))
        } else {
            None
        }
    }

    /// Whether one more prompt fits.
    pub fn allow(
        &self,
        budget: &Budget,
        whose: &str,
        price: &Price,
        tokens: Option<u64>,
    ) -> Result<(), CrewError> {
        if let Some(what) = self.reached(budget, whose) {
            return Err(CrewError::OverBudget(what));
        }
        if let Some(limit) = &budget.money {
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
        if let (Some(limit), Some(tokens)) = (budget.tokens, tokens)
            && self.tokens.saturating_add(tokens) > limit
        {
            return Err(CrewError::OverBudget(format!("the tokens of {whose}")));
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
