# 0019: Opening CAD files in the app

27 December 2026. Package 3.1.

## Decided

- **One file is one part.** A file with several named parts asks which of them belong to this one. They move as one piece. The others can be added by opening the file again. Importing an assembly as a product, with each copy in its place, needs its own step.
- **A missing unit is always asked, and nothing is chosen beforehand.** The question shows how large the part would be in each unit, because a size is easier to judge than a unit.
- **The part is saved first, then the user's file, then what was made from it.** When the file cannot be saved, the new part is taken away again. When only the shape cannot be saved, the part and its file stay, and "Make its shape again" goes on from there.
- **The first part stands where its file has it. Later ones stand beside what is there,** and the app says that nobody has said yet where they belong. It never guesses a position in the product.
- **A part has no weight until a material is chosen.** Then its record says `calculated`, with the geometry from `shape.json`. Filament counts as printed, so an outside shape alone gives a range and not one figure.
- **The CAD work belongs to the open project, not to a panel** (`src/cad/store.ts`). A file goes on opening while the user looks at something else. One file is opened at a time, and the engine loads with the first.
- **A file may have 50 MB,** measured in the real app on Linux with balls as STL. All processes of the app together took at most 1.1 GB for 10 MB, 1.5 GB for 25 MB, 2.0 GB for 50 MB and 3.6 GB for 100 MB. The last is too much for a computer with 8 GB.
- **What the largest NIST files take** in the real app on Linux, as a debug build. The largest file, 6.1 MB, is in after 13 s with 1.1 GB at most. The hardest shape, `nist_ctc_02` with 3.6 MB, takes 26 s and 1.3 GB. The CAD engine stops after two idle minutes, and the app is back at about 0.5 GB, against 0.25 GB for an empty project. The plan has no limit for opening a file. Its 700 MB for the running demo is passed while a file opens, for as long as that takes.
- **The shape and the weight are saved one after the other,** because the core has no single step for both. When the second fails, the part says that its weight is out of date and offers to make it again.
- **Files are dropped on the page, not on the shell** (`dragDropEnabled: false`). The page gets the contents and never a path, so it needs no right to read files.
- **The 3D view and the parts list only read what was made.** They never start the CAD engine.

## Parts made by code

- **The part follows a size 0.4 s after the last change.** The old shape stays on screen, and in the project, until the new one is made. A size that changes meanwhile makes the result useless, so that one is not saved.
- **A size that the code cannot make stays in its field,** with the reason below it and a way back to the old sizes. Nothing is saved.
- **Other code keeps the sizes that the user changed,** where it still has them and allows them.
- **Code runs only when the user asks for a shape:** a changed size, other code, or "Make its shape again". Opening a project runs none. What the code may do is in decision 0018.
- **A new part begins with a small plate as code,** and not with an empty page.

## Not chosen

- **Following each key at once.** Typing 125 would make parts of 1, 12 and 125 mm, and three versions.
- **Opening through the core by path.** Then the page would need a right to name files anywhere on the computer.
- **Adding every part of an assembly at once.** Without places and joints they would be a pile that looks like a product.
