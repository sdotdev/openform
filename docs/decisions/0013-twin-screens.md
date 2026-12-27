# 0013: The twin's screens

2026-12-27. App shell.

- **Plain Three.js, not React Three Fiber.** The 3D view has one job: put solids where it is told. One class with one drawing loop does it, and the loop runs only when something changed. A second renderer beside React would add size and a loop of its own.
- **Both panels load when first shown.** The first screen and an open project carry neither Three.js nor the simulator. The worker starts at the first Start or Step.
- **The twin outlives its panels.** A run goes on while the 3D view or the Run panel is on screen, and pauses when neither is. Closing the project ends the worker.
- **Nothing is guessed.** A part without a shape is listed as "no shape yet" and not drawn. Records hold no shapes, and no command reads a firmware file yet, so the app has neither. `twin/supply.ts` is the one place to connect them when package 2.7 does.
- **No Run panel while nothing can supply firmware**, the same way the Agents panel is absent from a core that keeps no events.
- **The content policy** gains `script-src 'self' 'wasm-unsafe-eval'` and `worker-src 'self'`, for the physics worker and its WebAssembly, and nothing else. The browser tests run under the same policy. It refuses style elements made by scripts and style attributes in HTML, so the theme switch and the start screen now use classes.
- **Browser tests supply their own firmware and shapes**, through a file that only the test build puts in place of `supply.ts`. The shipped app has no test hook.
- **The worker stops when idle:** at the end of a run, and two minutes after a pause. The last frame stays on screen. Start then runs up to the same moment again, which gives the same result because runs are exact.

## Memory

Linux, release build, no GPU, one example project, PSS of all the app's processes:

| State | MB |
| --- | --- |
| Project open, 3D and Run never opened | 229 |
| 3D open, and still after hiding it | 328 |
| After a run, the worker ended | 353 |

The limit at rest is 350 MB. Before 3D is first opened the app is well under it. **After 3D it is not, by about 3 MB**, because the web view does not give the memory back: after hiding, the web process still holds about 50 MB more heap, 20 MB more anonymous memory and 20 MB more of the software graphics libraries (LLVM and Gallium). A computer with a GPU will differ, and has not been measured. Before the worker was stopped when idle, the figure after a run was 415 MB.
