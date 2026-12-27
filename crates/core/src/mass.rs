//! What a product weighs, from what its parts are made of.

use openform_contracts::material::{
    MassProperties, MassReport, Process, Property, TotalMass, UnknownMass,
};
use openform_contracts::project::{Part, Project};
use openform_contracts::value::{Quantity, Range, Trust, Unit};

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Mass {
    pub kg: f64,
    pub range: Option<Range>,
    /// The least trusted figure that went into it.
    pub trust: Trust,
}

/// The mass of one piece of a part, or why it is not known.
pub fn of_part(project: &Project, part: &Part) -> Result<Mass, String> {
    match &part.mass {
        MassProperties::Supplied { mass, .. } => known(mass, Unit::Kilogram),
        MassProperties::Calculated {
            material_id,
            process,
            geometry,
        } => {
            // The outer volume says nothing about a part that is hollow inside.
            if *process == Process::Printed {
                return Err("It is printed, and how full it is inside is not known.".into());
            }
            let material = project
                .find_material(material_id)
                .ok_or("Its material is not in the project.")?;
            let volume = known(&geometry.volume, Unit::CubicMillimetre)
                .map_err(|why| format!("Its volume is not known. {why}"))?;
            let density = known(
                &material.value(Property::Density, None),
                Unit::KilogramPerCubicMillimetre,
            )
            .map_err(|why| format!("The density of {} is not known. {why}", material.name))?;
            let ends = |m: &Mass| {
                m.range.unwrap_or(Range {
                    low: m.kg,
                    high: m.kg,
                })
            };
            let (v, d) = (ends(&volume), ends(&density));
            Ok(Mass {
                kg: volume.kg * density.kg,
                range: (volume.range.is_some() || density.range.is_some()).then_some(Range {
                    low: v.low * d.low,
                    high: v.high * d.high,
                }),
                trust: volume.trust.max(density.trust),
            })
        }
    }
}

/// Reads a figure, whatever it measures, checking that it is in the right unit.
fn known(value: &Quantity, expected: Unit) -> Result<Mass, String> {
    value
        .check_positive(expected)
        .map_err(|bad| bad.to_string())?;
    match value {
        Quantity::Known {
            number,
            range,
            evidence,
            ..
        } => Ok(Mass {
            kg: *number,
            range: *range,
            trust: evidence.trust(),
        }),
        Quantity::Unknown { reason } => Err(reason.clone()),
    }
}

/// The whole product. One unknown part makes the total unknown.
pub fn of_project(project: &Project) -> MassReport {
    let mut unknown_parts = Vec::new();
    let mut all = Vec::new();
    for part in &project.parts {
        match of_part(project, part) {
            Ok(mass) => all.push((f64::from(part.count), mass)),
            Err(reason) => unknown_parts.push(UnknownMass {
                part_id: part.id.clone(),
                reason,
            }),
        }
    }
    let known_kg = all.iter().map(|(n, m)| n * m.kg).sum();
    let end = |pick: fn(Range) -> f64| {
        all.iter()
            .map(|(n, m)| n * m.range.map_or(m.kg, pick))
            .sum()
    };
    let total = match (all.iter().map(|(_, m)| m.trust).max(), unknown_parts.len()) {
        (Some(trust), 0) => TotalMass::Known {
            kg: known_kg,
            range: all.iter().any(|(_, m)| m.range.is_some()).then(|| Range {
                low: end(|r| r.low),
                high: end(|r| r.high),
            }),
            trust,
        },
        (None, 0) => TotalMass::Unknown {
            reason: "The project has no parts yet.".into(),
        },
        (_, 1) => TotalMass::Unknown {
            reason: "The mass of 1 part is not known.".into(),
        },
        (_, n) => TotalMass::Unknown {
            reason: format!("The masses of {n} parts are not known."),
        },
    };
    MassReport {
        total,
        known_kg,
        unknown_parts,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::folder::tests::sample;

    fn close(a: f64, b: f64) -> bool {
        (a - b).abs() < 1e-12
    }

    #[test]
    fn density_times_volume_is_a_known_mass() {
        // A 10 mm cube of aluminium at 2.7 g/cm³ weighs 2.7 g.
        let p = sample();
        let lid = of_part(&p, &p.parts[0]).unwrap();
        assert!(close(lid.kg, 0.0027), "{lid:?}");
        let range = lid.range.unwrap();
        assert!(
            close(range.low, 0.00268) && close(range.high, 0.00272),
            "{range:?}"
        );
        // The volume is measured, the density comes from a handbook.
        assert_eq!(lid.trust, Trust::PublishedReference);
    }

    #[test]
    fn every_piece_counts() {
        // One lid, and three servos of 9 g.
        let report = of_project(&sample());
        let TotalMass::Known { kg, range, trust } = report.total else {
            panic!("{report:?}")
        };
        assert!(close(kg, 0.0297) && close(report.known_kg, kg), "{kg}");
        let range = range.unwrap();
        assert!(
            close(range.low, 0.02968) && close(range.high, 0.02972),
            "{range:?}"
        );
        assert_eq!(trust, Trust::PublishedReference);
    }

    #[test]
    fn one_unknown_part_makes_the_total_unknown_but_not_the_rest() {
        let mut p = sample();
        let MassProperties::Supplied { mass, .. } = &mut p.parts[1].mass else {
            panic!()
        };
        *mass = Quantity::unknown("Not weighed yet");
        let report = of_project(&p);
        assert!(matches!(report.total, TotalMass::Unknown { .. }));
        assert!(close(report.known_kg, 0.0027));
        assert_eq!(report.unknown_parts[0].part_id, p.parts[1].id);
        assert_eq!(report.unknown_parts[0].reason, "Not weighed yet");
    }

    #[test]
    fn a_printed_part_is_not_weighed_as_if_it_were_solid() {
        let mut p = sample();
        let MassProperties::Calculated { process, .. } = &mut p.parts[0].mass else {
            panic!()
        };
        *process = Process::Printed;
        assert!(of_part(&p, &p.parts[0]).unwrap_err().contains("printed"));
    }

    #[test]
    fn a_figure_in_the_wrong_unit_is_never_multiplied() {
        let mut p = sample();
        let MassProperties::Calculated { geometry, .. } = &mut p.parts[0].mass else {
            panic!()
        };
        let Quantity::Known { unit, .. } = &mut geometry.volume else {
            panic!()
        };
        *unit = Unit::Millimetre;
        assert!(of_part(&p, &p.parts[0]).unwrap_err().contains("mm³"));
    }

    #[test]
    fn an_empty_project_does_not_weigh_nothing() {
        let mut p = sample();
        p.parts.clear();
        assert!(matches!(of_project(&p).total, TotalMass::Unknown { .. }));
    }
}
