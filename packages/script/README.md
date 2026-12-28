# Parts and wiring from a script

Runs a [build123d](https://github.com/gumyr/build123d) script on the user's own computer and gives the shapes that it leaves. The script is taken for hostile, so it runs in a sealed box without network. [Decision 0041](../../docs/decisions/0041-shapes-by-a-script.md) says why.

```ts
import { ScriptBox } from "@openform/script";
import { load } from "@openform/script/app";

const box = new ScriptBox(() => load("shapes"));
const { sizes, shapes } = await box.run({ code, sizes: { width: 60 } }, 60, signal);
const built = await cad.run({ job: "take", sizes, shapes, date: "2026-12-31" });
```

- **What comes out is not checked yet.** It is the script's own word. The job `take` of `packages/cad` reads the shapes with its own engine, checks everything, and gives the same as `build` does for part code: a STEP file, triangles, volumes and sizes.
- **A `ScriptProblem` has a message that is ready to show.** Its `kind` is `refused` (something is wrong in the script, with its line), `too_slow`, `crashed` or `stopped`.
- **The box starts with the first script** and goes 15 seconds after the last one, with all its memory.

## What a script looks like

```python
from build123d import *

width = 60  # [10:200] Width
holes = 2  # [1:6] Holes (count)

with BuildPart() as part:
    Box(width, 40, 5)
    with GridLocations(10, 0, holes, 1):
        Hole(2)
```

- **The finished solid is in `part`.** It can be a builder, a shape, or a list or dictionary of shapes. A `Compound` with children gives one body for each, with its `label` and `color`.
- **A size to change** is a plain number at the start of a line, with its limits, its name and, if it is not in mm, its unit behind it: `(deg)` or `(count)`. OpenSCAD's own way of writing them was the example.
- **Lengths are in mm.** Exports and the usual viewer's `show` do nothing, so a script from elsewhere can keep them.
- **Not there:** lettering (`Text`), reading and writing files, 3MF, SVG and DXF, what build123d takes from scipy for hulls in space, and Pyodide's `js`. The message then names what is missing.

## Wiring

`CircuitBox` runs a [SKiDL](https://github.com/devbisme/skidl) script in the same box ([decision 0042](../../docs/decisions/0042-circuits-by-a-script.md)).

```ts
const box = new CircuitBox(() => load("circuits"));
const { nets, parts, notes } = await box.run({ code, pieces }, 60, signal);
```

`pieces` are those of the project, with their pins. The script takes them by name:

```python
from skidl import *

uno = Part("project", "Uno")
for n, pin in enumerate(["2", "13", "A4"], start=1):
    r = Part("Device", "R", value="330", ref=f"R{n}")
    led = Part("Device", "LED", ref=f"D{n}")
    uno[pin] += r[1]
    r[2] += led["A"]
    led["K"] += uno["gnd-1"]
```

- **A pin is found by exactly its label**, or by its id where two have the same label.
- **Common parts** are in `Device`, `Switch` and `Connector_Generic`, under KiCad's names. Any other is `Part(name=…, tool=SKIDL, ref=…, pins=[Pin(num=…, name=…, func=Pin.types.PASSIVE)])`.
- **`ERC()`, `generate_netlist()` and the like do nothing**, so a script from elsewhere can keep them.

## What is shipped

`pnpm --filter @openform/script pack` writes the folder `pack/`, about 33 MB, or 25 MB compressed. It is not in Git. The builds of the app and the tests make it when it is missing or old: they fetch the wheels of [wheels.json](tools/wheels.json), check each against its SHA-256, and keep of them what a script can use. The app itself downloads nothing. The licences of all of it go into the app's notices.

## Tests

`pnpm test` runs scripts in Pyodide in Node. `pnpm test:browser chromium webkit` runs them in the sealed box in real browsers under the app's own content policy, with other code in Python's place that tries every way out. The real app runs the same code (`tests/app/specs/script.spec.mjs`).
