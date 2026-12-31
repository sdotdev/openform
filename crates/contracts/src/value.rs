//! Numbers that say where they came from, or why they are missing.

use serde::{Deserialize, Serialize};
use ts_rs::TS;

use crate::id::SourceId;

/// The only units that are stored. Others are converted on the way in, by the
/// units module in `openform-core`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, TS)]
pub enum Unit {
    #[serde(rename = "mm")]
    Millimetre,
    #[serde(rename = "mm2")]
    SquareMillimetre,
    #[serde(rename = "mm3")]
    CubicMillimetre,
    #[serde(rename = "kg")]
    Kilogram,
    #[serde(rename = "kg/mm3")]
    KilogramPerCubicMillimetre,
    #[serde(rename = "kg*mm2")]
    KilogramSquareMillimetre,
    #[serde(rename = "s")]
    Second,
    #[serde(rename = "N")]
    Newton,
    #[serde(rename = "N*mm")]
    NewtonMillimetre,
    /// The same size as a megapascal.
    #[serde(rename = "N/mm2")]
    NewtonPerSquareMillimetre,
    #[serde(rename = "mm/s")]
    MillimetrePerSecond,
    #[serde(rename = "deg")]
    Degree,
    #[serde(rename = "deg/s")]
    DegreePerSecond,
    #[serde(rename = "V")]
    Volt,
    #[serde(rename = "A")]
    Ampere,
    #[serde(rename = "ohm")]
    Ohm,
    #[serde(rename = "degC")]
    Celsius,
    #[serde(rename = "1/degC")]
    PerCelsius,
    /// A plain ratio, such as friction. A percentage is stored as 0.05, not 5.
    #[serde(rename = "1")]
    Ratio,
}

impl std::fmt::Display for Unit {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(match self {
            Self::Millimetre => "mm",
            Self::SquareMillimetre => "mm²",
            Self::CubicMillimetre => "mm³",
            Self::Kilogram => "kg",
            Self::KilogramPerCubicMillimetre => "kg/mm³",
            Self::KilogramSquareMillimetre => "kg·mm²",
            Self::Second => "s",
            Self::Newton => "N",
            Self::NewtonMillimetre => "N·mm",
            Self::NewtonPerSquareMillimetre => "N/mm²",
            Self::MillimetrePerSecond => "mm/s",
            Self::Degree => "°",
            Self::DegreePerSecond => "°/s",
            Self::Volt => "V",
            Self::Ampere => "A",
            Self::Ohm => "Ω",
            Self::Celsius => "°C",
            Self::PerCelsius => "1/°C",
            Self::Ratio => "(ratio)",
        })
    }
}

/// A number, or an honest "not known". Zero and null never mean unknown.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(tag = "state", rename_all = "snake_case")]
#[ts(optional_fields)]
pub enum Quantity {
    Known {
        number: f64,
        unit: Unit,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        range: Option<Range>,
        evidence: Evidence,
    },
    Unknown {
        /// Plain words, such as "the datasheet does not give it".
        reason: String,
    },
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize, TS)]
pub struct Range {
    pub low: f64,
    pub high: f64,
}

/// Who gave the number is kept apart from how they got it. An agent that read a
/// datasheet is `agent` and `datasheet`.
///
/// An agent never fills in `supplied_by` or `confirmed_by_user`, nor who made a
/// `project.changed` event. The core does, from who made the call. Otherwise an
/// agent could write "user".
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(optional_fields)]
pub struct Evidence {
    pub supplied_by: Supplier,
    pub obtained: Obtained,
    /// The document, web address or tool. Absent only for a user's own figure.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub source: Option<String>,
    /// The same source in the library's list, so that everything from it can be
    /// found, and removed if its licence turns out to be wrong.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub source_id: Option<SourceId>,
    /// The figure as the source gives it, such as "0.284 lb/in³, table 2.3.1.0",
    /// so that it can be compared with the page after a change of units.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub as_printed: Option<String>,
    /// When it was measured or read, as in "2026-12-27".
    #[ts(type = "string")]
    pub date: jiff::civil::Date,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub licence: Option<String>,
    /// Such as "23 °C, dry, printed flat".
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub conditions: Option<String>,
    /// The day the user compared the figure with its source and agreed.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(type = "string")]
    pub confirmed_by_user: Option<jiff::civil::Date>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
pub enum Supplier {
    User,
    Manufacturer,
    PublishedReference,
    Agent,
    /// openform worked it out itself, such as a volume from a shape. Only the core
    /// can say so.
    Openform,
    /// Someone who changed the project's files while an agent was at work. That can
    /// have been the agent or the user, and openform cannot know which.
    Outside,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
pub enum Obtained {
    Measured,
    Datasheet,
    Reference,
    /// Worked out exactly from something else.
    Calculated,
    /// Reported by the program that prepares a print.
    Sliced,
    Estimate,
}

/// How far to trust a number. The first is the best.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
pub enum Trust {
    UserMeasured,
    /// Exact, so it is as good as what it was worked out from.
    Calculated,
    MakerDatasheet,
    PublishedReference,
    Sliced,
    Estimate,
}

impl Evidence {
    pub fn trust(&self) -> Trust {
        // An agent can misread a datasheet, or make one up.
        if matches!(self.supplied_by, Supplier::Agent | Supplier::Outside)
            && self.confirmed_by_user.is_none()
        {
            return Trust::Estimate;
        }
        match (self.obtained, self.supplied_by) {
            (Obtained::Measured, Supplier::User) => Trust::UserMeasured,
            (Obtained::Measured, Supplier::Manufacturer) | (Obtained::Datasheet, _) => {
                Trust::MakerDatasheet
            }
            (Obtained::Measured, Supplier::PublishedReference) | (Obtained::Reference, _) => {
                Trust::PublishedReference
            }
            // An agent has no scales, so nobody can confirm that it measured.
            (Obtained::Calculated, Supplier::Openform) => Trust::Calculated,
            (Obtained::Sliced, _) => Trust::Sliced,
            (Obtained::Measured, Supplier::Agent | Supplier::Outside | Supplier::Openform)
            | (Obtained::Calculated | Obtained::Estimate, _) => Trust::Estimate,
        }
    }
}

#[derive(Debug, Clone, PartialEq, thiserror::Error)]
pub enum BadValue {
    #[error("expected {expected}, but the value is in {found}")]
    WrongUnit { expected: Unit, found: Unit },
    #[error("{0} is not a usable number")]
    NotANumber(f64),
    #[error("{number} is outside its own range, {low} to {high}")]
    OutsideRange { number: f64, low: f64, high: f64 },
    #[error("{0} is not possible here, because it must be more than zero")]
    NotPositive(f64),
    #[error("{0} is not possible here, because it cannot be less than zero")]
    Negative(f64),
    #[error("the three axes must each have length 1 and be square to each other")]
    BadAxes,
    #[error("a direction must have length 1, and this has length {0}")]
    NotUnitLength(f64),
    #[error("the lowest, {low}, must be below the highest, {high}")]
    WrongOrder { low: f64, high: f64 },
    #[error("{number} is not possible here, because it must be from {low} to {high}")]
    Impossible { number: f64, low: f64, high: f64 },
    #[error(
        "a check needs \"instance_id\", \"field\" and \"equals\", \"min\", \"max\" or \"contains\", or only \"contains\""
    )]
    EmptyCheck,
    #[error("a ratio of zero would move nothing")]
    NoRatio,
    #[error("a fixed joint cannot be driven by a motor")]
    FixedAndDriven,
    #[error("{0} is more than all of it")]
    MoreThanAll(f64),
    #[error("no real object can have this moment of inertia")]
    BadInertia,
    #[error("an unknown value must say why it is unknown")]
    NoReason,
    #[error(
        "a figure from an agent or from openform must name its source, also when it takes the place of a figure of the user's that has none. Say where the new one comes from"
    )]
    NoSource,
}

impl Quantity {
    /// The evidence, when there is a figure to have any.
    pub fn evidence_mut(&mut self) -> Option<&mut Evidence> {
        match self {
            Self::Known { evidence, .. } => Some(evidence),
            Self::Unknown { .. } => None,
        }
    }

    pub fn unknown(reason: impl Into<String>) -> Self {
        Self::Unknown {
            reason: reason.into(),
        }
    }

    pub fn number(&self) -> Option<f64> {
        match self {
            Self::Known { number, .. } => Some(*number),
            Self::Unknown { .. } => None,
        }
    }

    /// Checks the value and that it is in the unit its place calls for.
    pub fn check(&self, expected: Unit) -> Result<(), BadValue> {
        match self {
            Self::Unknown { reason } if reason.trim().is_empty() => Err(BadValue::NoReason),
            Self::Unknown { .. } => Ok(()),
            Self::Known {
                number,
                unit,
                range,
                evidence,
            } => {
                if *unit != expected {
                    return Err(BadValue::WrongUnit {
                        expected,
                        found: *unit,
                    });
                }
                let ends = range.map_or([*number; 2], |r| [r.low, r.high]);
                if let Some(bad) = [*number, ends[0], ends[1]]
                    .into_iter()
                    .find(|n| !n.is_finite())
                {
                    return Err(BadValue::NotANumber(bad));
                }
                if !(ends[0] <= *number && *number <= ends[1]) {
                    return Err(BadValue::OutsideRange {
                        number: *number,
                        low: ends[0],
                        high: ends[1],
                    });
                }
                evidence.check()
            }
        }
    }

    /// As [`Quantity::check`], for a mass, a volume or a density. Zero would
    /// otherwise pass as a figure when it means that nobody knows.
    pub fn check_positive(&self, expected: Unit) -> Result<(), BadValue> {
        self.check_not_negative(expected)?;
        match self {
            Self::Known { number, .. } if *number == 0.0 => Err(BadValue::NotPositive(*number)),
            _ => Ok(()),
        }
    }

    pub fn check_not_negative(&self, expected: Unit) -> Result<(), BadValue> {
        self.check(expected)?;
        match self {
            Self::Known { number, range, .. } => {
                let lowest = range.map_or(*number, |r| r.low);
                if lowest < 0.0 {
                    Err(BadValue::Negative(lowest))
                } else {
                    Ok(())
                }
            }
            Self::Unknown { .. } => Ok(()),
        }
    }

    pub fn trust(&self) -> Option<Trust> {
        match self {
            Self::Known { evidence, .. } => Some(evidence.trust()),
            Self::Unknown { .. } => None,
        }
    }

    /// The value to use when several are on record: the most trusted, and among
    /// equals the newest. An unknown is chosen only when nothing is known.
    ///
    /// Private to this crate, because it does not look at direction.
    /// [`Material::value`](crate::material::Material::value) does.
    pub(crate) fn best<'a>(all: impl IntoIterator<Item = &'a Self>) -> Option<&'a Self> {
        all.into_iter().min_by_key(|q| match q {
            Self::Known { evidence, .. } => (
                0,
                Some(evidence.trust()),
                Some(std::cmp::Reverse(evidence.date)),
            ),
            Self::Unknown { .. } => (1, None, None),
        })
    }
}

impl Evidence {
    pub fn check(&self) -> Result<(), BadValue> {
        let named = self.source.as_deref().is_some_and(|s| !s.trim().is_empty());
        if named || self.supplied_by == Supplier::User {
            Ok(())
        } else {
            Err(BadValue::NoSource)
        }
    }
}
