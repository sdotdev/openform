//! The sum of a buying list, and whether a list can be used at all.

use std::collections::{BTreeMap, BTreeSet};

use jiff::civil::Date;
use openform_contracts::buying::{
    BUYING_FORMAT, BroughtBy, BuyingItem, BuyingList, LineCost, Offer, Supply, Tally, TallyLine,
    Tax, Total,
};
use openform_contracts::project::{Part, Project};
use openform_contracts::run::Money;

use crate::mass;

/// A price seen longer ago than this is shown as old.
pub const OLD_AFTER_DAYS: i64 = 30;
/// The largest number that the screen holds exactly.
const LARGEST: u128 = (1 << 53) - 1;
const MOST_PRICE: u64 = 1_000_000_000_000_000;
const MOST_COUNT: u32 = 1_000_000;

/// Why a list cannot be used, in words that follow "buying.json ...".
pub fn check(list: &BuyingList) -> Result<(), String> {
    if list.format != BUYING_FORMAT {
        return Err(format!("is in format {}, which is not known", list.format));
    }
    currency(&list.currency)?;
    count("units", list.units)?;
    if list.items.len() > 1000 {
        return Err("has more than 1000 items".into());
    }
    let (mut items, mut offers, mut parts) = (BTreeSet::new(), BTreeSet::new(), BTreeSet::new());
    for item in &list.items {
        text("an item's id", &item.id, 64)?;
        text("an item's name", &item.name, 200)?;
        count("each", item.each)?;
        if !items.insert(&item.id) {
            return Err(format!("has two items with the id {}", item.id));
        }
        if item.part.as_ref().is_some_and(|part| !parts.insert(part)) {
            return Err(format!("names the part of {} twice", item.name));
        }
        if let Supply::Printed {
            per_kg: Some(money),
        } = &item.supply
        {
            amount(money.millionths)?;
            currency(&money.currency)?;
        }
        for offer in &item.offers {
            check_offer(offer)?;
            if !offers.insert(&offer.id) {
                return Err(format!("has two offers with the id {}", offer.id));
            }
        }
        if let Some(chosen) = &item.chosen
            && !item.offers.iter().any(|o| &o.id == chosen)
        {
            return Err(format!(
                "takes an offer for {} that it does not have",
                item.name
            ));
        }
    }
    Ok(())
}

fn check_offer(offer: &Offer) -> Result<(), String> {
    text("an offer's id", &offer.id, 64)?;
    text("a shop", &offer.shop, 100)?;
    currency(&offer.price.currency)?;
    amount(offer.price.millionths)?;
    amount(offer.delivery.unwrap_or(0))?;
    count("pack", offer.pack)?;
    count("min_packs", offer.min_packs)?;
    if offer.price_steps.len() > 20 {
        return Err("has more than 20 price steps in one offer".into());
    }
    for step in &offer.price_steps {
        count("from_packs", step.from_packs)?;
        amount(step.millionths)?;
    }
    for (what, value) in [
        ("a maker", &offer.maker),
        ("a part number", &offer.part_number),
        ("a country", &offer.country),
        ("what differs", &offer.differs),
    ] {
        if let Some(value) = value {
            text(what, value, 300)?;
        }
    }
    if let BroughtBy::Agent { name } = &offer.brought_by {
        text("an agent's name", name, 100)?;
    }
    // Nothing before the host that could pass for it, and nothing that hides.
    let host = offer
        .link
        .strip_prefix("https://")
        .and_then(|rest| rest.split(['/', '?', '#']).next());
    let plain = offer.link.len() <= 2000
        && offer
            .link
            .chars()
            .all(|c| c.is_ascii_graphic() && c != '\\')
        && host.is_some_and(|host| !host.is_empty() && !host.contains('@'));
    if !plain {
        return Err(format!(
            "has a link for {} that is not a plain https one",
            offer.shop
        ));
    }
    Ok(())
}

fn text(what: &str, value: &str, most: usize) -> Result<(), String> {
    if value.trim().is_empty() || value.len() > most {
        return Err(format!("has {what} that is empty or too long"));
    }
    Ok(())
}

fn currency(code: &str) -> Result<(), String> {
    if code.len() != 3 || !code.bytes().all(|b| b.is_ascii_uppercase()) {
        return Err("has a currency that is not three capital letters, such as GBP".into());
    }
    Ok(())
}

fn count(what: &str, value: u32) -> Result<(), String> {
    if !(1..=MOST_COUNT).contains(&value) {
        return Err(format!("has \"{what}\" outside 1 to {MOST_COUNT}"));
    }
    Ok(())
}

fn amount(millionths: u64) -> Result<(), String> {
    if millionths > MOST_PRICE {
        return Err("has a price that is too large".into());
    }
    Ok(())
}

/// What it takes to get at least `needed` pieces from one offer: whole packs, and
/// a higher price step when buying up to it costs less.
pub fn order(offer: &Offer, needed: u64) -> (u64, u128) {
    let least = needed
        .div_ceil(u64::from(offer.pack.max(1)))
        .max(u64::from(offer.min_packs));
    let price = |packs: u64| {
        offer
            .price_steps
            .iter()
            .filter(|s| u64::from(s.from_packs) <= packs)
            .max_by_key(|s| s.from_packs)
            .map_or(offer.price.millionths, |s| s.millionths)
    };
    offer
        .price_steps
        .iter()
        .map(|s| u64::from(s.from_packs))
        .filter(|from| *from > least)
        .chain([least])
        .map(|packs| (packs, u128::from(packs) * u128::from(price(packs))))
        .min_by_key(|&(packs, cost)| (cost, packs))
        .unwrap_or((least, 0))
}

struct Line<'a> {
    item: Option<&'a BuyingItem>,
    part: Option<&'a Part>,
    needed: u64,
    offer: Option<&'a Offer>,
}

/// Offers that may be picked without asking: the user's own, in the user's
/// currency when there is one.
fn open<'a>(item: &'a BuyingItem, currency: &str) -> Vec<&'a Offer> {
    let own = || {
        item.offers
            .iter()
            .filter(|o| o.brought_by == BroughtBy::User)
    };
    let wanted: Vec<_> = own().filter(|o| o.price.currency == currency).collect();
    if !wanted.is_empty() {
        return wanted;
    }
    // Numbers in two currencies cannot be compared, so keep to the first one.
    let first = own().next().map(|o| &o.price.currency);
    own().filter(|o| Some(&o.price.currency) == first).collect()
}

/// The offer for each line that has none taken: as few shops as can be, and then
/// the cheapest with delivery. An unknown delivery cannot be weighed here; the
/// total names it.
fn pick(lines: &mut [Line<'_>], currency: &str) {
    let mut shops: BTreeSet<&str> = lines
        .iter()
        .filter_map(|l| l.offer.map(|o| o.shop.as_str()))
        .collect();
    loop {
        // For each shop not used yet: the lines it has, what they cost and its delivery.
        let mut reach: BTreeMap<&str, (usize, u128, u64)> = BTreeMap::new();
        for line in lines.iter_mut() {
            let Some(item) = line.item else { continue };
            if line.offer.is_some() || item.supply != Supply::Bought {
                continue;
            }
            let offers = open(item, currency);
            let cheapest = |shop: &BTreeSet<&str>| {
                offers
                    .iter()
                    .filter(|o| shop.contains(o.shop.as_str()))
                    .min_by_key(|o| (order(o, line.needed).1, &o.id))
                    .copied()
            };
            if let Some(offer) = cheapest(&shops) {
                line.offer = Some(offer);
                continue;
            }
            let here: BTreeSet<&str> = offers.iter().map(|o| o.shop.as_str()).collect();
            for shop in here {
                if let Some(offer) = cheapest(&BTreeSet::from([shop])) {
                    let found = reach.entry(shop).or_default();
                    found.0 += 1;
                    found.1 += order(offer, line.needed).1;
                    found.2 = found.2.max(offer.delivery.unwrap_or(0));
                }
            }
        }
        let next = reach
            .into_iter()
            .min_by_key(|&(shop, (lines, cost, delivery))| {
                (std::cmp::Reverse(lines), cost + u128::from(delivery), shop)
            });
        match next {
            Some((shop, _)) => shops.insert(shop),
            None => break,
        };
    }
    // A shop added late may sell cheaper what was given to an earlier one.
    for line in lines.iter_mut() {
        let Some(item) = line.item else { continue };
        if item.chosen.is_some() || item.supply != Supply::Bought {
            continue;
        }
        line.offer = open(item, currency)
            .into_iter()
            .filter(|o| shops.contains(o.shop.as_str()))
            .min_by_key(|o| (order(o, line.needed).1, &o.id));
    }
}

pub fn tally(project: &Project, list: Option<&BuyingList>, today: Date) -> Tally {
    let units = u64::from(list.map_or(1, |l| l.units));
    let currency = list.map_or("", |l| l.currency.as_str());
    let mut lines = Vec::new();
    let mut gone = Vec::new();
    let mut old = Vec::new();
    let mut named = BTreeSet::new();
    for item in list.iter().flat_map(|l| &l.items) {
        old.extend(
            item.offers
                .iter()
                .filter(|o| {
                    (today - o.seen)
                        .total((jiff::Unit::Day, jiff::SpanRelativeTo::days_are_24_hours()))
                        .is_ok_and(|days| days > OLD_AFTER_DAYS as f64)
                })
                .map(|o| o.id.clone()),
        );
        let part = match &item.part {
            Some(id) => match project.parts.iter().find(|p| &p.id == id) {
                Some(part) => Some(part),
                None => {
                    gone.push(item.name.clone());
                    continue;
                }
            },
            None => None,
        };
        named.extend(&item.part);
        let chosen = item
            .chosen
            .as_ref()
            .and_then(|id| item.offers.iter().find(|o| &o.id == id));
        lines.push(Line {
            item: Some(item),
            part,
            needed: u64::from(part.map_or(item.each, |p| p.count)) * units,
            offer: chosen.filter(|_| item.supply == Supply::Bought),
        });
    }
    lines.extend(
        project
            .parts
            .iter()
            .filter(|p| !named.contains(&p.id) && p.count > 0)
            .map(|part| Line {
                item: None,
                part: Some(part),
                needed: u64::from(part.count) * units,
                offer: None,
            }),
    );
    pick(&mut lines, currency);

    #[derive(Default)]
    struct Sum<'a> {
        lines: u128,
        delivery: BTreeMap<&'a str, Option<u64>>,
        tax_unknown: bool,
    }
    let mut sums: BTreeMap<String, Sum<'_>> = BTreeMap::new();
    let mut unpriced = 0;
    let unknown = |reason: &str| LineCost::Unknown {
        reason: reason.into(),
    };
    let lines = lines
        .into_iter()
        .map(|line| {
            let supply = line.item.map_or(&Supply::Bought, |i| &i.supply);
            let cost = match (supply, line.offer) {
                (Supply::Have, _) => LineCost::Have,
                (Supply::Bought, None) => unknown("There is no price for it yet."),
                (Supply::Bought, Some(offer)) => {
                    let (packs, cost) = order(offer, line.needed);
                    let sum = sums.entry(offer.price.currency.clone()).or_default();
                    match u64::try_from(cost).ok().filter(|_| cost <= LARGEST) {
                        Some(millionths) => {
                            sum.lines += cost;
                            sum.tax_unknown |= offer.tax != Tax::Included;
                            let delivery = sum.delivery.entry(&offer.shop).or_default();
                            *delivery = (*delivery).max(offer.delivery);
                            LineCost::Offer {
                                offer: offer.id.clone(),
                                packs,
                                pieces: packs.saturating_mul(u64::from(offer.pack)),
                                cost: Money {
                                    millionths,
                                    currency: offer.price.currency.clone(),
                                },
                            }
                        }
                        None => unknown("It comes to more than can be added up."),
                    }
                }
                (Supply::Printed { per_kg: None }, _) => {
                    unknown("There is no price for the filament yet.")
                }
                (
                    Supply::Printed {
                        per_kg: Some(per_kg),
                    },
                    _,
                ) => match line.part {
                    None => unknown("It is not a part of the project, so its mass is not known."),
                    Some(part) => match mass::of_part(project, part) {
                        Err(why) => LineCost::Unknown { reason: why },
                        Ok(mass) => {
                            let cost =
                                (mass.kg * line.needed as f64 * per_kg.millionths as f64).ceil();
                            if cost >= 0.0 && cost <= LARGEST as f64 {
                                let sum = sums.entry(per_kg.currency.clone()).or_default();
                                sum.lines += cost as u128;
                                LineCost::Printed {
                                    cost: Money {
                                        millionths: cost as u64,
                                        currency: per_kg.currency.clone(),
                                    },
                                }
                            } else {
                                unknown("It comes to more than can be added up.")
                            }
                        }
                    },
                },
            };
            unpriced += u32::from(matches!(cost, LineCost::Unknown { .. }));
            TallyLine {
                item: line.item.map(|i| i.id.clone()),
                part: line.part.map(|p| p.id.clone()),
                name: line
                    .part
                    .map(|p| p.name.clone())
                    .or_else(|| line.item.map(|i| i.name.clone()))
                    .unwrap_or_default(),
                needed: line.needed,
                cost,
            }
        })
        .collect();
    let totals = sums
        .into_iter()
        .map(|(currency, sum)| {
            let delivery: u128 = sum
                .delivery
                .values()
                .flatten()
                .map(|&d| u128::from(d))
                .sum();
            Total {
                money: Money {
                    // A thousand lines of the largest price still fit.
                    millionths: u64::try_from(sum.lines + delivery).unwrap_or(u64::MAX),
                    currency,
                },
                delivery_unknown: sum
                    .delivery
                    .iter()
                    .filter(|(_, price)| price.is_none())
                    .map(|(shop, _)| (*shop).to_owned())
                    .collect(),
                tax_unknown: sum.tax_unknown,
            }
        })
        .collect();
    Tally {
        lines,
        totals,
        unpriced,
        gone,
        old,
    }
}

#[cfg(test)]
mod tests;
