# Materials

What things are made of, and what they weigh. The library has 112 materials: 88 with a density from an approved source, and 24 that say plainly that nothing is known yet.

## For the screens

| To | Use |
| --- | --- |
| Search, compare and credit | `materials`, `find("perspex")`, `compare(materials, "density")`, `credits()` |
| Read the figure to use | `figureOf(material, "density")`. The answer is a `Quantity`, so it is either known with a range and evidence, or unknown with a reason |
| Measure a CAD shape | `geometryOf(mesh, tolerance_mm, date)`, for the part's record |
| Weigh the product | `weigh(project)`. It gives the mass, what is unknown, the centre and the inertia, and `notes` to show beside them |
| Give the twin its weights | `weighParts(project)`, by part id: `mass`, `centre_of_gravity` and `inertia` as contract records, in the part's own space. The inertia is about the centre of gravity |
| Find contact | `contactPieces(wasm, mesh, { within_mm, mesh_mm, most })` from `@openform/materials/contact`. See below |
| Estimate a print | `printMass(wasm, mesh, settings, material, date)` from `@openform/materials/print`. Pass Manifold after `setup()` |
| Correct by weighing | `onTheScales(grams, step_g, date, pieces)`, then `measuredCopy(...)` for a solid piece, or put it on a print's record |
| Use the slicer's figure | `fromTheSlicer(grams, program, date)` |
| Import a datasheet | `readDatasheet(text)` gives proposals. Show `read_as` beside `line`, and `doubt` when it is set. Then `accept(...)` the ones the user agrees with. One with a doubt needs `settled` as well. Anything on the line that was not understood raises a doubt |
| Check strength | `checkStrength(material, load)`. It gives when the part stays bent, when it breaks, and which comes first. That last one is unknown unless both limits are known. Always show `label`, and show `refused` instead of a result when it is set |

Show the range with every number, and `evidence.source`, `as_printed`, `date`, `licence` and `conditions` when the user asks where it is from. The credits screen must show each source's `credit`, licence and `notice`.

Run `printMass` in a worker. It took up to 11 seconds for the slowest print tested, a low dome in 0.07 mm layers. The mesh must stand the way it will be printed, with Z up.

`readDatasheet` takes text, not a PDF.

## Contact pieces

`contactPieces` cuts a part into pieces without dents, because the twin's contact finder needs them. It works on the CAD triangles, in the part's own space.

- `past_mm` is the furthest any piece reaches past those triangles. It is proven, not sampled, so it may be larger than the truth, up to twice for a round hole. It makes contact seem early.
- `mesh_mm` is how far the triangles may be from the true surface, as the CAD engine was asked. On an outer curve it makes contact seem late. Do not add the two.
- `within_mm` is what to aim for. When `most` pieces are not enough, `past_mm` says what was reached. Always read it: on a part with many curves it can be many millimetres.

The work is capped too, so any part of up to 20,000 triangles takes about 8 seconds and 0.2 GB at most. A part that misses `within_mm` by a little is cut a second time, into slices round the axis of its hole, like a cake. The better of the two counts. A bearing of 22 mm with round rims comes to 0.09 mm that way, and to 0.3 mm without. A part with more than 50,000 is refused.

A piece with almost no thickness is made 0.0005 mm thicker on both sides, and a piece as thin as a wire is made 0.15% as wide as it is long, because Rapier 0.21 refuses it otherwise. `past_mm` counts both. Rapier itself measures sheets of 0.01 mm or less wrong by about their own thickness.

In the twin, place each piece near its own middle and move the body to match. Rapier works in single precision, and it refused a few slivers that lay 3 m from the origin.

At 40 mm from a hinge, 0.1° is 0.07 mm, so ask for about 0.02 mm. A lid with one hole then takes 28 pieces, a bearing with 48 sides takes 48, a plate with four round holes takes 94 and a coarse hollow ball 128. Fewer sides on small holes save the most.

Measuring every pair of pieces is slow: 36 ms for two bearings and 97 ms for two such plates, in Rapier 0.21. Sorting the pairs by the distance between their bounding balls, and stopping once none can be nearer, took 2 ms and 3.4 ms. The twin does the same.

## Adding a figure

1. The source must be in [docs/materials/sources.md](../../docs/materials/sources.md) and in `library/sources.json`.
2. Copy the figure into `library/entries.json` exactly as printed, with its unit, table and page, and the test conditions. Never convert it, and never fill one in from memory.
3. Have someone else open the page and compare.

## Checking the print estimate

Compared with PrusaSlicer 2.7.2, in the order the shapes were chosen:

| Shapes and settings | Prints | Within 10% | Worst |
| --- | --- | --- | --- |
| 28 shapes at 3 settings, some with supports | 84 | 84 | 9.2% before the last rules, 8.1% now |
| **10 fresh shapes at 36 settings: 0.1 to 0.3 mm layers, 1 to 4 walls, 0 to 100% filling** | **360** | **356** | **12.2%** |
| The same 10 shapes at 8 unusual settings | 80 | 79 | 11.6% |

The rules were fixed before the ten fresh shapes were estimated, and nothing was tuned to them afterwards. All five misses were prints with no filling, or with no top and bottom. So prints below 15% filling, or with fewer than two top or bottom layers, get a range of 20% instead of 10%.

`printMass` gives no figure outside layers of 0.07 to 0.35 mm, lines of 0.4 to 0.6 mm, 1 to 8 walls, and 0 to 9 top and bottom layers. It says that those settings are not tested.

`tests/prusaslicer.json` holds what PrusaSlicer 2.7.2 said of each shape in `tests/print-shapes.mjs`. The first 14 were chosen before the estimate was written. `pnpm slicer judged` records them again, where PrusaSlicer is installed, and `node tools/compare.mjs judged` prints the differences. The other sets are `known`, `thin`, `hanging`, `held`, `grid`, `edge` and `plain`. The tests run one in 11 of `grid` and one in 7 of `edge`, because all of them take minutes.
