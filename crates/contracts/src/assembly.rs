//! How a product is put together: which pieces there are, where they sit, what
//! turns, and what is wired to what.
//!
//! Positions and axes are in the product's own space, with every joint at zero.

use serde::{Deserialize, Serialize};
use ts_rs::TS;

use crate::id::{InstanceId, JointId, PartId, PinId, WireId};
use crate::kinds::Point;
use crate::material::Location;
use crate::simulation::JointAt;
use crate::value::{BadValue, Quantity, Unit};

/// One real piece of a part. A product with three servos has one servo part and
/// up to three instances of it. Screws and glue can stay without any.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
pub struct Instance {
    pub id: InstanceId,
    pub part_id: PartId,
    /// Such as "Shoulder servo".
    pub name: String,
    pub place: Place,
    /// Held still by something outside the product, such as a base on a desk. A
    /// piece that no chain of joints ties to a held one is loose.
    pub held: bool,
    /// Only for a rubber band, a string or a spring: what it runs between. Its
    /// `place` is then not used.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub strung: Option<Strung>,
}

/// A line that runs from piece to piece and pulls its ends together.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(optional_fields)]
pub struct Strung {
    /// At least two. The first and last are its ends, and those between are what
    /// it runs over, such as a pulley, or what rests in it, such as a ball.
    pub path: Vec<Tie>,
    /// A motor's joint that winds it up, as a spool does.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub winds: Option<Winds>,
    /// The last end lets go when this joint gets to this position, as a trigger does.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub lets_go: Option<JointAt>,
}

/// A spot on a piece, in that piece's part's own space.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
pub struct Tie {
    pub instance_id: InstanceId,
    pub at_mm: Point,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
pub struct Winds {
    pub joint_id: JointId,
    /// Of the spool. The line gets this much times the angle in radians shorter.
    pub radius_mm: f64,
}

/// A piece can be wired before anyone knows where it goes.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(tag = "state", rename_all = "snake_case")]
pub enum Place {
    Known {
        /// Where the part's own origin is.
        at_mm: Point,
        /// How it is turned, as a unit quaternion: x, y, z, w.
        turn: [f64; 4],
    },
    Unknown {
        reason: String,
    },
}

/// Lets `child` move against `parent`. Each instance is the child of at most one
/// joint, and joints never form a ring, so every piece has one position.
/// Closed linkages need a later format.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(optional_fields)]
pub struct Joint {
    pub id: JointId,
    pub name: String,
    pub parent: InstanceId,
    pub child: InstanceId,
    pub moves: Motion,
    /// Absent when it moves only by hand or by gravity.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub driven_by: Option<Drive>,
    /// Geared to another joint: this one is at `ratio` × that one. Both are at
    /// zero as drawn, so there is no offset. A motor drives the other one.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub follows: Option<Follows>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
pub struct Follows {
    pub joint: JointId,
    /// Below zero when it turns the other way, as two meshing gears do. For a
    /// sliding joint that follows a turning one (a rack), in mm for each degree.
    pub ratio: f64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(tag = "motion", rename_all = "snake_case")]
pub enum Motion {
    /// Screwed or glued together.
    Fixed,
    /// Turns about a line. Positive follows the right hand's fingers when the
    /// thumb points along `axis`.
    Turns {
        about_mm: Point,
        /// A unit vector.
        axis: Point,
        /// In degrees. Unknown when it is not yet decided where it stops.
        lowest: Quantity,
        highest: Quantity,
        /// The torque it takes to keep it turning, in N·mm.
        friction: Quantity,
        /// The torque it takes to start it, which is often more.
        to_start: Quantity,
    },
    /// Slides along a line, in mm.
    Slides {
        /// A unit vector.
        axis: Point,
        lowest: Quantity,
        highest: Quantity,
        /// The force it takes to keep it sliding, in N.
        friction: Quantity,
        to_start: Quantity,
    },
}

/// The joint is at `ratio` × the motor's own position + `offset`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
pub struct Drive {
    /// An instance whose part has an actuator.
    pub motor: InstanceId,
    /// 1 when the arm sits straight on the servo. Below 1 for gears that slow it
    /// down, and negative when they turn it round. For a turning motor on a
    /// sliding joint, in mm for each degree.
    pub ratio: f64,
    /// In degrees or mm, as the joint.
    pub offset: f64,
    /// The share of the motor's torque that arrives. Unknown is not 1.
    pub efficiency: Quantity,
}

// Electrical -----------------------------------------------------------------

/// A place on a part where a wire can go. Its id is unique within the part.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
pub struct Pin {
    pub id: PinId,
    /// As printed on the part, such as "~9" or "GND".
    pub label: String,
    pub role: PinRole,
    /// What else it can do, such as `pwm`.
    pub can: Vec<PinAbility>,
    /// What it gives, or what it expects, with the range it accepts.
    pub volts: Quantity,
    /// The most it can give, or the most it draws.
    pub max_amps: Quantity,
    /// Where it is on the part, so that an arrow can point at it.
    pub place: Location,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
pub enum PinRole {
    Ground,
    /// Gives power.
    Source,
    /// Takes power.
    Supply,
    Output,
    Input,
    /// Set by the firmware, as most pins of a board are.
    InputOrOutput,
    /// Neither, such as the legs of a resistor or a button.
    Passive,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
pub enum PinAbility {
    AnalogIn,
    AnalogOut,
    Pwm,
    I2cData,
    I2cClock,
    SpiData,
    SpiClock,
    SpiSelect,
    SerialSend,
    SerialReceive,
    Interrupt,
}

/// Pins joined by wires are one net, however many wires it takes.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(optional_fields)]
pub struct Wire {
    pub id: WireId,
    pub from: PinAt,
    pub to: PinAt,
    /// Such as "red". For the drawing only.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub colour: Option<String>,
    /// Points the wire goes through on its way, in mm and in the same coordinates as where the
    /// pieces are. For the drawing only.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub via: Option<Vec<[f64; 3]>>,
    /// For each point of `via` in turn, the piece it is tied to and moves with, or null where it
    /// stays put. A wire along a moving part needs this. `via` then says where the points are as built.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub via_on: Option<Vec<Option<InstanceId>>>,
}

#[derive(Debug, Clone, PartialEq, Eq, Hash, Serialize, Deserialize, TS)]
pub struct PinAt {
    pub instance_id: InstanceId,
    pub pin_id: PinId,
}

/// Pins that share a limit, such as all of a chip's, or everything on its 5 V.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
pub struct SharedLimit {
    /// Such as "All pins of the chip".
    pub name: String,
    pub pins: Vec<PinId>,
    /// For all of them together.
    pub max_amps: Quantity,
}

/// A value that a twin model reads.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum Setting {
    /// Such as a resistance.
    Measured {
        value: Quantity,
    },
    /// Such as an I2C address, or how many characters fit in a row.
    Whole {
        value: i32,
    },
    /// Such as "common_anode".
    Word {
        value: String,
    },
    Yes {
        value: bool,
    },
}

/// What a motor or servo can do.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
pub struct Actuator {
    pub moves: ActuatorMotion,
    pub control: Control,
    /// One for each voltage the maker gives figures for.
    pub ratings: Vec<Rating>,
    /// What its own moving parts add, as felt at its output: in kg·mm² when it
    /// turns, and in kg when it slides. Gears make this large.
    pub inertia: Quantity,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
pub enum ActuatorMotion {
    /// Strength is a torque in N·mm, and speed is in degrees a second.
    Turns,
    /// Strength is a force in N, and speed is in mm a second.
    Slides,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(tag = "control", rename_all = "snake_case")]
pub enum Control {
    /// Speed follows the voltage, as in a plain DC motor.
    Voltage,
    /// It goes to a position set by the length of a pulse, as a servo does.
    Pulse {
        /// In seconds, with the position each one stands for.
        shortest: Quantity,
        position_at_shortest: Quantity,
        longest: Quantity,
        position_at_longest: Quantity,
        /// Pulses outside these two are ignored.
        shortest_accepted: Quantity,
        longest_accepted: Quantity,
        /// Without a pulse for this long, it lets go.
        longest_gap: Quantity,
        /// A change smaller than this does not move it.
        dead_band: Quantity,
    },
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
pub struct Rating {
    pub volts: Quantity,
    /// The load at which it stops.
    pub stall_strength: Quantity,
    /// With nothing to move.
    pub free_speed: Quantity,
    pub free_amps: Quantity,
    pub stall_amps: Quantity,
    /// Powered, and holding still with no load.
    pub idle_amps: Quantity,
}

// Checks ---------------------------------------------------------------------

/// Allows for rounding in figures that were typed or exported.
const SLACK: f64 = 1e-6;

pub(crate) fn unit_length(numbers: &[f64]) -> Result<(), BadValue> {
    let length = numbers.iter().map(|n| n * n).sum::<f64>().sqrt();
    if (length - 1.0).abs() <= SLACK {
        Ok(())
    } else {
        Err(BadValue::NotUnitLength(length))
    }
}

fn finite(numbers: &[f64]) -> Result<(), BadValue> {
    match numbers.iter().find(|n| !n.is_finite()) {
        Some(n) => Err(BadValue::NotANumber(*n)),
        None => Ok(()),
    }
}

/// Both ends may be unknown, but known ends must be the right way round.
fn in_order(low: &Quantity, high: &Quantity) -> Result<(), BadValue> {
    match (low.number(), high.number()) {
        (Some(low), Some(high)) if low >= high => Err(BadValue::WrongOrder { low, high }),
        _ => Ok(()),
    }
}

fn at_most(low: &Quantity, high: &Quantity) -> Result<(), BadValue> {
    match (low.number(), high.number()) {
        (Some(low), Some(high)) if low > high => Err(BadValue::WrongOrder { low, high }),
        _ => Ok(()),
    }
}

impl Place {
    pub fn check(&self) -> Result<(), BadValue> {
        match self {
            Self::Known { at_mm, turn } => finite(at_mm).and_then(|()| unit_length(turn)),
            Self::Unknown { reason } if reason.trim().is_empty() => Err(BadValue::NoReason),
            Self::Unknown { .. } => Ok(()),
        }
    }
}

impl Joint {
    pub fn check(&self) -> Result<(), BadValue> {
        let line = |axis: &Point, low: &Quantity, high: &Quantity, unit| {
            unit_length(axis)?;
            low.check(unit)?;
            high.check(unit)?;
            in_order(low, high)
        };
        match &self.moves {
            Motion::Fixed if self.driven_by.is_some() => return Err(BadValue::FixedAndDriven),
            Motion::Fixed => {}
            Motion::Turns {
                about_mm,
                axis,
                lowest,
                highest,
                friction,
                to_start,
            } => {
                finite(about_mm)?;
                line(axis, lowest, highest, Unit::Degree)?;
                friction.check_not_negative(Unit::NewtonMillimetre)?;
                to_start.check_not_negative(Unit::NewtonMillimetre)?;
            }
            Motion::Slides {
                axis,
                lowest,
                highest,
                friction,
                to_start,
            } => {
                line(axis, lowest, highest, Unit::Millimetre)?;
                friction.check_not_negative(Unit::Newton)?;
                to_start.check_not_negative(Unit::Newton)?;
            }
        }
        if let Some(drive) = &self.driven_by {
            finite(&[drive.ratio, drive.offset])?;
            if drive.ratio == 0.0 {
                return Err(BadValue::NoRatio);
            }
            drive.efficiency.check_positive(Unit::Ratio)?;
            if let Some(share) = drive.efficiency.number()
                && share > 1.0
            {
                return Err(BadValue::MoreThanAll(share));
            }
        }
        Ok(())
    }
}

impl Pin {
    pub fn check(&self) -> Result<(), BadValue> {
        self.volts.check(Unit::Volt)?;
        self.max_amps.check_not_negative(Unit::Ampere)?;
        self.place.check()
    }
}

impl Actuator {
    pub fn check(&self) -> Result<(), BadValue> {
        let (strength, speed, position, inertia) = match self.moves {
            ActuatorMotion::Turns => (
                Unit::NewtonMillimetre,
                Unit::DegreePerSecond,
                Unit::Degree,
                Unit::KilogramSquareMillimetre,
            ),
            ActuatorMotion::Slides => (
                Unit::Newton,
                Unit::MillimetrePerSecond,
                Unit::Millimetre,
                Unit::Kilogram,
            ),
        };
        if let Control::Pulse {
            shortest,
            position_at_shortest,
            longest,
            position_at_longest,
            shortest_accepted,
            longest_accepted,
            longest_gap,
            dead_band,
        } = &self.control
        {
            for time in [shortest_accepted, longest_accepted, longest_gap] {
                time.check_positive(Unit::Second)?;
            }
            dead_band.check_not_negative(Unit::Second)?;
            at_most(shortest_accepted, shortest)?;
            at_most(longest, longest_accepted)?;
            shortest.check_positive(Unit::Second)?;
            longest.check_positive(Unit::Second)?;
            in_order(shortest, longest)?;
            position_at_shortest.check(position)?;
            position_at_longest.check(position)?;
        }
        self.inertia.check_not_negative(inertia)?;
        for rating in &self.ratings {
            rating.volts.check_positive(Unit::Volt)?;
            rating.stall_strength.check_positive(strength)?;
            rating.free_speed.check_positive(speed)?;
            for amps in [&rating.free_amps, &rating.stall_amps, &rating.idle_amps] {
                amps.check_not_negative(Unit::Ampere)?;
            }
        }
        Ok(())
    }
}
