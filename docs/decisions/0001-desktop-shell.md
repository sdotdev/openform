# 0001: Tauri 2 is the desktop shell

**Date:** 27 December 2026. **Status:** decided. Still untested on a real Mac and on 120 Hz screens.

## Decision

Build on Tauri 2. Keep every other part of openform free of Tauri, so that Electron can replace it without losing the engine.

## Why

Trial 0.1 ran the same screen in both shells on GitHub's Windows, macOS and Linux machines. See the [findings](../findings/0.1.md).

| | Tauri | Electron |
| --- | --- | --- |
| Shell size | 1.9 to 2.5 MB installer | About 270 MB unpacked on Linux |
| Idle memory with the 3D arm, Windows | 228 MiB | 218 MiB |
| Idle memory with the 3D arm, macOS | 173 MiB | 237 to 262 MiB |
| Idle memory with the 3D arm, Linux | 514 MiB | 499 MiB |
| 352,000 triangles on macOS, first 15 seconds | 60 fps | 60 fps |
| Later starts, Windows | 1.0 s | 0.65 s |

Size decides it. Memory is close on Windows and Linux, and Electron starts faster in most runs.

## Rule for the event stream

Send events to the screen in batches, about every 8 ms. Batches carried 80,000 events a second on Windows and Linux with none lost. When they were sent one at a time on Windows, the reply to the command was lost at about 10,000 a second and the page hung.

## Rule for anything that moves on macOS

The 3D scene fell from 60 to 30 fps after about a minute on macOS, and Electron did not. Apple's web engine halves the frame rate when macOS thinks the app's windows have stopped changing, and it does not count a 3D view as a change. Safari does the same.

- While anything moves, change one pixel of the page every 10 seconds. Every 20 seconds averaged 59 fps in two five-minute tests on GitHub's virtual Mac, but the slowdown once came 31 seconds after a change, so 10 is safer. We have not tested 10.
- Never time the twin with page timers. They fall to one tick a second in the same state. Run it in a web worker.

## Still open

- The fix is untested on a real Mac and on 120 Hz screens.
- No real graphics card has been tested. The Windows and Linux machines draw in software, so their frame rates and memory say little about a real computer.
- The first start on Windows took 6.9 to 7.9 seconds. The target is 3.
- Linux idle memory is over the 350 MB limit in both shells.

## What would change this

Switch to Electron if a real computer misses the 3D target only in Tauri, or if a macOS update brings the slowdown back and nothing supported stops it.
