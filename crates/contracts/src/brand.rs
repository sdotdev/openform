//! The look of a product that is to be sold: its mark, and the room in its box.
//!
//! It is `brand.json` in the project folder. It holds only choices about looks.
//! The box, the label and the mark are drawn from it and from the parts, and are
//! never stored here.

use serde::{Deserialize, Serialize};
use ts_rs::TS;

use crate::record::Revision;

/// Goes up whenever the file changes shape.
pub const BRAND_FORMAT: u32 = 1;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
pub enum MarkShape {
    Circle,
    Square,
    Hexagon,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
pub struct BrandFile {
    pub format: u32,
    /// The name the product is sold under. 1 to 60 characters.
    pub name: String,
    /// The line under the name. At most 80 characters.
    pub tagline: String,
    pub shape: MarkShape,
    /// At most 3 letters inside the shape of the mark.
    pub letters: String,
    /// The colour of the mark and the text, as #rrggbb.
    pub ink: String,
    /// The colour of the box and the label, as #rrggbb.
    pub paper: String,
    /// The free space round the product in its box, at most 100.
    pub gap_mm: u32,
    /// The thickness of the card, in thousandths of a millimetre, 100 to 2000.
    pub card_um: u32,
    /// What a label of a thing for sale says about who made it and what it is.
    /// Only the person's own words: openform claims nothing. Each at most 100.
    #[serde(default, skip_serializing_if = "String::is_empty")]
    #[ts(as = "Option<String>", optional)]
    pub maker: String,
    /// The maker's postal address.
    #[serde(default, skip_serializing_if = "String::is_empty")]
    #[ts(as = "Option<String>", optional)]
    pub address: String,
    /// The maker's email address or website.
    #[serde(default, skip_serializing_if = "String::is_empty")]
    #[ts(as = "Option<String>", optional)]
    pub contact: String,
    /// The model, batch or serial number.
    #[serde(default, skip_serializing_if = "String::is_empty")]
    #[ts(as = "Option<String>", optional)]
    pub model: String,
    /// The electrical rating, such as "5 V DC, 1 A".
    #[serde(default, skip_serializing_if = "String::is_empty")]
    #[ts(as = "Option<String>", optional)]
    pub rating: String,
}

/// What `read_brand` and `save_brand` answer.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(optional_fields)]
pub struct Brand {
    /// Absent when the project has no `brand.json`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub file: Option<BrandFile>,
    /// What the file is now. Give it back to `save_brand`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub revision: Option<Revision>,
}
