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

/// Which of the brand's colours a piece of the mark has.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
pub enum MarkTone {
    Ink,
    Paper,
    Accent,
}

/// One filled piece of a drawn mark, in a square from 0 to 100. Only path data,
/// so nothing in it can run or load.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
pub struct MarkPath {
    /// The commands M, L, C, Q and Z only, with figures. At most 3000 characters.
    pub d: String,
    pub tone: MarkTone,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
pub enum TypeStyle {
    Sans,
    Serif,
    Rounded,
    Mono,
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
    /// A drawn mark, in place of the shape and letters. At most 24 pieces.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    #[ts(as = "Option<Vec<MarkPath>>", optional)]
    pub mark: Vec<MarkPath>,
    /// A second colour, as #rrggbb.
    #[serde(default, skip_serializing_if = "String::is_empty")]
    #[ts(as = "Option<String>", optional)]
    pub accent: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub type_style: Option<TypeStyle>,
    /// The thought behind this look. At most 300.
    #[serde(default, skip_serializing_if = "String::is_empty")]
    #[ts(as = "Option<String>", optional)]
    pub idea: String,
    /// Who it is for. At most 200.
    #[serde(default, skip_serializing_if = "String::is_empty")]
    #[ts(as = "Option<String>", optional)]
    pub audience: String,
    /// How the brand speaks. At most 200.
    #[serde(default, skip_serializing_if = "String::is_empty")]
    #[ts(as = "Option<String>", optional)]
    pub voice: String,
    /// What the product is, as its maker would tell it. At most 600.
    #[serde(default, skip_serializing_if = "String::is_empty")]
    #[ts(as = "Option<String>", optional)]
    pub story: String,
}

/// A look put forward to choose from: `brand/<name>.json`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
pub struct BrandLook {
    pub name: String,
    pub file: BrandFile,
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
    /// The looks in the folder `brand`, to choose from.
    pub directions: Vec<BrandLook>,
    /// Why a file in it is not shown.
    pub faults: Vec<String>,
}
