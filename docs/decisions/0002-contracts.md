# 0002: Rust types are the contract, and TypeScript is written from them

**Date:** 27 December 2026. **Status:** decided.

## Decision

`crates/contracts` holds every shape that crosses between parts of openform. `ts/generated.ts` is written from it by `pnpm contracts`. A test fails when the two differ, and a second one writes real Rust output to `ts/samples.ts`, which the TypeScript compiler then checks against the generated types.

## Rules

- **Events:** the schema version goes up when an old reader would misunderstand: a meaning changes, or something required goes away. It does not go up for a new kind, a new optional field or a new choice in a list. A reader keeps an event it cannot read, shows it as unknown and counts its `sequence`.
- **Text on its way is not an event.** It travels as a preview, without a number. Thinking exists only as a preview, so it cannot be saved.
- **Changes name the revision they started from.** A revision is a fingerprint of a record's contents. The screen never sends a whole project, because an old copy would overwrite an agent's newer work.
- **Only the core says who supplied a figure.** An agent's figure is an estimate until the user confirms it.
- **A file changed on disk counts as the user's work.** If it says `supplied_by: user`, openform believes it, because it cannot know who typed it. So an agent must never edit the project's own files. Package 2.3 gives agents a folder of their own, and takes their edits in as the agent's.
- **Rust marks what it could not read.** Such an event has `unreadable: true`, so TypeScript never guesses. An unknown `source` becomes `other`, and is never shown as live.
- **A yes for a whole run names exactly what it covers.** An empty list covers nothing.

## Why not something else

- Types written twice by hand drift, and the mistake shows up at run time.
- JSON Schema as the source would add a third language, and its generators handle Rust's tagged enums poorly.
- A generator that runs during the build hides the result. A written file shows every change to a contract in the pull request.
