# 0018: The code of a part runs in a JavaScript engine of its own

**Date:** 27 December 2026. **Status:** decided.

## Decision

An agent can write a part as code. openform takes that code for hostile, and runs it in **QuickJS**, a small JavaScript engine compiled to WebAssembly, inside the CAD worker.

- **The box starts empty.** It has the plain JavaScript language and nothing of the browser: no network, no files, no page, no messages, no timers.
- **There is one way out:** a function that takes a text. Outside, `packages/cad/src/code.ts` reads it and checks everything: the function has to be on a short list, numbers have to be finite and below 1,000,000, and shapes are only ever known by a number.
- **Filters are written down, not run outside.** `(e) => e.inDirection("Z")` runs inside against a pretended edge. The names it called are checked and then done on the real one.
- **Limits on the code itself:** 5 seconds of its own time, 64 MB, 50,000 steps.
- **A limit on the memory that it takes through the CAD engine:** 1,000,000 lines, faces, shapes and the like. The engine's own 1024 MB do not cover them, because each also takes up to 340 bytes of JavaScript, which a browser does not let a page limit. So openform counts them. Before, code that moved one drawing 40,000 times took 3.7 GB.
- **A limit on its time:** 3 minutes for all that one change sets off, from running the code to the triangles and the contact pieces. Before, a ball of 100 m kept one processor busy for up to 15 minutes. Files that the user opens keep their 15 minutes, because large ones need them.
- **Past either limit the worker ends**, with everything that it held. The part stays as it was, and its card says why. The next part gets a new worker.
- **The result is a STEP file**, read back before it is handed over. From then on a part made by code is like any part the user brought.

## Why

- **The app forbids turning text into code**, by its content policy (`script-src 'self' 'wasm-unsafe-eval'`). Running the code as it is would mean loosening that for the whole app. QuickJS only reads it as data.
- **A worker is no box.** Code in one can use the network, the page's storage and the app's own messages. Taking those names away one by one always leaves one behind.
- **A fault in QuickJS stays in its own memory**, because WebAssembly cannot reach further. Every build gets a new one.

## What was not chosen

- **A list of steps as data instead of code.** It is safer still, but it cannot repeat or calculate, and agents know replicad's code already.
- **Another process or a container.** They need more from the user's computer, and the engine already runs in the page.

## What it costs

0.5 MB more in the app, loaded only when a part made by code is built. A step costs one text each way, which is small beside the work of the CAD engine.

## How much it can still take

Six hostile parts in the real screen in Chromium, on Linux. Each number is the most that the whole page took at once.

| What the code does | Memory | How it ended |
|---|---|---|
| Moves a drawing of 3000 lines up to 40,000 times | 0.6 GB | Too many shapes, after 4 s |
| Puts that drawing on up to 40,000 planes | 1.2 GB | Too many shapes, after 58 s |
| Rounds up to 45,000 boxes | 0.7 GB | 3 minutes |
| Tries 40,000 roundings that find no corner | 0.7 GB | 3 minutes |
| Copies that drawing 40,000 times | 0.3 GB | It worked, after 2 s |
| Returns one ball of 100 m | 1.0 GB | 3 minutes |

## What stays open

- WebView2 on Windows and WebKit on the Mac were not measured. The limit counts the same there, but each thing may take more or less memory.

- A new version of replicad can change what a listed function does with its input. Read the changes before moving to one.
- The code can still make a part that is wrong or useless. What it makes is measured and shown like any other part.
