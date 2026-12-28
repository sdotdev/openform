//! The sum of a buying list, and whether a list can be used at all.

use std::collections::{BTreeMap, BTreeSet};

use jiff::civil::Date;
use openform_contracts::buying::{
    BUYING_FORMAT, BroughtBy, BuyingItem, BuyingList, Cheaper, LineCost, Offer, Selling,
    SellingHow, Supply, Tally, TallyLine, Tax, Total,
};
use openform_contracts::project::{Part, Project};
use openform_contracts::run::Money;

use crate::mass;

/// A price seen longer ago than this is shown as old.
pub const OLD_AFTER_DAYS: i64 = 30;
/// The largest number that the screen holds exactly.
pub(crate) const LARGEST: u128 = (1 << 53) - 1;
const MOST_PRICE: u64 = 1_000_000_000_000_000;
const MOST_COUNT: u32 = 1_000_000;

/// Why a list cannot be used, in words that follow "buying.json ...".
pub fn check(list: &BuyingList) -> Result<(), String> {
    if list.format != BUYING_FORMAT {
        return Err(format!("is in format {}, which is not known", list.format));
    }
    currency(&list.currency)?;
    country(list.country.as_deref())?;
    count("units", list.units)?;
    if let Some(selling) = &list.selling {
        check_selling(selling)?;
    }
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

fn check_selling(selling: &Selling) -> Result<(), String> {
    if selling.batches.is_empty() || selling.batches.len() > 6 {
        return Err("needs from 1 to 6 batch sizes".into());
    }
    let mut sizes = BTreeSet::new();
    for &units in &selling.batches {
        count("batch", units)?;
        if !sizes.insert(units) {
            return Err(format!("has the batch of {units} twice"));
        }
    }
    if selling.scrap_percent.is_some_and(|p| p > 99) {
        return Err("has more than 99 pieces spoilt in a hundred".into());
    }
    if selling.costs.len() > 100 {
        return Err("has more than 100 costs".into());
    }
    let mut ids = BTreeSet::new();
    for cost in &selling.costs {
        text("a cost's id", &cost.id, 64)?;
        if !ids.insert(&cost.id) {
            return Err(format!("has two costs with the id {}", cost.id));
        }
        let money = match &cost.how {
            SellingHow::Nothing => None,
            SellingHow::Each { amount } => Some(amount),
            SellingHow::Time { seconds, per_hour } => {
                count("seconds", *seconds)?;
                Some(per_hour)
            }
            SellingHow::Batch { units, total } => {
                count("units", *units)?;
                Some(total)
            }
            SellingHow::Once { total } => Some(total),
        };
        if let Some(money) = money {
            amount(money.millionths)?;
            currency(&money.currency)?;
        }
        if let Some(note) = &cost.note {
            text("a note", note, 300)?;
        }
        if cost.link.as_deref().is_some_and(|link| !plain_https(link)) {
            return Err("has a link for a cost that is not a plain https one".into());
        }
    }
    Ok(())
}

/// Nothing before the host that could pass for it, and nothing that hides.
fn plain_https(link: &str) -> bool {
    let host = link
        .strip_prefix("https://")
        .and_then(|rest| rest.split(['/', '?', '#']).next());
    link.len() <= 2000
        && link.chars().all(|c| c.is_ascii_graphic() && c != '\\')
        && host.is_some_and(|host| !host.is_empty() && !host.contains('@'))
}

pub(crate) fn check_offer(offer: &Offer) -> Result<(), String> {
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
        ("what differs", &offer.differs),
    ] {
        if let Some(value) = value {
            text(what, value, 300)?;
        }
    }
    country(offer.country.as_deref())?;
    if let BroughtBy::Agent { name } = &offer.brought_by {
        text("an agent's name", name, 100)?;
    }
    if !plain_https(&offer.link) {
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

fn country(code: Option<&str>) -> Result<(), String> {
    if code.is_some_and(|c| c.len() != 2 || !c.bytes().all(|b| b.is_ascii_uppercase())) {
        return Err("has a country that is not two capital letters, such as GB".into());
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

/// What becomes of a list that changed while an agent was at work, and whether something
/// in it was refused. A choice of the user's stays as it was, and so does an offer of
/// theirs or one that they took. A new offer is a proposal, whatever it says of itself.
pub fn judged(before: Option<&BuyingList>, written: &BuyingList) -> (BuyingList, bool) {
    let none = BuyingList {
        items: vec![],
        selling: None,
        ..written.clone()
    };
    let before = before.unwrap_or(&none);
    let proposed = |offer: &Offer| Offer {
        brought_by: BroughtBy::Outside,
        ..offer.clone()
    };
    let mut items = Vec::new();
    for item in &before.items {
        let mut item = item.clone();
        if let Some(now) = written.items.iter().find(|i| i.id == item.id) {
            let (chosen, old) = (item.chosen.take(), std::mem::take(&mut item.offers));
            let is_new = |o: &&Offer| !old.iter().any(|old| old.id == o.id);
            let new: Vec<Offer> = now.offers.iter().filter(is_new).map(proposed).collect();
            for offer in old {
                let is_theirs =
                    offer.brought_by == BroughtBy::User || chosen.as_ref() == Some(&offer.id);
                let found = now.offers.iter().find(|o| o.id == offer.id);
                match found {
                    // An agent may correct what is only a proposal, or withdraw it.
                    Some(now) if !is_theirs && !is_same(now, &offer) => {
                        item.offers.push(proposed(now));
                    }
                    None if !is_theirs => {}
                    _ => item.offers.push(offer),
                }
            }
            item.offers.extend(new);
            item.chosen = chosen;
        }
        items.push(item);
    }
    for item in &written.items {
        if !before.items.iter().any(|old| old.id == item.id) {
            items.push(BuyingItem {
                // That the user has it, or what their filament costs, is theirs to say.
                supply: Supply::Bought,
                chosen: None,
                offers: item.offers.iter().map(proposed).collect(),
                ..item.clone()
            });
        }
    }
    let new = BuyingList {
        items,
        ..before.clone()
    };
    let is_refused = said(&new, None) != said(written, Some(&new));
    (new, is_refused)
}

/// Brings what an agent made of its own copy of the list into the list as it is `now`,
/// and says whether something was refused. Both started from `base`. Only proposals come
/// over, and those of two agents stand beside each other.
pub fn joined(
    base: Option<&BuyingList>,
    now: Option<&BuyingList>,
    written: &BuyingList,
) -> (Option<BuyingList>, bool) {
    let (asked, mut is_refused) = judged(base, written);
    let Some(now) = now else {
        // Somebody took the list away since. An agent does not bring it back.
        return match base {
            Some(_) => (None, true),
            None => (Some(asked), is_refused),
        };
    };
    let old_items = base.map_or(&[][..], |base| &base.items);
    let mut new = now.clone();
    if base.is_none() {
        let settings =
            |list: &BuyingList| (list.currency.clone(), list.country.clone(), list.units);
        is_refused |= settings(now) != settings(&asked);
    }
    for item in asked.items {
        let old = old_items.iter().find(|old| old.id == item.id);
        let place = new.items.iter().position(|i| {
            if old.is_some() {
                i.id == item.id
            } else {
                // Two agents may have found the same part.
                (i.part.is_some() && i.part == item.part)
                    || (i.id == item.id && i.part == item.part && i.name == item.name)
            }
        });
        let Some(place) = place else {
            if old.is_some() {
                // The line is gone since. It matters when the agent did something to it.
                is_refused |= old != Some(&item);
                continue;
            }
            let id = free(&item.id, |id| new.items.iter().any(|i| i.id == id));
            let mut line = BuyingItem {
                id,
                offers: vec![],
                ..item
            };
            for offer in item.offers {
                let id = free(&offer.id, |id| {
                    has_offer(&new, id) || line.offers.iter().any(|o| o.id == id)
                });
                line.offers.push(Offer { id, ..offer });
            }
            new.items.push(line);
            continue;
        };
        is_refused |= old.is_none() && new.items[place].each != item.each;
        let old_offers = old.map_or(&[][..], |old| &old.offers);
        for old in old_offers {
            let wanted = item.offers.iter().find(|o| o.id == old.id);
            if wanted == Some(old) {
                continue;
            }
            let line = &mut new.items[place];
            let found = line.offers.iter().position(|o| o.id == old.id);
            let is_open = found
                .is_some_and(|at| line.offers[at] == *old && line.chosen.as_ref() != Some(&old.id));
            match (found, wanted) {
                (Some(at), Some(wanted)) if is_open => line.offers[at] = wanted.clone(),
                (Some(at), None) if is_open => {
                    line.offers.remove(at);
                }
                (None, None) => {}
                (Some(at), Some(wanted)) if is_same(&line.offers[at], wanted) => {}
                // The user took it since, or somebody else changed it.
                _ => is_refused = true,
            }
        }
        for offer in item.offers {
            let is_known = old_offers.iter().any(|old| old.id == offer.id)
                || new.items[place].offers.iter().any(|o| is_same(o, &offer));
            if !is_known {
                let id = free(&offer.id, |id| has_offer(&new, id));
                new.items[place].offers.push(Offer { id, ..offer });
            }
        }
    }
    (Some(new), is_refused)
}

fn has_offer(list: &BuyingList, id: &str) -> bool {
    list.items
        .iter()
        .flat_map(|i| &i.offers)
        .any(|o| o.id == id)
}

/// The id, or one like it that is not taken.
fn free(id: &str, is_taken: impl Fn(&str) -> bool) -> String {
    if !is_taken(id) {
        return id.into();
    }
    let short: String = id.chars().take(50).collect();
    (2_u64..)
        .map(|n| format!("{short}-{n}"))
        .find(|id| !is_taken(id))
        .unwrap_or_default()
}

fn is_same(a: &Offer, b: &Offer) -> bool {
    let by = BroughtBy::Outside;
    let a = Offer {
        brought_by: by.clone(),
        ..a.clone()
    };
    a == Offer {
        brought_by: by,
        ..b.clone()
    }
}

/// The list in an order of its own. Where `like` has a proposal, who brought it makes no
/// difference to the user.
fn said(list: &BuyingList, like: Option<&BuyingList>) -> BuyingList {
    let mut list = list.clone();
    let offers = like.iter().flat_map(|l| &l.items).flat_map(|i| &i.offers);
    let proposals: BTreeMap<&String, &BroughtBy> = offers
        .filter(|o| o.brought_by != BroughtBy::User)
        .map(|o| (&o.id, &o.brought_by))
        .collect();
    for item in &mut list.items {
        for offer in &mut item.offers {
            if let Some(by) = proposals.get(&offer.id) {
                offer.brought_by = (*by).clone();
            }
        }
        item.offers.sort_by(|a, b| a.id.cmp(&b.id));
    }
    list.items.sort_by(|a, b| a.id.cmp(&b.id));
    list
}

/// What the user wants to pay in, and where it is to go.
#[derive(Clone, Copy)]
pub(crate) struct Wanted<'a> {
    pub(crate) currency: &'a str,
    pub(crate) country: Option<&'a str>,
}

impl Wanted<'_> {
    /// Whether it is known to hold for another country.
    fn elsewhere(self, offer: &Offer) -> bool {
        matches!((self.country, offer.country.as_deref()), (Some(a), Some(b)) if a != b)
    }
}

/// Offers that may be picked without asking: the user's own, for the very thing,
/// in the user's currency and not for another country.
pub(crate) fn open<'a>(item: &'a BuyingItem, wanted: Wanted<'_>) -> Vec<&'a Offer> {
    item.offers
        .iter()
        .filter(|o| o.brought_by == BroughtBy::User && o.differs.is_none())
        .filter(|o| o.price.currency == wanted.currency && !wanted.elsewhere(o))
        .collect()
}

/// Why a bought line has no offer that counts.
pub(crate) fn why_none(item: Option<&BuyingItem>, wanted: Wanted<'_>) -> &'static str {
    let own: Vec<&Offer> = item
        .iter()
        .flat_map(|i| &i.offers)
        .filter(|o| o.brought_by == BroughtBy::User)
        .collect();
    let same: Vec<&&Offer> = own.iter().filter(|o| o.differs.is_none()).collect();
    if own.is_empty() && item.is_some_and(|i| !i.offers.is_empty()) {
        "Prices were found for it, and you have not taken one yet."
    } else if own.is_empty() {
        "There is no price for it yet."
    } else if same.is_empty() {
        "Only something similar has been found."
    } else if same.iter().all(|o| o.price.currency != wanted.currency) {
        "It has only been seen in another currency."
    } else {
        "It has only been seen for another country or in another currency."
    }
}

/// One shop, however it was typed.
pub(crate) fn shop(offer: &Offer) -> String {
    offer.shop.trim().to_lowercase()
}

/// The offer for each line that has none taken: it tries for as few shops as can be, and then
/// the cheapest with delivery. An unknown delivery cannot be weighed here; the
/// total names it.
fn pick(lines: &mut [Line<'_>], wanted: Wanted<'_>) {
    let mut shops: BTreeSet<String> = lines.iter().filter_map(|l| l.offer.map(shop)).collect();
    loop {
        // For each shop not used yet: the lines it has, what they cost and its delivery.
        let mut reach: BTreeMap<String, (usize, u128, u64)> = BTreeMap::new();
        for line in lines.iter_mut() {
            let Some(item) = line.item else { continue };
            if line.offer.is_some() || item.supply != Supply::Bought {
                continue;
            }
            let offers = open(item, wanted);
            let cheapest = |among: &BTreeSet<String>| {
                offers
                    .iter()
                    .filter(|o| among.contains(&shop(o)))
                    .min_by_key(|o| (order(o, line.needed).1, &o.id))
                    .copied()
            };
            if let Some(offer) = cheapest(&shops) {
                line.offer = Some(offer);
                continue;
            }
            let here: BTreeSet<String> = offers.iter().map(|o| shop(o)).collect();
            for name in here {
                if let Some(offer) = cheapest(&BTreeSet::from([name.clone()])) {
                    let found = reach.entry(name).or_default();
                    found.0 += 1;
                    found.1 += order(offer, line.needed).1;
                    found.2 = found.2.max(offer.delivery.unwrap_or(0));
                }
            }
        }
        let next = reach
            .into_iter()
            .min_by_key(|(name, (lines, cost, delivery))| {
                let all = cost + u128::from(*delivery);
                (std::cmp::Reverse(*lines), all, name.clone())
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
        line.offer = open(item, wanted)
            .into_iter()
            .filter(|o| shops.contains(&shop(o)))
            .min_by_key(|o| (order(o, line.needed).1, &o.id));
    }
}

fn cheaper(line: &Line<'_>, wanted: Wanted<'_>) -> Option<Cheaper> {
    let (item, taken) = (line.item?, line.offer?);
    if item.chosen.is_some() {
        return None;
    }
    let now = order(taken, line.needed).1;
    let (cost, offer) = open(item, wanted)
        .into_iter()
        .map(|o| (order(o, line.needed).1, o))
        .min_by_key(|(cost, o)| (*cost, &o.id))?;
    let saves = u64::try_from(now.checked_sub(cost)?).ok()?;
    (saves > 0).then(|| Cheaper {
        offer: offer.id.clone(),
        saves: Money {
            millionths: saves,
            currency: taken.price.currency.clone(),
        },
    })
}

/// What the filament for so many pieces of a part comes to, rounded up.
pub(crate) fn printed(
    project: &Project,
    part: &Part,
    needed: u64,
    per_kg: &Money,
) -> Result<u64, String> {
    let mass = mass::of_part(project, part)?;
    let cost = (mass.kg * needed as f64 * per_kg.millionths as f64).ceil();
    if cost >= 0.0 && cost <= LARGEST as f64 {
        Ok(cost as u64)
    } else {
        Err("It comes to more than can be added up.".into())
    }
}

pub fn tally(project: &Project, list: Option<&BuyingList>, today: Date) -> Tally {
    let units = u64::from(list.map_or(1, |l| l.units));
    let wanted = Wanted {
        currency: list.map_or("", |l| l.currency.as_str()),
        country: list.and_then(|l| l.country.as_deref()),
    };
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
    pick(&mut lines, wanted);
    let elsewhere = lines
        .iter()
        .filter_map(|l| l.offer.filter(|o| wanted.elsewhere(o)))
        .map(|o| o.id.clone())
        .collect();

    #[derive(Default)]
    struct Sum<'a> {
        lines: u128,
        /// By shop: its name as first written, and its delivery.
        delivery: BTreeMap<String, (&'a str, Option<u64>)>,
        tax_on_top: bool,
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
                (Supply::Bought, None) => unknown(why_none(line.item, wanted)),
                (Supply::Bought, Some(offer)) => {
                    let (packs, cost) = order(offer, line.needed);
                    let sum = sums.entry(offer.price.currency.clone()).or_default();
                    match u64::try_from(cost).ok().filter(|_| cost <= LARGEST) {
                        Some(millionths) => {
                            sum.lines += cost;
                            sum.tax_on_top |= offer.tax == Tax::NotIncluded;
                            sum.tax_unknown |= offer.tax == Tax::Unknown;
                            let at = sum
                                .delivery
                                .entry(shop(offer))
                                .or_insert((offer.shop.trim(), None));
                            at.1 = at.1.max(offer.delivery);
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
                    Some(part) => match printed(project, part, line.needed, per_kg) {
                        Err(why) => LineCost::Unknown { reason: why },
                        Ok(cost) => {
                            sums.entry(per_kg.currency.clone()).or_default().lines +=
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
            };
            unpriced += u32::from(matches!(cost, LineCost::Unknown { .. }));
            let cheaper = cheaper(&line, wanted);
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
                cheaper,
            }
        })
        .collect();
    let totals = sums
        .into_iter()
        .map(|(currency, sum)| {
            let delivery: u128 = sum
                .delivery
                .values()
                .filter_map(|(_, price)| price.map(u128::from))
                .sum();
            let delivery_unknown: Vec<String> = sum
                .delivery
                .values()
                .filter(|(_, price)| price.is_none())
                .map(|(name, _)| (*name).to_owned())
                .collect();
            Total {
                at_least: unpriced > 0
                    || !delivery_unknown.is_empty()
                    || sum.tax_on_top
                    || sum.tax_unknown,
                money: Money {
                    // A thousand lines of the largest price still fit.
                    millionths: u64::try_from(sum.lines + delivery).unwrap_or(u64::MAX),
                    currency,
                },
                delivery_unknown,
                tax_on_top: sum.tax_on_top,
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
        elsewhere,
    }
}

#[cfg(test)]
mod tests;
