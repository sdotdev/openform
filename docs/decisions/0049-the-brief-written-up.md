# 0049: The brief written up, in `dossier.json`

**Date:** 28 December 2026. **Status:** decided.

## Why

The owner wants the Brief to read like the design dossier of a real product: what it is, what it could look like, what it must do, what it is made of and what is still open. `brief.md` is the user's own words and cannot carry that.

## Decision

- **One record, `dossier.json`, that a project may have.** A tagline and summary, up to three concepts with a sketch each, areas, limits, assumptions, open questions and who wrote it.
- **All of it is a proposal.** How far an area is (`Not designed`, `In progress`, `Modelled`) is never saved. openform works it out from the parts it names, their shapes and their places. No status says that anything was checked.
- **An agent hands it over as a `brief` block in the chat,** and openform saves it as the answer ends, as a design is (records 0034 and 0051). An agent may not change the file in its own copy, as with `brief.md`.
- **Concept sketches are SVG that the chat's AI draws.** It costs nothing beyond the chat and works with every AI. A sketch is only ever shown as an image, so it runs no code and fetches nothing, and it is always labelled as an idea that is not to scale. The engineering drawing under it is still made from the parts' shapes.
- **No new project format.** An older openform does not read `dossier.json` and leaves it where it is.

## Links

A requirement or a limit can open the parts it is about, Buy, the circuit or the code. The link is written in `dossier.json` by whoever writes the brief, with the line's exact words. openform never reads a link out of the words, and shows one only when the project has what it names. It is in the dossier and not in the requirement's record, because an older openform passes over a record with a field it does not know.

## Not decided here

- Sketches from an image model. It needs a way to get pictures out of the connected AI, or a paid key.
- Versions of the brief.
