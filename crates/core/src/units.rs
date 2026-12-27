//! The one place that converts units.
//!
//! Everything is stored in mm, kg, s, N and °C ([`Unit`]). A number in another
//! unit is converted here on its way in, and one that measures something else
//! is refused.
//!
//! One trap: a newton is a kg·m/s², so multiplying stored kilograms by stored
//! millimetres gives a torque a thousand times too large. Use [`weight`],
//! [`force`] and [`turning_force`] instead of writing that product anywhere.

use openform_contracts::value::Unit;

#[derive(Debug, Clone, PartialEq, thiserror::Error)]
pub enum BadUnit {
    #[error("openform does not know the unit \"{0}\"")]
    Unknown(String),
    #[error("\"{given}\" cannot be turned into {wanted}, because they measure different things")]
    Mismatch { given: String, wanted: Unit },
    #[error("{0} is not a usable number")]
    NotANumber(f64),
}

/// To convert, take away `zero`, then multiply by `times` and divide by `over`.
/// Whole numbers in both keep 2.7 g/cm³ at exactly 2.7e-6 kg/mm³.
struct Scale {
    names: &'static [&'static str],
    stored: Unit,
    times: f64,
    over: f64,
    zero: f64,
}

const fn scale(names: &'static [&'static str], stored: Unit, times: f64, over: f64) -> Scale {
    Scale {
        names,
        stored,
        times,
        over,
        zero: 0.0,
    }
}

const INCH: f64 = 25.4;
const POUND: f64 = 0.453_592_37;
/// Newtons for each kilogram, by definition.
const GRAVITY: f64 = 9.806_65;

const SCALES: &[Scale] = &[
    scale(&["mm"], Unit::Millimetre, 1.0, 1.0),
    scale(&["um", "µm", "μm"], Unit::Millimetre, 1.0, 1e3),
    scale(&["cm"], Unit::Millimetre, 10.0, 1.0),
    scale(&["m"], Unit::Millimetre, 1e3, 1.0),
    scale(&["in", "\""], Unit::Millimetre, INCH, 1.0),
    scale(&["ft", "'"], Unit::Millimetre, INCH * 12.0, 1.0),
    scale(&["mm2"], Unit::SquareMillimetre, 1.0, 1.0),
    scale(&["cm2"], Unit::SquareMillimetre, 1e2, 1.0),
    scale(&["m2"], Unit::SquareMillimetre, 1e6, 1.0),
    scale(&["in2"], Unit::SquareMillimetre, INCH * INCH, 1.0),
    scale(&["mm3"], Unit::CubicMillimetre, 1.0, 1.0),
    scale(&["cm3", "ml", "mL"], Unit::CubicMillimetre, 1e3, 1.0),
    scale(&["l", "L"], Unit::CubicMillimetre, 1e6, 1.0),
    scale(&["m3"], Unit::CubicMillimetre, 1e9, 1.0),
    scale(&["in3"], Unit::CubicMillimetre, INCH * INCH * INCH, 1.0),
    scale(&["kg"], Unit::Kilogram, 1.0, 1.0),
    scale(&["g"], Unit::Kilogram, 1.0, 1e3),
    scale(&["mg"], Unit::Kilogram, 1.0, 1e6),
    scale(&["t"], Unit::Kilogram, 1e3, 1.0),
    scale(&["lb"], Unit::Kilogram, POUND, 1.0),
    scale(&["oz"], Unit::Kilogram, POUND, 16.0),
    scale(&["kg/mm3"], Unit::KilogramPerCubicMillimetre, 1.0, 1.0),
    scale(
        &["g/cm3", "g/ml", "g/mL", "kg/l", "kg/L"],
        Unit::KilogramPerCubicMillimetre,
        1.0,
        1e6,
    ),
    scale(
        &["kg/m3", "g/l", "g/L"],
        Unit::KilogramPerCubicMillimetre,
        1.0,
        1e9,
    ),
    scale(
        &["lb/in3"],
        Unit::KilogramPerCubicMillimetre,
        POUND,
        INCH * INCH * INCH,
    ),
    scale(
        &["lb/ft3"],
        Unit::KilogramPerCubicMillimetre,
        POUND,
        1728.0 * INCH * INCH * INCH,
    ),
    scale(&["kg*mm2"], Unit::KilogramSquareMillimetre, 1.0, 1.0),
    scale(&["kg*m2"], Unit::KilogramSquareMillimetre, 1e6, 1.0),
    scale(&["g*mm2"], Unit::KilogramSquareMillimetre, 1.0, 1e3),
    scale(&["g*cm2"], Unit::KilogramSquareMillimetre, 1.0, 10.0),
    scale(&["s"], Unit::Second, 1.0, 1.0),
    scale(&["ms"], Unit::Second, 1.0, 1e3),
    scale(&["min"], Unit::Second, 60.0, 1.0),
    scale(&["h"], Unit::Second, 3600.0, 1.0),
    scale(&["N"], Unit::Newton, 1.0, 1.0),
    scale(&["kN"], Unit::Newton, 1e3, 1.0),
    scale(&["kgf"], Unit::Newton, GRAVITY, 1.0),
    scale(&["gf"], Unit::Newton, GRAVITY, 1e3),
    scale(&["lbf"], Unit::Newton, POUND * GRAVITY, 1.0),
    scale(&["N*mm"], Unit::NewtonMillimetre, 1.0, 1.0),
    scale(&["N*cm"], Unit::NewtonMillimetre, 10.0, 1.0),
    scale(&["N*m"], Unit::NewtonMillimetre, 1e3, 1.0),
    // Servo makers write kg·cm and mean the weight of a kilogram.
    scale(
        &["kgf*cm", "kg*cm"],
        Unit::NewtonMillimetre,
        GRAVITY * 10.0,
        1.0,
    ),
    scale(&["gf*cm", "g*cm"], Unit::NewtonMillimetre, GRAVITY, 100.0),
    scale(
        &["ozf*in", "oz*in"],
        Unit::NewtonMillimetre,
        POUND * GRAVITY * INCH,
        16.0,
    ),
    scale(&["N/mm2", "MPa"], Unit::NewtonPerSquareMillimetre, 1.0, 1.0),
    scale(&["GPa"], Unit::NewtonPerSquareMillimetre, 1e3, 1.0),
    scale(&["kPa"], Unit::NewtonPerSquareMillimetre, 1.0, 1e3),
    scale(&["Pa", "N/m2"], Unit::NewtonPerSquareMillimetre, 1.0, 1e6),
    scale(
        &["psi"],
        Unit::NewtonPerSquareMillimetre,
        POUND * GRAVITY,
        INCH * INCH,
    ),
    scale(
        &["ksi"],
        Unit::NewtonPerSquareMillimetre,
        POUND * GRAVITY * 1e3,
        INCH * INCH,
    ),
    scale(&["degC", "°C", "C"], Unit::Celsius, 1.0, 1.0),
    Scale {
        zero: 273.15,
        ..scale(&["K"], Unit::Celsius, 1.0, 1.0)
    },
    Scale {
        zero: 32.0,
        ..scale(&["degF", "°F", "F"], Unit::Celsius, 5.0, 9.0)
    },
    scale(
        &["1/degC", "1/°C", "1/K", "/K", "/°C"],
        Unit::PerCelsius,
        1.0,
        1.0,
    ),
    scale(&["um/m*K", "ppm/K", "ppm/°C"], Unit::PerCelsius, 1.0, 1e6),
    scale(&["1/degF", "1/°F", "/°F"], Unit::PerCelsius, 9.0, 5.0),
    scale(&["1", ""], Unit::Ratio, 1.0, 1.0),
    scale(&["%"], Unit::Ratio, 1.0, 100.0),
];

/// Turns a number in the unit `given` into the stored unit `wanted`.
pub fn to_stored(number: f64, given: &str, wanted: Unit) -> Result<f64, BadUnit> {
    let plain = given
        .trim()
        .replace('²', "2")
        .replace('³', "3")
        .replace(['·', '⋅'], "*");
    let mut matching = SCALES
        .iter()
        .filter(|s| s.names.contains(&plain.as_str()))
        .peekable();
    if matching.peek().is_none() {
        return Err(BadUnit::Unknown(given.to_owned()));
    }
    let scale = matching
        .find(|s| s.stored == wanted)
        .ok_or_else(|| BadUnit::Mismatch {
            given: given.to_owned(),
            wanted,
        })?;
    let stored = (number - scale.zero) * scale.times / scale.over;
    if stored.is_finite() {
        Ok(stored)
    } else {
        Err(BadUnit::NotANumber(number))
    }
}

/// The pull of gravity on a mass in kg, in N.
pub fn weight(kg: f64) -> f64 {
    kg * GRAVITY
}

/// The force, in N, that gives a mass in kg this acceleration in mm/s².
pub fn force(kg: f64, mm_per_s2: f64) -> f64 {
    kg * mm_per_s2 / 1000.0
}

/// The torque, in N·mm, that gives an inertia in kg·mm² this acceleration in rad/s².
pub fn turning_force(kg_mm2: f64, rad_per_s2: f64) -> f64 {
    kg_mm2 * rad_per_s2 / 1000.0
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn known_conversions() {
        for (number, given, wanted, expected) in [
            (2.7, "g/cm³", Unit::KilogramPerCubicMillimetre, 2.7e-6),
            (7850.0, "kg/m3", Unit::KilogramPerCubicMillimetre, 7.85e-6),
            (1.0, "in", Unit::Millimetre, 25.4),
            (1.0, "lb", Unit::Kilogram, 0.453_592_37),
            (9.0, "g", Unit::Kilogram, 0.009),
            (1.8, "kg·cm", Unit::NewtonMillimetre, 176.519_7),
            (68.9, "GPa", Unit::NewtonPerSquareMillimetre, 68_900.0),
            (
                1000.0,
                "psi",
                Unit::NewtonPerSquareMillimetre,
                6.894_757_293_168_36,
            ),
            (32.0, "°F", Unit::Celsius, 0.0),
            (212.0, " °F ", Unit::Celsius, 100.0),
            (0.0, "K", Unit::Celsius, -273.15),
            (9.0, "1/°F", Unit::PerCelsius, 16.2),
            (5.0, "%", Unit::Ratio, 0.05),
        ] {
            let found = to_stored(number, given, wanted).unwrap();
            assert!(
                (found - expected).abs() <= 1e-12 * f64::max(1.0, expected.abs())
                    && (expected == 0.0 || (found / expected - 1.0).abs() < 1e-12),
                "{number} {given}: {found}"
            );
        }
        // Exact, not merely close, so that a figure reads back as it was typed.
        assert_eq!(
            to_stored(2.7, "g/cm3", Unit::KilogramPerCubicMillimetre),
            Ok(2.7e-6)
        );
    }

    #[test]
    fn a_unit_that_measures_something_else_is_refused() {
        for (given, wanted) in [
            ("mm", Unit::Kilogram),
            ("kg", Unit::Newton),
            ("lb", Unit::Newton),
            ("cm2", Unit::CubicMillimetre),
            ("N", Unit::NewtonMillimetre),
            ("°C", Unit::PerCelsius),
            ("%", Unit::Celsius),
        ] {
            assert!(
                matches!(to_stored(1.0, given, wanted), Err(BadUnit::Mismatch { .. })),
                "{given}"
            );
        }
        assert_eq!(
            to_stored(1.0, "furlong", Unit::Millimetre),
            Err(BadUnit::Unknown("furlong".into()))
        );
        assert!(matches!(
            to_stored(f64::NAN, "mm", Unit::Millimetre),
            Err(BadUnit::NotANumber(_))
        ));
        assert!(matches!(
            to_stored(1e308, "m", Unit::Millimetre),
            Err(BadUnit::NotANumber(_))
        ));
    }

    #[test]
    fn no_name_means_two_scales_of_the_same_thing() {
        let mut seen = std::collections::HashSet::new();
        for scale in SCALES {
            for name in scale.names {
                assert!(seen.insert((name, scale.stored)), "{name} is listed twice");
            }
        }
        for unit in SCALES.iter().filter(|s| s.times == s.over && s.zero == 0.0) {
            let name = serde_json::to_value(unit.stored).unwrap();
            assert!(
                unit.names.contains(&name.as_str().unwrap()),
                "{name} is not listed as itself"
            );
        }
    }

    #[test]
    fn a_kilogram_on_a_100_mm_arm() {
        assert!((weight(1.0) * 100.0 - 980.665).abs() < 1e-9);
        // A 1 kg point 100 mm out has 10,000 kg·mm². Falling, it gains g / 0.1 m.
        assert!((turning_force(10_000.0, 98.0665) - 980.665).abs() < 1e-9);
        assert!((force(1.0, 9806.65) - weight(1.0)).abs() < 1e-12);
    }
}
