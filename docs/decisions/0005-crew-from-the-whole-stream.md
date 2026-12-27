# 0005: The crew view reads the project's whole stream and keeps one run

**Date:** 27 December 2026. **Status:** decided.

## Decision

`CrewFeed` in `packages/crew` takes every event of a project's stream. It looks for gaps first, with the `StreamReader` from the contracts, and only then picks out the run to show. The crew on screen is worked out from those events and nothing else.

## Rules

- **Nothing that follows a gap is shown.** The feed asks the core for what is missing, and the reader is told that the crew may be out of date until the answer is in.
- **When the core's events differ from those on screen, the feed starts again from event 1.** It never patches. It does the same when an answer shows that the core now holds fewer events than were read.
- **History is not played.** While old events are read, the last whole crew stays on screen. Then the new one appears at once, without motion.
- **One run is held at a time.** Choosing another reads the stream again. The core holds the history; the screen keeps the last 400 lines of the log, as words and not as events, because an event can hold whole diffs.
- **A crew is as real as its least real event.** One sample event among live ones marks the whole crew. Only the exact source `live` goes without a note.
- **An event that leaves out its run or its agent takes them from its session.** Earlier events say whose session it is. What still fits no agent is counted and mentioned. An event whose run cannot be told at all is left alone, because it may be a chat outside any run.
- **Only a closing event closes something.** An open question or action stays until its own end, or the end of its turn, whatever its task does.
- **Interrupted is not failed and not finished.** An agent, an action or a run that was cut off is shown as interrupted. When a run ends, nothing in it is shown as still going, except a clash that waits for the user.
- **A result belongs to its attempt.** What an action did for an earlier attempt is never shown as the outcome of the next.
- **An event that cannot be read is counted, kept in the log and named as unknown.** Nothing inside it is used.

## Why not something else

- A stream filtered by run always looks as if it has gaps, so a real gap could not be told apart.
- A crew sent ready-made by the core would be a second copy of the truth, and a mistake in it could not be traced to an event.
- Holding every run would grow with the project's age, to save a read that takes a moment.
