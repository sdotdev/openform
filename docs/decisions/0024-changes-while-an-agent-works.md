# 0024: Files that change while an agent is at work

**Date:** 27 December 2026. **Status:** decided. It closes the gap that 0011 named.

An agent works in the project's own folder, so it can write `parts/arm.json` itself and claim there that the user supplied a figure. The user may edit the same files at the same time, and nobody can tell who it was.

## Decision

- **What changes in the records while an agent works gets the rules for agents.** The brief, the goals, the `detail` of tasks and all results stay as they were. A figure is taken, but signed `outside` and without a claim that it was measured, confirmed or made by openform. It is trusted like an unconfirmed one of an agent. When the user confirms it in the app, it counts as confirmed. A confirmation that stands in the file does not count.
- **It never says who it was.** The history says "changed from outside", and which sessions were open. The user reads "Changed in the files while Claude was working, so openform kept what you asked for as it was", because it may have been their own editor or a `git pull`. **Switching the branch while an agent works is judged like any other change.**
- **Nothing refused is lost.** It is put aside first, in openform's own folder, and only then is the file corrected. The user sees both and takes or drops each one. Taking it makes it the user's own change. If it no longer fits the rest, they read why, and nothing changes. A result that falsely names a tool of openform's can only be dropped. An agent cannot list, take or drop anything here.
- **A goal or a result that is removed is put back first,** and only then openform asks whether everything fits together. **If the rest does not fit without what was refused,** such as a wire to a refused part, the whole change is put aside.
- **At most 64 MB is put aside for each project.** After that a refused change is put back all the same, and the user is told how many were not kept.
- **It counts from before the program starts until its last process has ended,** and the first reading after that. With several agents, until the last one is done.
- **A crash does not end it.** Before an agent starts, openform writes what the project holds to `watched/<project>.log` in its own folder, and each save adds to it before it writes. The next opening compares the files with that, so what changed in between is judged, a `git pull` after the crash too. The user's own saves in openform are told apart from the rest, wherever the crash came. A save counts once it is in the journal, also when another program still holds a file open. If an agent takes the journal away, openform makes the save again. Only when the disk is full as well and openform crashes right then, the older text is back.
- **Without that copy no agent starts.** If it cannot be read or written, the start stops with the reason. If it is found damaged when a project opens after a crash, it is moved aside as `.damaged`, and the user is told to look at their goals and figures themselves, because otherwise they could never open the project again. While an agent works, openform goes by what it knows itself and writes the copy again. If it cannot, the agent is ended.
- **Two windows:** when another one takes the project over, it goes on judging until the agents of the first have ended.
- **A copy of a project has its own list** of what was put aside. A project that was moved, or that got a new id, keeps its list.
- **`buying.json` is no record, and has rules of its own.** Every choice of the user goes back: the currency, the country, the number to make, each line, and the offer that was taken. So does an offer that the user brought or took. New lines and offers are taken as proposals, `brought_by: outside`, whatever they say of themselves, and nothing in them counts until the user says so. An agent may correct or withdraw a proposal that nobody took. When something went back, the file as it was found is in `.openform/kept`, and the user is told. The list as it was is in the same copy, so a crash changes nothing here either. A list that cannot be read may still be on its way, so it is put back only once no agent works.
- **An agent of a crew is not affected.** It works in a copy (0012), and what it did comes in through the merge, which has the same rules.

## Contracts

New: the supplier `outside`, the event `changes.set_aside`, the notice `set_aside`, the commands `list_set_aside`, `take_set_aside` and `drop_set_aside`, and `during` in `project.changed`. For the list: who brought an offer can be `outside`, and `notices` in what `read_buying` and `save_buying` give. A file with `outside` cannot be read by an older openform.

## Limits

- While openform asks whether an agent may start, and until the project is next used after a no or after the agent's end, the files are judged too, though nothing runs then.
- A project that this openform can only show, because a newer one made it or another window has it, is shown as the files are, not judged.
- If an agent damages one file of what was put aside, the list cannot be shown until that file is removed. The project itself can still be used.
- 3,000 refused goals at once take some seconds, because each waits for the disk.
- Only records are judged. The program code, CAD files and other files that an agent writes are its work. What the merge of a crew brings in `buying.json` is not judged yet, because it comes in as an ordinary file. `judge_buying` is there for that.
- openform's own folder is outside the project. An agent that the user allows to write there could change the copy. The gate (0010) asks before that, where the program asks.
- A process that left its group and goes on after the agent has ended is not waited for. What it writes then counts as the user's.
- While an agent works, or after a crash then, the project's id cannot be changed in `openform.json`: openform puts it back and says so, because otherwise a new id would hide what was there before. So another project that is put in the same folder by hand just then is judged as a change of the first one.

## Measured

5,000 results in one project, released build, on a shared cloud computer with Linux: the copy before a start 0.11 s and 9.5 MB. A save takes 0.29 s with and without it. A change that is judged and corrected 0.56 s. A reading that finds nothing new 0.07 s.
