//! What it costs to make many to sell (4.9). openform adds it up from offers and
//! from what the user says, and estimates nothing: what nobody has said is named
//! as missing, and every total it is missing from is only "at least".

use std::collections::{BTreeMap, BTreeSet};

use jiff::civil::Date;
use openform_contracts::buying::{
    BuyingItem, BuyingList, LineCost, Offer, Selling, SellingBatch, SellingCostKind, SellingHow,
    SellingTotal, Supply, TallyLine, Tax,
};
use openform_contracts::project::Project;
use openform_contracts::run::Money;

use crate::buying::{LARGEST, Wanted, open, order, printed, shop, tally, why_none};

/// The kinds that a product may well have, so that silence about one is named.
const ASKED: [SellingCostKind; 8] = [
    SellingCostKind::Assembly,
    SellingCostKind::Testing,
    SellingCostKind::Packaging,
    SellingCostKind::Freight,
    SellingCostKind::BoardAssembly,
    SellingCostKind::Duty,
    SellingCostKind::Certification,
    SellingCostKind::Tooling,
];

pub fn batches(project: &Project, list: Option<&BuyingList>, today: Date) -> Vec<SellingBatch> {
    let Some((list, selling)) = list.and_then(|l| Some((l, l.selling.as_ref()?))) else {
        return vec![];
    };
    selling
        .batches
        .iter()
        .map(|&units| batch(project, list, selling, units, today))
        .collect()
}

#[derive(Default)]
struct Sum {
    batch: u128,
    unused: u128,
    once: u128,
    /// By shop: its name, and its delivery.
    delivery: BTreeMap<String, (String, Option<u64>)>,
    tax_on_top: bool,
    tax_unknown: bool,
}

/// The cheapest for so many pieces, among the user's own offers and the one they
/// took. Only one in another currency than the user's if there is no other.
fn cheapest<'a>(
    item: &'a BuyingItem,
    wanted: Wanted<'_>,
    needed: u64,
    sums: &BTreeMap<String, Sum>,
) -> Option<&'a Offer> {
    // A shop's delivery is paid once, so it adds nothing for a shop that is bought from already.
    let with_delivery = |o: &Offer| {
        let paid = sums
            .get(&o.price.currency)
            .and_then(|sum| sum.delivery.get(&shop(o)))
            .and_then(|(_, price)| *price)
            .unwrap_or(0);
        order(o, needed).1 + u128::from(o.delivery.unwrap_or(0).saturating_sub(paid))
    };
    let taken = item
        .chosen
        .as_ref()
        .and_then(|id| item.offers.iter().find(|o| &o.id == id));
    let mut all = open(item, wanted);
    all.extend(taken.filter(|o| o.price.currency == wanted.currency));
    all.into_iter()
        .min_by_key(|o| (with_delivery(o), &o.id))
        .or(taken)
}

fn batch(
    project: &Project,
    list: &BuyingList,
    selling: &Selling,
    units: u32,
    today: Date,
) -> SellingBatch {
    let wanted = Wanted {
        currency: &list.currency,
        country: list.country.as_deref(),
    };
    // The lines and how many pieces each needs, as the sum for buying has them.
    let at_this_size = BuyingList {
        units,
        ..list.clone()
    };
    let scrap = u64::from(selling.scrap_percent.unwrap_or(0));
    let mut sums: BTreeMap<String, Sum> = BTreeMap::new();
    let mut unpriced = 0;
    let unknown = |reason: &str| LineCost::Unknown {
        reason: reason.into(),
    };
    let found = tally(project, Some(&at_this_size), today);
    let mut old = 0;
    let lines = found
        .lines
        .into_iter()
        .map(|line| {
            let item = list.items.iter().find(|i| match &line.item {
                Some(id) => &i.id == id,
                None => i.part == line.part,
            });
            // So many are bought that enough are left when some are spoilt, rounded up.
            let needed = line
                .needed
                .saturating_mul(100)
                .div_ceil(100 - scrap.min(99));
            let cost = match item.map_or(&Supply::Bought, |i| &i.supply) {
                Supply::Have => unknown("What you have may not be enough for a batch."),
                Supply::Printed { per_kg: None } => {
                    unknown("There is no price for the filament yet.")
                }
                Supply::Printed {
                    per_kg: Some(per_kg),
                } => match line
                    .part
                    .as_ref()
                    .and_then(|id| project.parts.iter().find(|p| &p.id == id))
                {
                    None => unknown("It is not a part of the project, so its mass is not known."),
                    Some(part) => match printed(project, part, needed, per_kg) {
                        Err(why) => LineCost::Unknown { reason: why },
                        Ok(cost) => {
                            sums.entry(per_kg.currency.clone()).or_default().batch +=
                                u128::from(cost);
                            LineCost::Printed {
                                cost: Money {
                                    millionths: cost,
                                    currency: per_kg.currency.clone(),
                                },
                            }
                        }
                    },
                },
                Supply::Bought => match item.and_then(|i| cheapest(i, wanted, needed, &sums)) {
                    None => unknown(why_none(item, wanted)),
                    Some(offer) => {
                        let (packs, cost) = order(offer, needed);
                        let pieces = packs.saturating_mul(u64::from(offer.pack));
                        match u64::try_from(cost).ok().filter(|_| cost <= LARGEST) {
                            None => unknown("It comes to more than can be added up."),
                            Some(millionths) => {
                                let sum = sums.entry(offer.price.currency.clone()).or_default();
                                sum.batch += cost;
                                let over = u128::from(pieces.saturating_sub(needed));
                                sum.unused += (cost * over).div_ceil(u128::from(pieces.max(1)));
                                sum.tax_on_top |= offer.tax == Tax::NotIncluded;
                                sum.tax_unknown |= offer.tax == Tax::Unknown;
                                let at = sum
                                    .delivery
                                    .entry(shop(offer))
                                    .or_insert_with(|| (offer.shop.trim().to_owned(), None));
                                at.1 = at.1.max(offer.delivery);
                                old += u32::from(found.old.contains(&offer.id));
                                LineCost::Offer {
                                    offer: offer.id.clone(),
                                    packs,
                                    pieces,
                                    cost: Money {
                                        millionths,
                                        currency: offer.price.currency.clone(),
                                    },
                                }
                            }
                        }
                    }
                },
            };
            unpriced += u32::from(matches!(cost, LineCost::Unknown { .. }));
            TallyLine {
                needed,
                cost,
                cheaper: None,
                ..line
            }
        })
        .collect();

    let mut said = BTreeSet::new();
    for cost in &selling.costs {
        let (money, amount, once) = match &cost.how {
            SellingHow::Nothing => {
                said.insert(cost.kind);
                continue;
            }
            SellingHow::Each { amount } => (
                amount,
                u128::from(amount.millionths) * u128::from(units),
                false,
            ),
            // Rounded up over the batch, not for each one.
            SellingHow::Time { seconds, per_hour } => (
                per_hour,
                (u128::from(per_hour.millionths) * u128::from(*seconds) * u128::from(units))
                    .div_ceil(3600),
                false,
            ),
            SellingHow::Batch { units: of, total } if *of == units => {
                (total, u128::from(total.millionths), false)
            }
            // A quote for another size says nothing about this one.
            SellingHow::Batch { .. } => continue,
            SellingHow::Once { total } => (total, u128::from(total.millionths), true),
        };
        said.insert(cost.kind);
        let sum = sums.entry(money.currency.clone()).or_default();
        if once {
            sum.once += amount;
        } else {
            sum.batch += amount;
        }
    }
    let missing: Vec<SellingCostKind> = ASKED.into_iter().filter(|k| !said.contains(k)).collect();

    let whole = |n: u128| u64::try_from(n.min(LARGEST)).unwrap_or(u64::MAX);
    let mut beyond = false;
    let totals: Vec<SellingTotal> = sums
        .into_iter()
        .map(|(currency, sum)| {
            let delivery: u128 = sum
                .delivery
                .values()
                .filter_map(|(_, price)| price.map(u128::from))
                .sum();
            let total = sum.batch + delivery;
            beyond |= total > LARGEST || sum.once > LARGEST;
            SellingTotal {
                each: whole(total.div_ceil(u128::from(units))),
                batch: Money {
                    millionths: whole(total),
                    currency,
                },
                unused: whole(sum.unused),
                once: whole(sum.once),
                once_each: whole(sum.once.div_ceil(u128::from(units))),
                delivery_unknown: sum
                    .delivery
                    .into_values()
                    .filter(|(_, price)| price.is_none())
                    .map(|(name, _)| name)
                    .collect(),
                tax_on_top: sum.tax_on_top,
                tax_unknown: sum.tax_unknown,
            }
        })
        .collect();
    let scrap_unknown = selling.scrap_percent.is_none();
    let at_least = beyond
        || unpriced > 0
        || scrap_unknown
        || !missing.is_empty()
        || totals
            .iter()
            .any(|t| !t.delivery_unknown.is_empty() || t.tax_on_top || t.tax_unknown);
    SellingBatch {
        units,
        lines,
        totals,
        unpriced,
        old,
        missing,
        scrap_unknown,
        at_least,
    }
}

#[cfg(test)]
mod tests;
