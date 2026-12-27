# Materials

What things are made of, and what they weigh. The library has 109 materials: 88 with a density from an approved source, and 21 that say plainly that nothing is known yet.

## For the screens

| To | Use |
| --- | --- |
| Search, compare and credit | `materials`, `find("perspex")`, `compare(materials, "density")`, `credits()` |
| Read the figure to use | `figureOf(material, "density")`. The answer is a `Quantity`, so it is either known with a range and evidence, or unknown with a reason |
| Measure a CAD shape | `geometryOf(mesh, tolerance_mm, date)`, for the part's record |
| Weigh the product | `weigh(project)`. It gives the mass, what is unknown, the centre and the inertia, and `notes` to show beside them |
| Estimate a print | `printMass(wasm, mesh, settings, material, date)` from `@openform/materials/print`. Pass Manifold after `setup()` |
| Correct by weighing | `onTheScales(grams, step_g, date, pieces)`, then `measuredCopy(...)` for a solid piece, or put it on a print's record |
| Use the slicer's figure | `fromTheSlicer(grams, program, date)` |
| Import a datasheet | `readDatasheet(text)` gives proposals. Show each beside its line, then `accept(...)` the ones the user agrees with |
| Check strength | `checkStrength(material, load)`. Always show `label`, and show `refused` instead of a result when it is set |

Show the range with every number, and `evidence.source`, `as_printed`, `date`, `licence` and `conditions` when the user asks where it is from. The credits screen must show each source's `credit`, licence and `notice`.

Run `printMass` in a worker. It took up to 6 seconds for the slowest shape tested, a lamp shade of 375 layers. The mesh must stand the way it will be printed, with Z up.

`readDatasheet` takes text, not a PDF.

## Adding a figure

1. The source must be in [docs/materials/sources.md](../../docs/materials/sources.md) and in `library/sources.json`.
2. Copy the figure into `library/entries.json` exactly as printed, with its unit, table and page, and the test conditions. Never convert it, and never fill one in from memory.
3. Have someone else open the page and compare.

## Checking the print estimate

`tests/prusaslicer.json` holds what PrusaSlicer 2.7.2 said of each shape in `tests/print-shapes.mjs`. The first 14 were chosen before the estimate was written. `pnpm slicer judged` records them again, where PrusaSlicer is installed, and `node tools/compare.mjs judged` prints the differences.
