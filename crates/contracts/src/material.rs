//! What things are made of, and what they weigh.

use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};
use ts_rs::TS;

use crate::id::{MaterialId, PartId};
use crate::kinds::Point;
use crate::value::{BadValue, Evidence, Quantity, Range, Trust, Unit};

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(optional_fields)]
pub struct Material {
    pub id: MaterialId,
    pub name: String,
    pub family: MaterialFamily,
    /// The brand, when the numbers are for one product.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub maker: Option<String>,
    /// Every figure on record. [`Quantity::best`] picks the one to use, so a
    /// measurement never erases the datasheet it replaces.
    #[ts(type = "{ [K in Property]?: Array<Reading> }")]
    pub properties: BTreeMap<Property, Vec<Reading>>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
pub enum MaterialFamily {
    Metal,
    Wood,
    Masonry,
    Glass,
    Plastic,
    Rubber,
    Filament,
    Resin,
    Other,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
pub enum Property {
    Density,
    /// Young's modulus.
    Stiffness,
    TensileStrength,
    StretchAtBreak,
    /// Against itself. Package 2.0 adds friction for a pair of materials.
    Friction,
    ThermalExpansion,
    SofteningTemperature,
}

impl Property {
    pub fn unit(self) -> Unit {
        match self {
            Self::Density => Unit::KilogramPerCubicMillimetre,
            Self::Stiffness | Self::TensileStrength => Unit::NewtonPerSquareMillimetre,
            Self::StretchAtBreak | Self::Friction => Unit::Ratio,
            Self::ThermalExpansion => Unit::PerCelsius,
            Self::SofteningTemperature => Unit::Celsius,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(optional_fields)]
pub struct Reading {
    pub value: Quantity,
    /// Absent when the figure is the same in every direction.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub direction: Option<Direction>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
pub enum Direction {
    AlongGrain,
    AcrossGrain,
    /// Within a printed layer.
    AlongLayers,
    /// Pulling printed layers apart.
    AcrossLayers,
}

/// Where a part's mass comes from.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(tag = "from", rename_all = "snake_case")]
pub enum MassProperties {
    /// Worked out from what it is made of.
    Calculated {
        material_id: MaterialId,
        process: Process,
        geometry: Geometry,
    },
    /// Weighed, or taken from a datasheet, as for a motor or a battery.
    Supplied {
        mass: Quantity,
        centre_of_gravity: Location,
        inertia: Inertia,
    },
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(tag = "process", rename_all = "snake_case")]
pub enum Process {
    /// Filled right through: machined, cast, moulded or cut.
    Solid,
    /// Not solid inside. Its mass stays unknown until package 2.8 adds print settings.
    Printed,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
pub struct Geometry {
    /// The volume of the outer shape.
    pub volume: Quantity,
    pub centre: Location,
}

/// A point in the part's own space.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(tag = "state", rename_all = "snake_case")]
pub enum Location {
    Known { at_mm: Point, evidence: Evidence },
    Unknown { reason: String },
}

/// A moment of inertia means nothing without its point and axes, so it carries both.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(tag = "state", rename_all = "snake_case")]
pub enum Inertia {
    Known {
        /// Ixx, Iyy, Izz, in kg·mm².
        moments: Point,
        /// Ixy, Ixz, Iyz, in kg·mm², as the positive integrals of xy, xz and yz.
        products: Point,
        /// The point it is taken about, in the part's own space.
        about_mm: Point,
        /// The x, y and z axes it is given in, as unit vectors in the part's own space.
        axes: [Point; 3],
        evidence: Evidence,
    },
    Unknown {
        reason: String,
    },
}

/// The mass of a part or a whole product, worked out by the core and never saved.
///
/// One unknown part makes the total unknown. What is known is still given, so
/// the screen can say "at least 1.2 kg, 2 parts unknown".
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(optional_fields)]
pub struct MassReport {
    pub total: TotalMass,
    pub known_kg: f64,
    pub unknown_parts: Vec<UnknownMass>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(tag = "state", rename_all = "snake_case")]
#[ts(optional_fields)]
pub enum TotalMass {
    Known {
        kg: f64,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        range: Option<Range>,
        /// The least trusted figure that went into it.
        trust: Trust,
    },
    Unknown {
        reason: String,
    },
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
pub struct UnknownMass {
    pub part_id: PartId,
    pub reason: String,
}

impl MassProperties {
    pub fn check(&self) -> Result<(), BadValue> {
        match self {
            Self::Calculated { geometry, .. } => {
                geometry.volume.check(Unit::CubicMillimetre)?;
                geometry.centre.check()
            }
            Self::Supplied {
                mass,
                centre_of_gravity,
                inertia,
            } => {
                mass.check(Unit::Kilogram)?;
                centre_of_gravity.check()?;
                inertia.check()
            }
        }
    }
}

fn finite(numbers: &[f64]) -> Result<(), BadValue> {
    numbers
        .iter()
        .find(|n| !n.is_finite())
        .map_or(Ok(()), |n| Err(BadValue::NotANumber(*n)))
}

fn explained(reason: &str) -> Result<(), BadValue> {
    if reason.trim().is_empty() {
        Err(BadValue::NoReason)
    } else {
        Ok(())
    }
}

impl Location {
    pub fn check(&self) -> Result<(), BadValue> {
        match self {
            Self::Known { at_mm, evidence } => finite(at_mm).and_then(|()| evidence.check()),
            Self::Unknown { reason } => explained(reason),
        }
    }
}

impl Inertia {
    pub fn check(&self) -> Result<(), BadValue> {
        match self {
            Self::Known {
                moments,
                products,
                about_mm,
                axes,
                evidence,
            } => {
                finite(&[*moments, *products, *about_mm, axes[0], axes[1], axes[2]].concat())?;
                evidence.check()
            }
            Self::Unknown { reason } => explained(reason),
        }
    }
}
