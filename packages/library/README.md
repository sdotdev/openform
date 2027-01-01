# Known parts

The parts that openform knows. Sixteen are electronic, known well enough to wire and draw: six boards (Arduino Uno, Nano and Mega 2560, ESP32-S3, ESP32-C3, Raspberry Pi Pico), a push button, a key switch, two knobs, a red LED, three screens, a small servo and a resistor. Fourteen more are hardware: M2, M2.5 and M3 screws, nuts, washers and inserts. The decision is [0044](../../docs/decisions/0044-known-parts.md).

| To | Use |
| --- | --- |
| Show and search them | `LIBRARY`, `KINDS`, `find("i2c screen")`, `known(id)` |
| Check a chosen figure, such as the resistance | `wrongChoice(entry, { resistance: 4700 })`, in words to show |
| Make the record of a part | `recordOf(entry, id, name, count, chosen)` |
| Name it | `nameFor(entry, chosen)` gives "Resistor 4.7 kΩ" |
| Show where its figures are from | `sourcesOf(entry)`, `entry.notes`, `entry.sizes.estimates` |
| Tell an agent what there is | `listForAgents()`, one line for each part with its id, how far its shape reaches and its pins |

`entry.shape` is part code for `packages/cad`, with z up, standing on what it is mounted on. The places of the pins are in the same space.

## To add one

1. Find the maker's own document. Read each figure there, and give it with `is(number, unit, source, "as printed")`. A figure that no document gives is `NOT_GIVEN` or `unknown("the reason.")`. When a run cannot do without it, it is an `estimate` that says why.
2. Give the pins the ids that the model in `packages/twin` lists.
3. Draw the shape from the maker's dimensions. Do not copy a maker's CAD file. Say in `sizes.estimates` which sizes are not the maker's.
4. Give `box_mm`, the box around the shape, which an agent places it by. Add its size to `tests/shapes.test.ts`, and a run with a real program to `tests/runs.test.ts`.
