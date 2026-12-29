# 0054: An agent saves a shape, and sees the whole product

**Date:** 28 December 2026. **Status:** asked for by the owner ("make sure the ai can make the 3d models of everything", "and check its work too"). Changes 0035 and 0040, where no tool changes the project.

## Why

With a real AI a desk lamp stayed half drawn. The agent wrote code, tried it with "shape", and had no way to make it the part's shape. Part code also has no sweep, so a curved neck could not be made in a design block at all.

## Decision

- **`save_shape`** builds code as `shape` does (in the agent's own box) and keeps it as the part's shape, in the open project. A part that is not there is made, with its pieces where `at` says. It asks nothing: the version before is kept, and "Undo these changes" under the answer takes it out. It is the only tool that is not marked read-only; none is marked destructive or open to the world, so Codex runs it unasked (tried with the real program and a made-up model, as the other four).
- **It does not replace the user's own CAD file,** and it saves nothing for an agent that works in a copy of the project.
- **`look`** is one picture of the whole product from four sides, each piece in its own colour, cut open on request, with the box of each piece and those that hang in the air. `shape` can cut open too.
- **A design block may give `"language": "build123d"`,** so that an agent without tools can make a sweep or a loft. Its script runs in a Python of its own.

## Looked at

blender-mcp, build123d-mcp, text-to-cad and CADSmith all do the same: write code, run it, look at renders from several sides, take numbers from the geometry and not from the picture, repair. Blender itself was not added: it is GPL and would have to be the user's own separate program, its meshes are not the exact solids that fit, export and printing work with, and it runs any Python outside a sandbox.

## Limits

- A script that was saved runs again in the project's own Python when the user changes a size, as any script in the project does.
- "fit" could not compare the swept neck of the test lamp with the shade and the bulb, and says so.
- Tried in the real app with the fake agent. No real AI has used these tools.
