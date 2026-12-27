# 0013: The twin's screens

2026-12-27. App shell.

- **Plain Three.js, not React Three Fiber.** The 3D view has one job: put solids where it is told. One class with one drawing loop does it, and the loop runs only when something changed. A second renderer beside React would add size and a loop of its own.
- **Both panels load when first shown.** The first screen and an open project carry neither Three.js nor the simulator. The worker starts at the first Start or Step.
- **The twin outlives its panels.** A run goes on while the 3D view or the Run panel is on screen, and pauses when neither is. Closing the project ends the worker.
- **Nothing is guessed.** A part without a shape is listed as "no shape yet" and not drawn. Records hold no shapes, and no command reads a firmware file yet, so the app has neither. `twin/supply.ts` is the one place to connect them when package 2.7 does.
- **No Run panel while nothing can supply firmware**, the same way the Agents panel is absent from a core that keeps no events.
- **The content policy** gains `script-src 'self' 'wasm-unsafe-eval'` and `worker-src 'self'`, for the physics worker and its WebAssembly, and nothing else. The browser tests run under the same policy. It refuses style elements made by scripts and style attributes in HTML, so the theme switch and the start screen now use classes.
- **Browser tests supply their own firmware and shapes**, through a file that only the test build puts in place of `supply.ts`. The shipped app has no test hook.
