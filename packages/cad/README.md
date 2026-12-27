# The CAD engine

Opens CAD files in a web worker, on the user's own computer. Nothing is sent anywhere.

```ts
import { CadClient } from "@openform/cad";

const cad = new CadClient(() => new Worker(new URL("@openform/cad/worker", import.meta.url), { type: "module" }));
const { bodies } = await cad.run({ job: "open_step", bytes });
```

- **It starts with the first job** and stops after two minutes without one, or at once when it is idle and holds more than 400 MB. `close` stops it for good.
- **A job may take 60 seconds**, or as many as you give. The third argument is an `AbortSignal`, for a button that stops it.
- **A `CadProblem` has a message that is ready to show.** Its `kind` says what happened: `refused` (something is wrong with the file), `too_slow`, `crashed` or `stopped`. After the last three the engine has ended, and the next job starts a new one. The page is never affected.
- **Jobs run one at a time.** Everything a job makes is freed when it ends, also after an error.
- **Import only `@openform/cad` in the page.** It is 3 KB. The worker's entry brings the engine in, so a project without CAD never loads it.

For now a job gives the size and volume of each solid body in a STEP file. The rest of 3.1 comes next.

## Size and memory

It adds 22.3 MB to the installed app, or 4.9 MB compressed: 21.9 MB of engine and 0.4 MB of code.

Measured in Chromium 159 on Linux, with the app's own content policy. The page is what the browser holds for it in all, and an empty page holds 66 MB. The engine is what `cad.engine_mb` says.

| | Time | Engine holds | Page holds |
| --- | --- | --- | --- |
| Loading the engine and opening a 0.25 MB part | 0.7 s | 100 MB | 290 MB |
| The same part again | 0.2 s | 100 MB | |
| A file of 50 MB with 600 bodies | 10 s | 358 MB | 627 MB |
| Stopped | | 0 | 185 MB, given back later by the browser |

The engine takes 100 MB when it starts and never gives memory back until it stops. It may not take more than 1,024 MB. A part that needs more is refused in clear words.

`pnpm test:browser` repeats this, and fails if the engine gets into the page or the policy blocks anything. Give it `webkit` to try that browser, and a STEP file to measure your own.

## The app's content policy

The engine's own code writes small functions as text, with `new Function`, and the app forbids that. `without-eval.ts` recognises those few texts and makes the same functions in the normal way. Any other text goes to the browser, which refuses it. The engine's file is not changed.

## Licences

| What | Licence |
| --- | --- |
| [replicad](https://github.com/sgenoud/replicad) 1.2.2 | MIT |
| [replicad-opencascadejs](https://github.com/sgenoud/replicad) 1.2.1, with Open CASCADE Technology | LGPL-2.1 |
| flatbush 4.10.0 | ISC |
| opentype.js 2.0.0 | MIT |

The texts are in `licences/`. The LGPL lets users put their own build of the engine in place of ours. That works because it stays a file of its own, `replicad_single.wasm` with `replicad_single.js` beside it, and nothing checks its hash. Keep it so. A release has to carry these texts and a link to the source.
