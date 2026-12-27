# 0007: Each stream's history is one SQLite file outside the project folder

**Date:** 27 December 2026. **Status:** decided.

## Decision

`crates/core/src/history` keeps one SQLite file for the app and one for each project, in openform's data folder. A project's history follows its id, so moving or editing the project folder does not touch it. The files use a write-ahead journal and wait for the disk at every commit.

## Rules

- **An event is confirmed when `add` returns.** It has its `sequence` then, and only then is it shown.
- **The whole event is kept as JSON.** A new kind needs no change to the database, and an event this version cannot read is kept word for word.
- **Text is shown at once and saved joined,** after 200 ms, at 4 KB, or before the next event in its session. Thinking is never saved.
- **A session names its crew.** The run, task, attempt and agent in `session.ready` are filled into its later events, and an event that names others is refused.
- **A lock shows who is alive.** Each writer holds one, and the system lets go of it when the program ends. What a writer that is gone left open is closed as interrupted the next time the history is opened: approvals, tools, turns, attempts, runs and connections, in that order. Nothing is sent again. Package 2.3 decides what happens to the task of an interrupted attempt.
- **Only the core may add what `is_core_only` names.** `add` refuses it, and adapters use `add`. The core uses `add_as_core`.
- **`claim` comes before a prompt or an answer.** After a restart it says that the command already ran, or was cut short, and so must not run again. A command id starts with the time, in Rust and in TypeScript. After a repair, an unknown one made while others were being claimed is never run, because the repair may have missed it. Only times in ids are compared, never the computer's clock. The newest 10,000 commands are kept, and older ones never run again either.
- **Nothing is added to a turn after its end.** A tool, a question from the agent, text or a second end that comes later, as from a command that an agent left running, is refused with `TurnEnded`, after a restart too. The same event again is only a repeat.
- **A turn takes what is open in it along.** Tools and the agent's questions that are still open are ended right before the turn, in the same saving: tools as failed when the turn failed and as stopped otherwise, questions as withdrawn. openform's own questions stay open.
- **What this version cannot read stays open.** A newer version closes it.
- **`approval.closed` is saved before the answer is sent to the agent.** Otherwise a crash in between would show an answered approval as withdrawn.

## In the app

- The core opens a project's history together with the project, and closes it with it. The app's own history is opened when it is first needed.
- `read_events` answers from the history. New events go to one listener in the page, in batches, and the page gives them to whoever needs them (`transport.ts`).
- Every change to a project becomes a `project.changed` event, with who made it. The project's files are the truth, so a change is saved first and recorded after that. When recording fails, the project goes on, the user gets a `history_failed` notice, and the change is recorded later. At opening, the last recorded state is compared with the files, and what differs is recorded as work done outside openform.
- Work by agents is the other way round: `Core::history_for_work` must give a history that works before an agent starts or an answer is sent.

## Damage

Opening reads the whole file, with a checksum for each event and command. SQLite stops reading its journal at the first bad entry and says nothing, so two more things are checked:

- `events-1.confirmed` beside the file says how much was confirmed. It is written after each saving and not flushed, so it is a lower limit. It also says when commands were claimed, as at most eight stretches of time, and that part is flushed before a claim returns. Its checksums cover the history's name, so the file of another project is never believed. Only a missing or wrong file counts as damage. One that cannot be read, because a virus scanner holds it, is tried again for a second, and then the user is told that the history cannot be used at the moment.
- The journal must not hold more savings after the point where SQLite stopped. One is allowed, because a power cut can leave a last saving half written.

If anything is wrong:

1. The damaged file and its journal stay as they were, under their own names.
2. Every page of both is searched for whole events, which go into a new file. Pages in the journal that no finished saving follows are left out, because `add` refused what is in them. It counts from the moment it gets its name, so a crash during a repair changes nothing.
3. The events are numbered again without gaps, so `sequence` can change. Refer to an event by its `event_id`. A reader that asks for more than there is gets `StartAgain`.
4. A `problem.reported` event tells the user that the history may be incomplete.

## Limits

- The kill tests show that nothing is lost when openform is ended. They cannot show a power cut. A separate test checks on Linux that each event was flushed before it was confirmed. On a Mac, SQLite is told to ask the drive itself, which we have not tested.
- A checksum finds accidents, not tampering.
- After a power cut, damage to the last saving alone looks like a saving that was never finished.
- If the clock is set back after a repair, into a time when commands were claimed, new ones are refused until it has passed. A clock that was once far ahead does no such harm.
- After a power cut that also takes the end of the journal, `events-1.confirmed` can be too old to tell. Then the loss goes unnoticed.
- Damage to a missing end of a file cannot be counted, so the message says "at least".
- A history that is damaged while another window uses it is repaired only after that window closes.
- Damaged files are kept until the user removes them.
- Opening and reading 100,000 events (73 MB) must take under 2 seconds in a release build.

## Why not something else

- **One file for everything:** damage to one project would reach all of them.
- **Plain text lines:** easy to read, but finding repeats, numbering across two windows and undoing half-written groups would all have to be built.
- **SQLite's own recovery tool:** it is not part of the library, and it cannot tell a whole event from a changed one.
