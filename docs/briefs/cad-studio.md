# CAD studio (4.4)

Done when a person can select, resize, section, explode, check fit and export. The vision has it in [beginning.md](../beginning.md), 5.5. Written on 27 December 2026.

## What is there

- **Files:** STEP and STL open, are measured and stay as they were ([0019](../decisions/0019-cad-files-in-the-app.md)).
- **Parts made by code,** with sizes as fields and limits. The part follows a change ([0018](../decisions/0018-parts-made-by-code.md)). All of this is in the tab "Parts".
- **The model:** turn, zoom, "Show all", the overall size, and colours by material. Pieces that touch in a run are tinted, and those of a problem that was picked are lit.
- **Contact in the run** uses simpler solids that can lie outside the true shape. It is quick enough to move, and too rough to say that two parts fit.
- **The CAD engine** has the exact shapes of STEP files and of parts made by code. It can already turn a part into an STL file, but no screen offers it.

## What is missing

| Wanted | Missing |
|---|---|
| Select | Pointing at a piece in the model does nothing, and the list under it is only read |
| Resize | The sizes are in another tab, away from the model |
| Section, explode | Nothing |
| Check fit | Nothing looks at the exact shapes of two parts together |
| Export | Nothing gives a file to take away |

## The pull requests, in order

Each is useful without the next.

1. **Select and resize.** A click in the model or in the list picks a piece. Its size and weight show under the model, with the size fields of a part made by code. A change goes to every piece of that part, and it says so.
2. **Section and explode.** Section cuts the picture along one of the product's three axes, with a slider for where, and shows the cut faces filled. Explode moves the pieces apart, with a slider for how far. One of the two at a time, because a cut is measured on the product as designed. Both change the picture and never the project. The view says so in words, because an exploded product looks like another design. While a run plays, explode is off.
3. **Check fit.** See below.
4. **Export.** One part or the whole product, as STEP to go on working, STL and 3MF to print, and GLB to show. An export is saved in the project's folder with the versions that it was made from, so it says when it is out of date. Each file is read again after writing, and its size is compared. A part that only exists as triangles cannot become a STEP solid, and that is said. What was decided while building it is in [0032](../decisions/0032-files-for-other-programs.md).

Not in here, each for its own brief: measuring between two points, orthographic views, bringing in an assembly with its places, screws and threads, and handing over to a slicer.

## Controls in the model

- One row under the picture. The buttons that turn and zoom are first, as now, then "Section" and "Explode". Each opens its slider in the row below.
- Everything works by keyboard and has its name in words. The picture says in text what it shows.
- Blue stays the one colour for what was picked, whether in the list, the model or the run. Red stays for contact.
- The view still draws only when something changes.

## Check fit

- It takes each pair of pieces whose boxes come close, puts their exact solids where the design has them, and works out the volume that they share, or the smallest gap between them.
- **It says one of four things:** they overlap, with the shared volume and where. They touch. They are apart, with the gap in mm. Or it was not checked, with the reason.
- **Its tolerance is part of the answer.** Closer than that counts as touching. The figure comes from measured cases with known gaps, and not from what the engine promises.
- **What it did not check is always listed:** pieces without a shape or a place, shapes that are only triangles (STL), joints at any other angle than the one drawn, and how much a printer or a cutter is off. "Fits" is never said without that list.
- Two pieces that are fixed together may touch. An overlap is always named, because it may be a press fit or a mistake, and only a person knows which.
- It runs when the user asks, and can be stopped. The result is saved with the versions that it looked at.
- What was decided while building it is in [0031](../decisions/0031-check-fit.md).

## Tests

- **Known answers:** a pin in a hole with 0.05 mm of room, a shared volume that can be worked out by hand, faces that only touch, and a turned piece.
- **Exports:** size and volume, read back from the file and within a stated tolerance.
- **In the browser,** on the example desk arm: by mouse and by keyboard, with the words that a screen reader gets.
- **In the real app** on Linux, once for each pull request.
