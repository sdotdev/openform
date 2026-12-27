//! What things are made of, and what they weigh.

use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};
use ts_rs::TS;

use crate::id::{FrictionId, MaterialId, PartId};
use crate::kinds::Point;
use crate::record::Revision;
use crate::value::{BadValue, Evidence, Obtained, Quantity, Range, Trust, Unit};

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(optional_fields)]
pub struct Material {
    pub id: MaterialId,
    pub name: String,
    pub family: MaterialFamily,
    /// The more general material this one is a case of: a brand's PLA is based on
    /// PLA, and the spool the user weighed is based on that brand's. It is only a
    /// link. A figure missing here is unknown, and is never borrowed from there.
    /// It need not be in the project, because it may be in the library only.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub based_on: Option<MaterialId>,
    /// The brand, when the numbers are for one product.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub maker: Option<String>,
    /// Every figure on record. [`Material::value`] picks the one to use, so a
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
    /// Where it breaks when pulled.
    TensileStrength,
    /// Where it starts to stay bent.
    YieldStrength,
    CompressiveStrength,
    BendingStrength,
    StretchAtBreak,
    PoissonsRatio,
    /// At rest, against itself. A [`FrictionPair`] holds it for two materials.
    Friction,
    ThermalExpansion,
    SofteningTemperature,
}

impl Property {
    pub fn unit(self) -> Unit {
        match self {
            Self::Density => Unit::KilogramPerCubicMillimetre,
            Self::Stiffness
            | Self::TensileStrength
            | Self::YieldStrength
            | Self::CompressiveStrength
            | Self::BendingStrength => Unit::NewtonPerSquareMillimetre,
            Self::StretchAtBreak | Self::PoissonsRatio | Self::Friction => Unit::Ratio,
            Self::ThermalExpansion => Unit::PerCelsius,
            Self::SofteningTemperature => Unit::Celsius,
        }
    }
}

impl Property {
    /// Checks that a value is in this property's unit, and is possible.
    pub fn check(self, value: &Quantity) -> Result<(), BadValue> {
        match self {
            Self::Density => value.check_positive(self.unit()),
            Self::PoissonsRatio => {
                value.check(self.unit())?;
                // Outside this, squeezing something would give energy back.
                let (low, high) = (-1.0, 0.5);
                match value.number() {
                    Some(number) if !(low..=high).contains(&number) => {
                        Err(BadValue::Impossible { number, low, high })
                    }
                    _ => Ok(()),
                }
            }
            Self::Stiffness
            | Self::TensileStrength
            | Self::YieldStrength
            | Self::CompressiveStrength
            | Self::BendingStrength
            | Self::StretchAtBreak
            | Self::Friction => value.check_not_negative(self.unit()),
            // Some things soften below 0 °C, and a few shrink as they warm.
            Self::ThermalExpansion | Self::SofteningTemperature => value.check(self.unit()),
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
    /// The water in wood, as a share of its dry weight. Its weight and strength
    /// mean little without it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub moisture: Option<f64>,
}

impl Reading {
    pub fn check(&self, property: Property) -> Result<(), BadValue> {
        property.check(&self.value)?;
        match self.moisture {
            Some(share) if !share.is_finite() => Err(BadValue::NotANumber(share)),
            Some(share) if share < 0.0 => Err(BadValue::Negative(share)),
            _ => Ok(()),
        }
    }
}

/// The moisture that figures for wood are compared at.
pub const USUAL_MOISTURE: f64 = 0.12;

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

impl std::fmt::Display for Direction {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(match self {
            Self::AlongGrain => "along the grain",
            Self::AcrossGrain => "across the grain",
            Self::AlongLayers => "along the printed layers",
            Self::AcrossLayers => "across the printed layers",
        })
    }
}

impl Material {
    /// The figure to use for a pull in this direction, or in any direction when
    /// it is absent. It never stands in a figure for another direction: wood and
    /// prints can be ten times weaker one way than the other.
    ///
    /// When there are figures at several moistures, it is the one at 12 %.
    pub fn value(&self, property: Property, direction: Option<Direction>) -> Quantity {
        let readings = self
            .properties
            .get(&property)
            .map_or(&[][..], Vec::as_slice);
        let of = |wanted: Option<Direction>| {
            let mut all: Vec<&Reading> =
                readings.iter().filter(|r| r.direction == wanted).collect();
            let known = |r: &&&Reading| r.value.trust().is_some();
            let mut wet = all.iter().filter(known).map(|r| r.moisture);
            let first = wet.next();
            if wet.any(|m| Some(m) != first) {
                all.retain(|r| {
                    r.moisture
                        .is_some_and(|m| (m - USUAL_MOISTURE).abs() < 1e-9)
                });
                if all.is_empty() {
                    return Err("It is known at several moistures, and none of them is 12 %.");
                }
            }
            Ok(Quantity::best(all.into_iter().map(|r| &r.value)))
        };
        let (exact, anyway) = match (direction.map_or(Ok(None), |d| of(Some(d))), of(None)) {
            (Ok(exact), Ok(anyway)) => (exact, anyway),
            (Err(why), _) | (_, Err(why)) => return Quantity::unknown(why),
        };
        if let Some(known) = [exact, anyway]
            .into_iter()
            .flatten()
            .find(|q| q.trust().is_some())
        {
            return known.clone();
        }
        let elsewhere = readings
            .iter()
            .find(|r| r.value.trust().is_some())
            .and_then(|r| r.direction);
        match (elsewhere, exact.or(anyway)) {
            (Some(other), _) => Quantity::unknown(match direction {
                Some(wanted) => format!("It is known only {other}, not {wanted}."),
                None => format!("It depends on the direction. It is known {other}."),
            }),
            (None, Some(unknown)) => unknown.clone(),
            (None, None) => Quantity::unknown("There is no figure on record."),
        }
    }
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
        /// What one piece weighs, from the scales, the slicer or openform's own
        /// estimate for a print. The most trusted one is used, before volume and
        /// density. The rest is kept, as for a material.
        masses: Vec<MassOnRecord>,
    },
    /// Weighed, or taken from a datasheet, as for a motor or a battery.
    Supplied {
        mass: Quantity,
        centre_of_gravity: Location,
        inertia: Inertia,
    },
}

/// What one piece weighed, as it was then.
///
/// It counts only while the part is still what it was made for. When the part is
/// changed back, it counts again.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
pub struct MassOnRecord {
    pub mass: Quantity,
    /// A fingerprint of the material, process and shape. For a sliced or estimated
    /// mass, the density used is in it too. Only the core fills it in. Send it
    /// empty to say that the part was weighed again, and as it was otherwise.
    pub made_for: Revision,
}

impl MassOnRecord {
    /// Whether it came from the density, and so is wrong when that changes.
    pub fn uses_density(&self) -> bool {
        match &self.mass {
            Quantity::Known { evidence, .. } => matches!(
                evidence.obtained,
                Obtained::Sliced | Obtained::Estimate | Obtained::Calculated
            ),
            Quantity::Unknown { .. } => false,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(tag = "process", rename_all = "snake_case")]
pub enum Process {
    /// Filled right through: machined, cast, moulded or cut.
    Solid,
    /// Not solid inside. Without settings, its mass is unknown.
    Printed {
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[ts(optional)]
        settings: Option<PrintSettings>,
    },
}

/// What the user asks the printer for. These are choices, not measurements.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
pub struct PrintSettings {
    pub layer_mm: f64,
    pub line_mm: f64,
    pub walls: u32,
    pub top_layers: u32,
    pub bottom_layers: u32,
    /// From 0 to 1.
    pub infill: f64,
    pub supports: bool,
}

/// Two different materials that touch.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
pub struct FrictionPair {
    pub id: FrictionId,
    pub materials: [MaterialId; 2],
    /// Every figure on record, as for a material. A ratio.
    pub at_rest: Vec<Quantity>,
    pub sliding: Vec<Quantity>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
pub struct Geometry {
    /// The volume of the outer shape.
    pub volume: Quantity,
    pub centre: Location,
    pub volume_inertia: VolumeInertia,
}

/// The moments of a shape's volume about its own centre, along the part's axes, in
/// mm⁵. Times the density in kg/mm³, they are moments of inertia in kg·mm².
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(tag = "state", rename_all = "snake_case")]
pub enum VolumeInertia {
    Known {
        /// About x, y and z.
        moments: Point,
        /// The positive integrals of xy, xz and yz.
        products: Point,
        evidence: Evidence,
    },
    Unknown {
        reason: String,
    },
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
    /// At least this much. Where a mass has a range, its low end counts.
    pub known_kg: f64,
    pub unknown_parts: Vec<UnknownPieces>,
    /// Pieces that are not placed. Their mass may well be known, but the centre
    /// and the inertia of the whole are not.
    pub unplaced_parts: Vec<UnknownPieces>,
    pub centre: TotalCentre,
    pub inertia: TotalInertia,
}

/// Where the whole product balances, with every joint at zero.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(tag = "state", rename_all = "snake_case")]
pub enum TotalCentre {
    Known { at_mm: Point, trust: Trust },
    Unknown { reason: String },
}

/// About the centre of the whole, along the product's axes, in kg·mm².
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(tag = "state", rename_all = "snake_case")]
pub enum TotalInertia {
    Known {
        moments: Point,
        /// The positive integrals of xy, xz and yz.
        products: Point,
        trust: Trust,
    },
    Unknown {
        reason: String,
    },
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
pub struct UnknownPieces {
    pub part_id: PartId,
    /// How many of its pieces. A part can be used eight times and placed twice.
    pub count: u32,
    pub reason: String,
}

impl PrintSettings {
    pub fn check(&self) -> Result<(), BadValue> {
        finite(&[self.layer_mm, self.line_mm, self.infill])?;
        for size in [self.layer_mm, self.line_mm] {
            if size <= 0.0 {
                return Err(BadValue::NotPositive(size));
            }
        }
        match self.infill {
            share if share < 0.0 => Err(BadValue::Negative(share)),
            share if share > 1.0 => Err(BadValue::MoreThanAll(share)),
            _ => Ok(()),
        }
    }
}

impl FrictionPair {
    pub fn check(&self) -> Result<(), BadValue> {
        self.at_rest
            .iter()
            .chain(&self.sliding)
            .try_for_each(|q| q.check_not_negative(Unit::Ratio))
    }

    /// The most trusted figure for the pair, or why there is none.
    pub fn value(&self, sliding: bool) -> Quantity {
        let all = if sliding {
            &self.sliding
        } else {
            &self.at_rest
        };
        Quantity::best(all)
            .cloned()
            .unwrap_or_else(|| Quantity::unknown("There is no figure on record."))
    }
}

impl MassProperties {
    /// The most trusted mass on record that still fits, when there is one.
    pub fn on_record(&self, fits: impl Fn(&MassOnRecord) -> bool) -> Option<&Quantity> {
        let all: Vec<&Quantity> = match self {
            Self::Calculated { masses, .. } => {
                masses.iter().filter(|m| fits(m)).map(|m| &m.mass).collect()
            }
            Self::Supplied { mass, .. } => vec![mass],
        };
        Quantity::best(all).filter(|q| q.trust().is_some())
    }

    pub fn check(&self) -> Result<(), BadValue> {
        match self {
            Self::Calculated {
                geometry,
                process,
                masses,
                ..
            } => {
                if let Process::Printed {
                    settings: Some(settings),
                } = process
                {
                    settings.check()?;
                }
                geometry.volume.check_positive(Unit::CubicMillimetre)?;
                geometry.volume_inertia.check()?;
                for MassOnRecord { mass, .. } in masses {
                    mass.check_positive(Unit::Kilogram)?;
                }
                geometry.centre.check()
            }
            Self::Supplied {
                mass,
                centre_of_gravity,
                inertia,
            } => {
                mass.check_positive(Unit::Kilogram)?;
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

/// Allows for the rounding in figures copied from a datasheet.
const SLACK: f64 = 1e-6;

fn square(axes: &[Point; 3]) -> Result<(), BadValue> {
    let dot = |a: &Point, b: &Point| a.iter().zip(b).map(|(x, y)| x * y).sum::<f64>();
    for (i, a) in axes.iter().enumerate() {
        for (j, b) in axes.iter().enumerate().skip(i) {
            let expected = if i == j { 1.0 } else { 0.0 };
            if (dot(a, b) - expected).abs() > SLACK {
                return Err(BadValue::BadAxes);
            }
        }
    }
    Ok(())
}

/// No principal moment of a real object is more than the other two together.
///
/// That holds exactly when the matrix of its second moments, the integrals of
/// x², xy and so on, is positive semidefinite, which needs no eigenvalues.
fn possible([ixx, iyy, izz]: &Point, [xy, xz, yz]: &Point) -> Result<(), BadValue> {
    let size = ixx + iyy + izz;
    // Zero would mean a single point, which nothing real is.
    if size <= 0.0 {
        return Err(BadValue::BadInertia);
    }
    let [xy, xz, yz] = [xy, xz, yz].map(|n| n / size);
    let [xx, yy, zz] = [ixx, iyy, izz].map(|n| 0.5 - n / size);
    let minors = [
        xx,
        yy,
        zz,
        xx * yy - xy * xy,
        xx * zz - xz * xz,
        yy * zz - yz * yz,
        xx * (yy * zz - yz * yz) - xy * (xy * zz - yz * xz) + xz * (xy * yz - yy * xz),
    ];
    if minors.iter().all(|m| *m >= -SLACK) {
        Ok(())
    } else {
        Err(BadValue::BadInertia)
    }
}

fn explained(reason: &str) -> Result<(), BadValue> {
    if reason.trim().is_empty() {
        Err(BadValue::NoReason)
    } else {
        Ok(())
    }
}

impl Location {
    /// The evidence, when there is a figure to have any.
    pub fn evidence_mut(&mut self) -> Option<&mut Evidence> {
        match self {
            Self::Known { evidence, .. } => Some(evidence),
            Self::Unknown { .. } => None,
        }
    }

    pub fn check(&self) -> Result<(), BadValue> {
        match self {
            Self::Known { at_mm, evidence } => finite(at_mm).and_then(|()| evidence.check()),
            Self::Unknown { reason } => explained(reason),
        }
    }
}

impl VolumeInertia {
    pub fn check(&self) -> Result<(), BadValue> {
        match self {
            Self::Known {
                moments,
                products,
                evidence,
            } => {
                finite(&[*moments, *products].concat())?;
                possible(moments, products)?;
                evidence.check()
            }
            Self::Unknown { reason } => explained(reason),
        }
    }
}

impl Inertia {
    /// The evidence, when there is a figure to have any.
    pub fn evidence_mut(&mut self) -> Option<&mut Evidence> {
        match self {
            Self::Known { evidence, .. } => Some(evidence),
            Self::Unknown { .. } => None,
        }
    }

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
                square(axes)?;
                possible(moments, products)?;
                evidence.check()
            }
            Self::Unknown { reason } => explained(reason),
        }
    }
}
