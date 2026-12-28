//! What to buy for a product, where, and what it comes to.
//!
//! The list is `buying.json` in the project folder. The screen and the user write
//! it. openform does the sum, never an AI: in whole millionths, one currency at a
//! time, and a price that is missing is never counted as nothing.
//! `docs/decisions/0022-buying.md` says why.

use serde::{Deserialize, Serialize};
use ts_rs::TS;

use crate::id::PartId;
use crate::project::Notice;
use crate::record::Revision;
use crate::run::Money;

/// Goes up whenever the file changes shape.
pub const BUYING_FORMAT: u32 = 1;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(optional_fields)]
pub struct BuyingList {
    pub format: u32,
    /// The one the user wants to pay in, such as "GBP".
    pub currency: String,
    /// Where it is to be delivered, as two capital letters (ISO 3166-1).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub country: Option<String>,
    /// How many products are to be made.
    pub units: u32,
    pub items: Vec<BuyingItem>,
    /// Making it to sell. Absent until the user asks what that costs.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub selling: Option<Selling>,
}

/// What the user says about making many to sell. openform estimates none of it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(optional_fields)]
pub struct Selling {
    /// How many to make at a time, each shown beside the others.
    pub batches: Vec<u32>,
    /// Pieces that are spoilt, in a hundred, 99 at most. Absent when not known.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub scrap_percent: Option<u32>,
    pub costs: Vec<SellingCost>,
}

/// A cost that is not a part.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(optional_fields)]
pub struct SellingCost {
    pub id: String,
    pub kind: SellingCostKind,
    pub how: SellingHow,
    /// Who quoted it, or how the user knows.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub note: Option<String>,
    /// Always `https`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub link: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(type = "string")]
    pub seen: Option<jiff::civil::Date>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
pub enum SellingCostKind {
    Assembly,
    Testing,
    Packaging,
    Freight,
    /// Putting the parts on a circuit board.
    BoardAssembly,
    Duty,
    Certification,
    Tooling,
    Other,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(tag = "how", rename_all = "snake_case")]
pub enum SellingHow {
    /// The user says that there is no such cost.
    Nothing,
    /// For each one that is made.
    Each { amount: Money },
    /// Work on each one, at a rate for an hour.
    Time { seconds: u32, per_hour: Money },
    /// A quote for a batch of one size. It holds for no other size.
    Batch { units: u32, total: Money },
    /// Paid one time, however many are made.
    Once { total: Money },
}

/// What a batch of one size comes to.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
pub struct SellingBatch {
    pub units: u32,
    /// The parts of it, with spoilt pieces in the number needed.
    pub lines: Vec<TallyLine>,
    /// One for each currency. They are never added together.
    pub totals: Vec<SellingTotal>,
    /// Lines with no price.
    pub unpriced: u32,
    /// Prices counted in it that were seen too long ago to rely on.
    pub old: u32,
    /// Kinds of cost that nobody has said anything about, for this size.
    pub missing: Vec<SellingCostKind>,
    pub scrap_unknown: bool,
    /// What will be paid may be more. A screen says "at least".
    pub at_least: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
pub struct SellingTotal {
    /// The whole batch, without what is paid one time.
    pub batch: Money,
    /// One of the batch, rounded up.
    #[ts(type = "number")]
    pub each: u64,
    /// Of the batch, what is paid for pieces that are not needed.
    #[ts(type = "number")]
    pub unused: u64,
    /// Paid one time.
    #[ts(type = "number")]
    pub once: u64,
    /// What is paid one time, divided by this batch and rounded up.
    #[ts(type = "number")]
    pub once_each: u64,
    pub delivery_unknown: Vec<String>,
    pub tax_on_top: bool,
    pub tax_unknown: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(optional_fields)]
pub struct BuyingItem {
    pub id: String,
    /// The part it is, when it is one of the project's.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub part: Option<PartId>,
    pub name: String,
    /// How many one product uses. For a part of the project its `count` is used.
    pub each: u32,
    pub supply: Supply,
    pub offers: Vec<Offer>,
    /// The offer that the user took.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub chosen: Option<String>,
}

/// How the user gets it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(tag = "by", rename_all = "snake_case")]
#[ts(optional_fields)]
pub enum Supply {
    Bought,
    /// The user says that they have it.
    Have,
    /// Printed, so it costs its filament: its mass, at a price that the user gives.
    Printed {
        #[serde(default, skip_serializing_if = "Option::is_none")]
        per_kg: Option<Money>,
    },
}

/// Something that was seen on a shop's page. openform has not checked it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(optional_fields)]
pub struct Offer {
    /// Its own in the whole list.
    pub id: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub maker: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub part_number: Option<String>,
    pub shop: String,
    /// Always `https`.
    pub link: String,
    /// Of one pack. Its currency holds for the steps and the delivery too.
    pub price: Money,
    /// How many pieces one pack holds.
    pub pack: u32,
    /// The fewest packs that the shop sends.
    pub min_packs: u32,
    /// Other prices for one pack, from so many packs on.
    pub price_steps: Vec<PriceStep>,
    /// For one order from this shop, in millionths. Absent when unknown.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(type = "number")]
    pub delivery: Option<u64>,
    pub tax: Tax,
    /// The country that the price holds for, as two capital letters (ISO 3166-1).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub country: Option<String>,
    #[ts(type = "string")]
    pub seen: jiff::civil::Date,
    pub brought_by: BroughtBy,
    /// Set when it is only similar to what is needed, and says what differs.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub differs: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
pub struct PriceStep {
    pub from_packs: u32,
    #[ts(type = "number")]
    pub millionths: u64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
pub enum Tax {
    Included,
    NotIncluded,
    Unknown,
}

/// Any but the user's own is a proposal: it counts only once the user takes it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(tag = "who", rename_all = "snake_case")]
pub enum BroughtBy {
    User,
    Agent {
        name: String,
    },
    /// It was written into the file while an agent worked in the project. Nobody can
    /// tell whether the agent wrote it or the user.
    Outside,
}

/// The list and what openform makes of it.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(optional_fields)]
pub struct Buying {
    /// Absent when the project has none yet.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub list: Option<BuyingList>,
    /// Send it back with a save.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub revision: Option<Revision>,
    pub tally: Tally,
    /// One for each batch size of `selling`.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    #[ts(as = "Option<Vec<SellingBatch>>", optional)]
    pub batches: Vec<SellingBatch>,
    /// What the user should be told. Each thing is given once.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    #[ts(as = "Option<Vec<Notice>>", optional)]
    pub notices: Vec<Notice>,
}

/// What openform took from an agent's answer.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
pub struct OffersTaken {
    pub buying: Buying,
    pub added: u32,
    /// Why each entry that was not added was left out, in words.
    pub left_out: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
pub struct Tally {
    pub lines: Vec<TallyLine>,
    /// One for each currency. They are never added together.
    pub totals: Vec<Total>,
    /// Lines with no price. Above nought, every total is only "at least".
    pub unpriced: u32,
    /// Items of parts that the project no longer has. They are not counted.
    pub gone: Vec<String>,
    /// Offers seen so long ago that the price may well have changed.
    pub old: Vec<String>,
    /// Taken offers that are known to hold for another country.
    pub elsewhere: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(optional_fields)]
pub struct TallyLine {
    /// Absent for a part that the list does not name yet.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub item: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub part: Option<PartId>,
    pub name: String,
    #[ts(type = "number")]
    pub needed: u64,
    pub cost: LineCost,
    /// Set when keeping to few shops costs more here than it has to.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub cheaper: Option<Cheaper>,
}

/// An offer from another shop that openform would pick from, and what it saves on
/// this line, before delivery.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
pub struct Cheaper {
    pub offer: String,
    pub saves: Money,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(tag = "from", rename_all = "snake_case")]
pub enum LineCost {
    Offer {
        offer: String,
        #[ts(type = "number")]
        packs: u64,
        /// What arrives. What is over `needed` is money bound.
        #[ts(type = "number")]
        pieces: u64,
        cost: Money,
    },
    /// Its filament, rounded up.
    Printed {
        cost: Money,
    },
    Have,
    Unknown {
        reason: String,
    },
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
pub struct Total {
    /// The lines in this currency, with delivery once for each shop.
    pub money: Money,
    /// Shops with no delivery price, so it is not in the sum.
    pub delivery_unknown: Vec<String>,
    /// Tax comes on top of some price in it.
    pub tax_on_top: bool,
    /// Nobody knows whether some price in it has its tax in it.
    pub tax_unknown: bool,
    /// What will be paid may be more: something has no price, or delivery or tax
    /// is missing from this sum. A screen says "at least".
    pub at_least: bool,
}
