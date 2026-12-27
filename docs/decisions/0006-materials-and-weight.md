# 0006: Material figures are stored as printed, and every weight is a range

**Date:** 27 December 2026. **Status:** decided.

## Decision

`packages/materials` holds the library and works out what a product weighs. Each figure is typed in exactly as its source prints it, with the table and page. The app does the conversion, so a reader can always compare the two.

## Rules

- **No source, no figure.** A material without a usable source is listed as unknown, with a hint to weigh a part or import a datasheet.
- **Every figure has a range.** It comes from the source where it gives one. Otherwise it covers only rounding, and says so: half a step in the last printed digit.
- **Wood is given at 12% moisture.** Density is specific gravity × 1000 × 1.12, as the Wood Handbook works it out. The range is two standard deviations either side. Panels are given dry, because the source does not say how damp they were, and the weight report says that a real board weighs a little more.
- **A source can be withdrawn in one step.** Set `withdrawn` on it in `library/sources.json`, and all its figures turn into unknowns. `withoutSource` does the same to a copy in a project.
- **MIL-HDBK-5J gives density and stiffness only.** NASA and NIST come first where they have the same alloy.
- **One unknown part makes the total unknown.** The known part is still shown.
- **A print is never weighed as if it were solid.** Its estimate follows a slicer's own rules layer by layer: walls, top and bottom, solid filling beside slopes, and infill.
- **A print's estimate has a range of 10% either way, plus the filament's own range.** Prints with less than 15% filling, or fewer than two top or bottom layers, get 20%. On ten fresh shapes at 36 settings each, 356 of 360 estimates were within 10% of PrusaSlicer 2.7.2, and the worst was 12.2% off.
- **Settings that nobody compared give no figure.** openform says "not tested" instead. Supports are given apart, from none to twice the estimate, because they are thrown away.
- **Nothing read from a datasheet counts until the user accepts it.** The text is searched for numbers and units, and is never obeyed. The user sees the number as openform read it. Where it can be read in two ways, such as "2,346", the user must choose.
- **A badly built shape is refused, not weighed.** That covers an open surface, a hollow that faces the wrong way, an inside-out lump and lumps that overlap.
- **Strength is an estimate, never a verdict.** For a building, a vehicle or a person, openform gives no figure at all. When a part gives way stays unknown unless both its yield and breaking strength are known in that direction.

## Why not something else

- Converted figures typed by hand cannot be checked against a page, and hide mistakes.
- A simpler estimate, from volume, surface and infill share, reads curved parts low. In the first trial a sphere came out 13.6% light.
- Shipping a slicer would add its size and its AGPL licence. PrusaSlicer is a test tool only, and its figures are recorded in the tests.

## Known limits

- The balance point and inertia of a print treat it as evenly filled, so they are marked as estimates.
- The mass rules exist twice, here and in the core, because the core has no command that returns a mass report. The tests compare one fingerprint that the core wrote.
