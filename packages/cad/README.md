# The CAD engine

Opens CAD files in a web worker, on the user's own computer. Nothing is sent anywhere.

```ts
import { CadClient } from "@openform/cad";

const cad = new CadClient(() => new Worker(new URL("@openform/cad/worker", import.meta.url), { type: "module" }));
const { unit, size, bodies, not_read } = await cad.run({ job: "open", bytes });
```

- **It starts with the first job** and stops after two minutes without one, or at once when it is idle and holds more than 400 MB. `close` stops it for good.
- **A job may take 60 seconds**, or as many as you give. The third argument is an `AbortSignal`, for a button that stops it.
- **A `CadProblem` has a message that is ready to show.** Its `kind` says what happened: `refused` (something is wrong with the file), `too_slow`, `crashed` or `stopped`. After the last three the engine has ended, and the next job starts a new one. The page is never affected.
- **Jobs run one at a time.** Everything a job makes is freed when it ends, also after an error.
- **Import only `@openform/cad` in the page.** It is 3 KB. The worker's entry brings the engine in, so a project without CAD never loads it.

## Opening a file

It opens STEP and STL, binary or text, and goes by what is in the file, not by its name. The bytes are only read, so store the user's file as it came.

- **`unit` can be `null`.** STL never says its unit, and a STEP file may leave it out. Then every `size_mm` and `volume_mm3` is `null` too. Ask the user, and show `size` to help: "Is it 60 mm or 60 inches long?" Then run the job again with `unit_mm`. A unit in the file wins over `unit_mm`. A STEP file with a unit that openform cannot read is refused, because the engine may know it and convert.
- **`bodies`** has one entry for each solid, with a part that is used twice in it twice. `part` and `name` are as the file has them, or `null`. `colours` has the one on most faces first.
- **A body that is not closed has no volume.** `faults` says why, in sentences to show the user.
- **`not_read`** lists what the file has and openform left out, such as tolerances, loose surfaces and damaged entries. Always show it.
- **Texts from the file can be hostile.** `part`, `name` and the name of a unit may hold characters that hide or reorder text. A screen has to pass them through `visible`, which is in `apps/desktop/src/sessions/visible.ts`.
- STL needs no engine, so it opens without loading one.

STEP names and colours come from the file's own text, because the engine as published leaves them out. Each solid is matched to its entry in the file by asking the engine what it made from that entry, not by comparing sizes.

**What it cannot notice:** a digit that changed in a damaged file. The part is then sound and a little wrong. Names of materials are not read yet, and neither is where a part stands in an assembly.

Limits: 300 MB for any file, 2 million triangles and 1,000 bodies for STL.

## Making a part

`make` gives everything the app needs of one part: triangles to draw with their colours, pieces for finding contact, and the volume, balance point and moments for its record. [part-files.md](../../docs/part-files.md) says what to keep of it.

```ts
const made = await cad.run({ job: "make", bytes, unit_mm, bodies: [0], date: "2026-12-31" });
```

- **STEP figures come from the true surfaces**, so their volume has no range. They are checked against triangles that were measured by other code, and are left unknown if the two disagree. STL figures are for its triangles.
- **`geometry` can be unknown and `contact` empty, with a reason**, for instance when two bodies overlap. The view is made all the same.
- **`contact` goes into a file as it is,** named `….solids.json`, for the core to check and the twin to use. Without pieces it has `why_none`.
- **Always show `notes`.** They say, for one, how much too early contact can seem on a detailed part, and what was not read from the file.
- **Distances are tested.** The engine's triangles can lie twice as far from the surface as it was told, so it is told less.

## Parts made by code

```js
const sizes = {
  width: { label: "Width", value: 40, min: 10, max: 100 },
  holes: { label: "Holes", value: 2, min: 1, max: 4, unit: "count" },
};
function main(cad, { width, holes }) {
  let plate = cad.drawRoundedRectangle(width, 20, 3).sketchOnPlane("XY").extrude(5);
  plate = plate.fillet(1, (edge) => edge.inPlane("XY", 5));
  for (let i = 0; i < holes; i++) plate = plate.cut(cad.makeCylinder(2, 20, [10 * (i - (holes - 1) / 2), 0, -5]));
  return { shape: plate, name: "Plate", colour: "#ff8811" };
}
```

`build` takes such code and gives its list of sizes and a STEP file. Pass `sizes: { width: 60 }` to change one, and it is built again. The STEP file goes into `make` like any other, and `to_stl` turns any STEP or STL file into an STL file for a printer.

- **`sizes`** needs a value, a min and a max for each. The unit is `mm`, `deg` or `count`, and a value outside its range is refused.
- **`main`** returns a shape, or a list of `{ shape, name, colour }`. A shape without a colour has none in the file either.
- **`cad`** has the drawing and solid functions of [replicad](https://replicad.xyz), as listed at the top of `src/code.ts`. Filters are written as `(e) => e.inDirection("Z")`. Text, fonts and files are left out.
- **The same code and sizes always give the same file**, so there is no date and no chance in it.
- **Mistakes come back with their line**, so that an agent can mend them. A shape with no thickness, or with nothing left of it, is a mistake too.

The code is taken for hostile. It runs in a JavaScript engine of its own, with no network, no files and no page, for 5 seconds at most and in 64 MB. [Decision 0018](../../docs/decisions/0018-parts-made-by-code.md) says why.

## Size and memory

It adds 24 MB to the installed app, or 5.4 MB compressed: 21.9 MB of engine, 0.6 MB of Manifold for the contact pieces, 0.5 MB of QuickJS for parts made by code, and 0.6 MB of code.

Measured in Chromium 159 on Linux, with the app's own content policy. The page is what the browser holds for it in all, and an empty page holds 66 MB. The engine is what `cad.engine_mb` says.

| | Time | Engine holds | Page holds |
| --- | --- | --- | --- |
| Loading the engine and opening a 0.25 MB part | 0.9 s | 100 MB | 290 MB |
| The same part again | 0.3 s | 100 MB | |
| A file of 50 MB with 600 bodies | 10 s | 358 MB | 627 MB |
| Stopped | | 0 | 185 MB, given back later by the browser |

The engine takes 100 MB when it starts and never gives memory back until it stops. It may not take more than 1,024 MB. A part that needs more is refused in clear words.

`pnpm test:browser` repeats this, and fails if the engine gets into the page or the policy blocks anything. Give it `webkit` to try that browser, and a STEP file to measure your own. CI runs both browsers when this package changes.

## The app's content policy

The engine's own code writes small functions as text, with `new Function`, and the app forbids that. `without-eval.ts` recognises those few texts and makes the same functions in the normal way. Any other text goes to the browser, which refuses it. The engine's file is not changed.

## Licences

| What | Licence |
| --- | --- |
| [replicad](https://github.com/sgenoud/replicad) 1.2.2 | MIT |
| [replicad-opencascadejs](https://github.com/sgenoud/replicad) 1.2.1, with Open CASCADE Technology | LGPL-2.1 |
| flatbush 4.10.0 | ISC |
| opentype.js 2.0.0 | MIT |
| manifold-3d 4.0.0 | Apache-2.0 |
| [QuickJS](https://bellard.org/quickjs/), in quickjs-emscripten 0.32.0 | MIT |

The texts are in `licences/`. The LGPL lets users put their own build of the engine in place of ours. That works because it stays a file of its own, `replicad_single.wasm` with `replicad_single.js` beside it, and nothing checks its hash. Keep it so. A release has to carry these texts and a link to the source.
