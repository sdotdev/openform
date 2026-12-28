# 0041: A part can be a build123d script

28 December 2026. Package 2.17. The owner asked for scripting languages that are widely used, as one method among the tools.

## Decided

- **The language is build123d**, a Python library for exact shapes (Apache-2.0). It stands beside part code (0018) and does not replace it. A part's file says which one it is: `.js` or `.py`.
- **A part keeps its script as its source.** Sizes are plain numbers with a comment: `width = 60  # [10:200] Width`. The user changes them as fields. The finished solid is in the variable `part`.
- **It ships in the app.** It needs no Python on the user's computer and no download.
- **The script is hostile, so it runs in a sealed box:** Pyodide, which is Python in WebAssembly, in a worker, in a frame without an origin. The frame's policy allows no network. The one way out is a text.
- **Nothing in that text is believed.** The CAD engine reads the shapes again, measures them and writes the STEP file, as for part code.
- **An agent can try a script before it saves it:** the checks of 0040 take `language: "build123d"`.

## Why build123d

Six parts, from a plate to a gear, were written from the same words by fresh agents of a small and a middle size, in each language. All 36 ran at the first try. They were compared with a part made by hand.

| | Right, small model | Right, middle model | Shapes | Licence |
| --- | --- | --- | --- | --- |
| Part code | 5 of 6 | 6 of 6 | Exact | Ours, on replicad (MIT) |
| build123d | 5 of 6 | 6 of 6 | Exact | Apache-2.0 |
| OpenSCAD | 5 of 6 | 6 of 6 | Triangles only | GPL-2.0 or later |

So the language does not decide whether such a part is right. build123d was chosen for the rest: agents know it without being told how, it makes sweeps, lofts, shells and threads that part code cannot, and it gives exact shapes with STEP. OpenSCAD gives triangles, cannot round an edge that is already there, and is GPL. CadQuery uses the same engine in an older style.

## How the box holds

- **The app's own content policy stays as it is.** The frame is a file of the app with a policy of its own: `default-src 'none'`, the one small script in it by its SHA-256, WebAssembly, and a worker made from text. The worker takes that policy over. Tauri gives every file one policy, so openform opens its window itself and answers for this one file with the stricter one.
- The page hands every file to the box, so nothing in it ever asks for an address.
- Text is never turned into JavaScript. Pyodide does that in five places, which are replaced by plain functions before it starts.
- **The app reads the answer with care.** The frame lets one answer through for each question, up to 50 MB. Only its first line, up to 200,000 letters, is taken apart. An answer of nothing but brackets once took the page down in a trial. Whatever comes that was not asked for ends the box at once, or a script could keep the page busy after an honest answer.
- **No code of a script runs in the frame itself,** only in the worker. On Windows, Tauri's web view puts the key to its commands into every frame, and the worker is without it. The test in the real app looks for it there.
- **A body that is not closed, or whose faces do not meet, is refused,** as its volume and mass would be wrong. It is looked at before and after it is written to a file, because writing can hide such a fault.
- **What Python says about a mistake** is shown on one line, in quotation marks, without characters that hide or turn text, and 500 letters at most. An agent reads it too.
- **Python does not get the browser by name** (`js`, `ctypes` and the like). The policy is what keeps a script from the network. This keeps it from memory that has no limit.
- **How it was tried:** code in plain JavaScript takes Python's place and tries fourteen ways out: requests, sockets, scripts, modules, storage, the page, Tauri's commands, the app's own files, workers in workers. It runs in Chromium and WebKit, and in the real app (`tests/app/specs/script.spec.mjs`). None worked. An independent reader tried more and found the crash, the flood and the damaged body above. All are repaired, each with a test.
- **Limits:** 768 MB for Python and its shapes, 3 minutes for all that one change sets off, 1,000,000 letters of code from a file and 200,000 in an agent's question. Past a limit the box ends, and the part stays as it was.

## What it costs

| | |
| --- | --- |
| Download | About 25 MB more |
| On disk | About 33 MB more |
| First script after a pause | 6 seconds |
| A changed size after that | 0.2 to 1.2 seconds |
| Memory while it works | 0.9 GB for the whole page, with the CAD engine |
| Memory 15 seconds after the last script | None for the box |

Measured in Chromium on Linux. In the real app, with a test build:

| | First part | Another size | Page before | While it works | When the box is gone |
| --- | --- | --- | --- | --- | --- |
| Windows (WebView2) | 10.0 s | 1.4 s | 121 MB | 1125 MB | 445 MB |
| Linux (WebKitGTK) | 11.5 s | 1.4 s | 196 MB | 1398 MB | 470 MB |
| Mac (WKWebView) | 11.6 s | 1.9 s | 94 MB | 1178 MB | 290 to 430 MB |

What is left at the end is the CAD engine, which goes after its own pause. On the Mac this is the footprint, as Activity Monitor shows it: `ps` goes on counting memory that WebKit has given back.

## Licences

build123d and most of what is with it are Apache-2.0, Pyodide is MPL-2.0, Python has its own licence. **Open CASCADE here is another build than the CAD engine's:** version 8.0.2, LGPL-2.1 with its exception, from the wheel nanocct 8.0.2.2 without changes to its source. `tools/trim.py` leaves out whole libraries, those for pictures, documents and files, and changes none that stays. All texts and where the source is are in the app's notices, made by `packaging/notices.mjs`. Whoever publishes a build has to offer that source, as for the CAD engine.

## Limits

- **WebKit cannot end a worker while WebAssembly runs.** An endless script went on in the background after Stop, with 1.3 GB. So the loops of a script now ask for the time at every 256th turn, which steps out of WebAssembly, and there WebKit ends it. One single step that takes very long, such as a huge cut, still goes on until it is done.
- **On a Mac, memory could stay in use after several scripts. There is a repair, and few measurements of it yet.** After a script that took all memory, one that was stopped and a good one, the page still held 1.3 GB (28 December 2026). Each alone gave it back. The test in the real app fails above 1,000 MB.
  - The cause found by leaving steps out: the new box started while the big one was still ending. Now it waits one second. It is a race, so one good run proves little. Without the wait, the sequence left 1,285, 1,301 and 1,143 MB, and once 412 MB. With the wait, the real app's test left 443 MB, and a script that takes all memory and never ends, stopped with the next one right behind it, left 506 MB (one run each, macOS 26, 28 December 2026). The Mac's checks on main measure it again each time.
  - WebKit has known faults in this place: ended workers kept their memory ([313389](https://bugs.webkit.org/show_bug.cgi?id=313389), repaired in April 2026), and WebAssembly that is busy could go on after it was told to end ([289686](https://bugs.webkit.org/show_bug.cgi?id=289686), closed as repaired in August 2026). On macOS 26 a stopped script did end: the page used no processor time after it. Older macOS versions were not tried. (Read on 28 December 2026.)
- **Code that gets round the closed names can take memory through the browser,** and a page cannot limit that. Nothing gets out, but in WebKitGTK the frame shares the app's process, so the window can end. What is saved stays. A process of its own for the box would end this, and is the next step if it ever matters.
- **Some of build123d is left out** to keep it small: lettering, files, 3MF, SVG and DXF. Three small functions of ours stand in for the parts of scipy that common scripts need. scipy itself is 14 MB.
- **One box for the whole app, and a Python of its own for each open project.** The box is taken away before another project's script, and when its own project closes. An agent's question and the user's change wait for each other, and a script can change the Python that the next one gets until the box goes. What it leaves is measured every time, so this can spoil a part and not the project.
- A new version of build123d or Pyodide can move what is left out or replaced. The tests of `packages/script` notice it.
- That a script makes a sound part does not say that it is the right part.

## Not chosen

- **Python on the user's computer.** It has to be installed, and a script would have all the rights of the user.
- **A download at the first script.** It saves 25 MB for those who never use it, and costs everyone else a question and a wait.
- **Scripts everywhere.** Firmware is code already, and prices and wires stay as easy to change by hand as before.
