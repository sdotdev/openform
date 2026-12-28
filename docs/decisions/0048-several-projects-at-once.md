# 0048: Several projects at once

28 December 2026. Asked for by the owner. The core could already hold several projects, but the window showed one.

## Decided

- **Each open project is a tab in the header,** in the order in which they were opened. Opening one that is open already shows its tab. "Go to" with a project's name is also in the list of commands.
- **Home closes nothing.** It shows the first screen, and agents in the open projects go on. The cross on a tab closes that project, and the one beside it comes on screen.
- **A project behind keeps its session, its typed text and its agents, and has nothing drawn.** Its panels are made again when it comes back. That is cheaper than hidden panels, and no hidden panel can take a dropped file or a key.
- **"Needs you" stands on the tab of a project behind** when one of its agents waits for an answer. No other sign: openform does not count what happened there.
- **A warning is not hidden with its project.** That an agent works while a preview runs is said above whatever is on screen, with the project's name and the button that stops the preview.
- **What cannot be saved is never lost by going away.** A tab or a window that cannot close shows the project and why. If the screen itself breaks, the text of every open project can still be saved or copied.

## Measured

The real app on Linux, a debug build that draws without a graphics card. The desk arm, copied three times, each in the 3D model. All of its processes together, shared memory counted once.

| | MiB |
| --- | --- |
| First screen | 263 |
| One project, 3D model on screen | 427 |
| Two | 453 |
| Three | 473 |
| Three, after 150 idle seconds | 470 |

- **A project more takes 20 to 26 MiB.** The simulation and the CAD engine of each stop after two idle minutes, as before.
- **The limit of 350 MB is not met on Linux with a 3D model on screen, with one project or with three.** [The trial](../findings/0.1.md) measured 514 there without any of openform's work, 228 on Windows and 173 on a Mac. A released build on a computer with a graphics card is still to be measured.
- **Going from one 3D model to another 40 times took 324 MiB more. Now it takes 91,** and it stops growing after the first ten. WebKit frees a canvas long after it has gone ([a known fault](https://bugs.webkit.org/show_bug.cgi?id=218305)), so openform makes it empty when it leaves the screen.
- **Closing a project gives little back** until WebKit clears up by itself.
