# 0005: The crew view reads the project's whole stream and keeps one run

**Date:** 27 December 2026. **Status:** decided.

## Decision

`CrewFeed` in `packages/crew` takes every event of a project's stream. It looks for gaps first, with the `StreamReader` from the contracts, and only then picks out the run to show. The crew on screen is worked out from those events and nothing else.

## Rules

- **Nothing that follows a gap is shown.** The feed asks the core for what is missing, and the reader is told that the crew may be out of date until the answer is in.
- **When the core's events differ from those on screen, the feed starts again from event 1.** It never patches.
- **History is not played.** While old events are read, the last whole crew stays on screen. Then the new one appears at once, without motion.
- **One run is held at a time.** Choosing another reads the stream again. The core holds the history; the screen keeps the last 400 lines of the log, as words and not as events, because an event can hold whole diffs.
- **A crew is as real as its least real event.** One sample event among live ones marks the whole crew. Only the exact source `live` goes without a note.
- **An event that fits no agent is counted.** An action needs both its run and its agent to be shown.
- **An event that cannot be read is counted, kept in the log and named as unknown.** Nothing inside it is used.

## Why not something else

- A stream filtered by run always looks as if it has gaps, so a real gap could not be told apart.
- A crew sent ready-made by the core would be a second copy of the truth, and a mistake in it could not be traced to an event.
- Holding every run would grow with the project's age, to save a read that takes a moment.
