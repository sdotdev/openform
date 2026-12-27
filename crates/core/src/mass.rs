//! What a product weighs, from what its parts are made of.

use openform_contracts::assembly::Place;
use openform_contracts::material::{
    Location, MassOnRecord, MassProperties, MassReport, Process, Property, TotalCentre,
    TotalInertia, TotalMass, UnknownPieces, VolumeInertia,
};
use openform_contracts::project::{Part, Project};
use openform_contracts::record::Revision;
use openform_contracts::value::{Quantity, Range, Trust, Unit};
use serde_json::json;

use crate::files::fingerprint;
use crate::rules;

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Mass {
    pub kg: f64,
    pub range: Option<Range>,
    /// The least trusted figure that went into it.
    pub trust: Trust,
}

/// The mass of one piece of a part, or why it is not known.
pub fn of_part(project: &Project, part: &Part) -> Result<Mass, String> {
    let fits = |m: &MassOnRecord| m.made_for == made_for(project, part, m.uses_density());
    if let Some(mass) = part.mass.on_record(fits) {
        return known(mass, Unit::Kilogram);
    }
    let changed_since = part.mass.on_record(|_| true).is_some();
    match &part.mass {
        MassProperties::Supplied { mass, .. } => known(mass, Unit::Kilogram),
        MassProperties::Calculated {
            material_id,
            process,
            geometry,
            ..
        } => {
            // The outer volume says nothing about a part that is hollow inside.
            if let Process::Printed { .. } = process {
                if changed_since {
                    return Err("It was weighed or worked out before the part changed.".into());
                }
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

/// A fingerprint of what a mass depends on. It is made from the numbers and not
/// their evidence, so reading a source again changes nothing.
pub fn made_for(project: &Project, part: &Part, with_density: bool) -> Revision {
    let MassProperties::Calculated {
        material_id,
        process,
        geometry,
        ..
    } = &part.mass
    else {
        return Revision(String::new());
    };
    let centre = match &geometry.centre {
        Location::Known { at_mm, .. } => Some(at_mm),
        Location::Unknown { .. } => None,
    };
    let inertia = match &geometry.volume_inertia {
        VolumeInertia::Known {
            moments, products, ..
        } => Some([moments, products]),
        VolumeInertia::Unknown { .. } => None,
    };
    let density = || {
        let material = project.find_material(material_id)?;
        material.value(Property::Density, None).number()
    };
    let whole = json!({
        "material_id": material_id,
        "process": process,
        "volume": geometry.volume.number(),
        "centre": centre,
        "inertia": inertia,
        "density": with_density.then(density),
    });
    Revision(fingerprint(rules::sorted(whole).to_string().as_bytes()))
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
            Err(reason) => unknown_parts.push(UnknownPieces {
                part_id: part.id.clone(),
                count: part.count,
                reason,
            }),
        }
    }
    let kg = all.iter().map(|(n, m)| n * m.kg).sum();
    let end = |pick: fn(Range) -> f64| {
        all.iter()
            .map(|(n, m)| n * m.range.map_or(m.kg, pick))
            .sum()
    };
    let total = match (all.iter().map(|(_, m)| m.trust).max(), unknown_parts.len()) {
        (Some(trust), 0) => TotalMass::Known {
            kg,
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
        known_kg: end(|r| r.low),
        unknown_parts,
        unplaced_parts: unplaced(project),
        // Package 2.8 works these out.
        centre: TotalCentre::Unknown {
            reason: "This version of openform does not work it out yet.".into(),
        },
        inertia: TotalInertia::Unknown {
            reason: "This version of openform does not work it out yet.".into(),
        },
    }
}

fn unplaced(project: &Project) -> Vec<UnknownPieces> {
    let placed = |part: &Part| {
        let here = project.instances.iter().filter(|i| i.part_id == part.id);
        here.filter(|i| matches!(i.place, Place::Known { .. }))
            .count()
    };
    let left = |part: &Part| {
        let placed = u32::try_from(placed(part)).unwrap_or(u32::MAX);
        part.count.saturating_sub(placed)
    };
    project
        .parts
        .iter()
        .filter(|part| left(part) > 0)
        .map(|part| UnknownPieces {
            part_id: part.id.clone(),
            count: left(part),
            reason: "Not placed in the product yet.".into(),
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::folder::tests::old_sample as sample;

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
        assert!(close(kg, 0.0297), "{kg}");
        assert!(close(report.known_kg, 0.02968), "at least the low end");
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
        assert!(close(report.known_kg, 0.00268));
        assert_eq!(report.unknown_parts[0].part_id, p.parts[1].id);
        assert_eq!(report.unknown_parts[0].reason, "Not weighed yet");
    }

    #[test]
    fn a_printed_part_is_not_weighed_as_if_it_were_solid() {
        let mut p = sample();
        let MassProperties::Calculated { process, .. } = &mut p.parts[0].mass else {
            panic!()
        };
        *process = Process::Printed { settings: None };
        assert!(of_part(&p, &p.parts[0]).unwrap_err().contains("printed"));
    }

    #[test]
    fn a_weighed_part_needs_no_volume_or_density() {
        let mut p = sample();
        p.materials[0].properties.clear();
        let mut weighed = p.parts[1].mass.on_record(|_| true).unwrap().clone();
        if let Quantity::Known { range, .. } = &mut weighed {
            *range = Some(Range {
                low: 0.008,
                high: 0.01,
            });
        }
        let MassProperties::Calculated {
            process, masses, ..
        } = &mut p.parts[0].mass
        else {
            panic!()
        };
        *process = Process::Printed { settings: None };
        *masses = [Quantity::unknown("Not weighed yet"), weighed]
            .map(|mass| MassOnRecord {
                mass,
                made_for: Revision(String::new()),
            })
            .to_vec();
        rules::date_masses(&mut p, &sample());
        assert!(close(of_part(&p, &p.parts[0]).unwrap().kg, 0.009));
        // "At least" means the low end: one lid of 8 g and three servos of 9 g.
        let report = of_project(&p);
        assert!(close(report.known_kg, 0.035), "{}", report.known_kg);
        assert_eq!(report.unplaced_parts[1].count, 3);
    }

    #[test]
    fn a_placed_piece_is_not_listed_as_missing_its_place() {
        let report = of_project(&crate::folder::tests::sample());
        let left: Vec<_> = report
            .unplaced_parts
            .iter()
            .map(|u| (u.part_id.as_str(), u.count))
            .collect();
        let expected = [("button", 1), ("light", 1), ("resistor", 1), ("servo", 2)];
        assert_eq!(left, expected);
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
