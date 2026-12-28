# What a part's files hold

Input for package 2.7. It says what the app keeps for a part with a CAD shape, what each reader needs, and when it is out of date. `packages/cad` makes all of it from one file, in one job called `make`.

## Two artifacts

**1. The source, kept byte for byte.** It is the user's own STEP or STL file, or later the code of a part made in openform. It is never written again. Kind `shape`.

What the user said about that file is part of the source too: the same bytes in inches are another part, and one STEP file can hold several parts. It is kept in a second file of the same artifact, `source.json`:

```json
{ "format": 1, "unit_mm": 25.4, "bodies": [0, 2] }
```

| Field | Holds | Left out |
| --- | --- | --- |
| `format` | The version of this file, now 1. A reader refuses a number it does not know | Never |
| `unit_mm` | How many mm one unit of the file is, above 0 and up to 1,000,000 | When the file says its own unit. For STL it always has to be there |
| `bodies` | Which bodies belong to the part, from 0, in the order in which `open` lists them. Ascending, each once | When all of them do |
| `sizes` | For a part made by code: the sizes that were changed, by name, such as `{ "width": 60 }` | When none was changed |

It is written for every source, also when only `format` is in it. It is a `StoredFile` with a SHA-256 like the CAD file beside it. An artifact's revision covers all its files, so another unit makes the shapes out of date by itself.

**2. What was made from it.** Kind `shape`, about the same part, with the source as its `SourceAt`. It can always be made again, so it may be deleted to save space.

| File | Holds | Read by |
| --- | --- | --- |
| `view.bin` | Triangles to draw: corners, normals, corner numbers | The 3D view |
| `part.solids.json` | What `make` gives as `contact`: `solids`, `past_mm` and `mesh_mm`, or no solids and `why_none` | The twin and the 3D view. The core checks it first |
| `shape.json` | Everything below | The weights and the app |
| `part.step` | Only for a part made by code: the STEP file that the code gave | Whoever wants the part in another program |

| In `shape.json` | Why |
| --- | --- |
| `from.sha256` | Which source bytes. It has to match the `StoredFile` of the CAD file, or of `part.step` for a part made by code |
| `from.unit_mm`, `from.options` | The unit, the bodies and how fine. Other choices give other shapes |
| `from.tool` | Name and version, for `ArtifactVersion.tool` |
| `view`: how many corners and triangles, `colours`, `mesh_mm` | How to read `view.bin`, and how far it is from the true surface |
| `box_mm` | The box around it, `min` and `max`, along the axes of the file. The size on screen, and where the next part can stand |
| `contact` | `past_mm` and `mesh_mm`, or `why_none`, as in `part.solids.json`. The parts list can say that contact is not to be trusted without reading megabytes of solids |
| `geometry` | A copy of what goes in the part's record, for `weighParts` |
| `notes` | Sentences the user has to see |
| `sizes` | Only for a part made by code: each size with its label, unit, limits and the value that was used. The app shows the fields without starting the engine |

A name that ends in `.solids.json` is how the core finds the contact pieces, so the source artifact must not hold one. Both distances have to be shown to the user, and `why_none` is a sentence for them too.

`view.bin` is little-endian: the positions as 32-bit floats, the normals the same if there are any, then the triangles as 32-bit whole numbers. Nothing in it needs a parser, so it can go to the graphics card as it is.

Everything is in mm, in the space of the source file. For an assembly that is the assembly's space.

## Where they are

The app puts them in one folder for each part, under `cad/`, because the core keeps the folders of the records for itself:

```text
cad/Lid/lid.step
cad/Lid/source.json
cad/Lid/made/view.bin
cad/Lid/made/part.solids.json
cad/Lid/made/shape.json
```

The source of a part made by code is `cad/Plate/Plate.js`, in the place of the STEP file. For a build123d script it is `cad/Plate/Plate.py`. The ending says which language it is.

A reader finds a file by the last part of its name among the results about the part, never by the folder. When a part is removed, the core leaves its files in the folder, and the app says so.

## Why two sets of triangles

The view needs smooth curves, and contact needs few, closed and exact ones. One set for both would be too large for contact or too rough to look at. Weights use neither: for STEP they come from the true surfaces.

| | View | Contact |
| --- | --- | --- |
| Furthest from the true surface | 0.1 mm | 0.02 mm, or 0.1 mm for a very detailed part |
| Largest turn between triangles | 0.3 rad | 0.5 rad |

**The engine does not keep to the distance it is given.** On balls, rings and egg shapes its triangles were up to 2.1 times as far away. `packages/cad` therefore asks for 2.5 times less on such parts, and the figures it reports are the ones to use. Do not call the engine's own mesh function for anything that states a tolerance.

## Sizes

| Part | Source | `view.bin` | Compressed | Contact | Compressed |
| --- | --- | --- | --- | --- | --- |
| Desk arm lid, STEP | 105 KB | 51 KB | 9 KB | 61 KB | 10 KB |
| Desk arm base, STL | 273 KB | 98 KB | 33 KB | 133 KB | 17 KB |
| NIST CTC 01, 0.8 m long | 230 KB | 166 KB | 39 KB | 74 KB | 14 KB |
| NIST FTC 10, many curves | 316 KB | 746 KB | 230 KB | 100 KB | 26 KB |

Making them takes 1 to 7 seconds. The twin and the view must read the files and never start the CAD engine, which holds 100 MB or more.

## When it is out of date

Make the second artifact again when the source has a new version, when the unit, the bodies or the options change, or when the tool's version goes up. `from.options` also holds `date`, which is only for the evidence of the figures. Another date alone changes no shape, so leave it out when you compare. The part's `geometry` comes from the same run, so it is out of date at the same moment. Its material is not a source: the shape stays the same, and only the weight changes.

## What is still open

- **Assemblies.** A part that is used twice is there twice, and nothing says yet where each copy stands. Importing a whole assembly as a product needs that.
- **Very detailed parts.** All 11 NIST test parts are too detailed. Contact can seem to start up to 3 to 35 mm too early on five of them, up to 100 to 400 mm on four, and up to 0.8 and 1 m on the two largest. So a contact shape that is far off must never pass for a finding. `notes` tells the user, and the twin has to say the same.
