# 0023: One thread carries out a run, and programs come from outside

**Date:** 27 December 2026. **Status:** decided. It goes on from 0012 (who does what) and 0010 (the gate).

## Decision

`Drive` in `crates/crew` decides what a run does next. `Runner` does it: it starts programs, sends prompts, runs checks, ends programs, and says what came of each. It knows no provider. The programs come through a small trait, `Programs`, which the core puts on top of its one way to start an agent.

- **One thread holds the drive.** Whatever can take long, such as a start that waits for the user's yes, has a thread of its own and sends word back. So the project is held only for the length of a step, the user can edit meanwhile, and an agent can be ended while it is still starting.
- **Every end is one way.** A program that ends itself, fails to start or has to stop is closed first, and only then counts as gone. Nobody else gets its task before that.
- **A command of a check is gone before anything else uses its folder.** A new round of the same check waits for that, and so does closing.
- **A mistake in a part of openform is heard.** When the code around a program, a command or the project breaks, that counts as an ordinary failure: the user hears of it, and the agent or the check ends. A prompt that broke while it was sent counts as sent. When the run itself breaks, every agent is ended first and the user is told.
- **A turn has a name.** A program says which turn a prompt began, and only the end of that turn is the answer to it.
- **Closing a project ends the programs first.** Their work is kept, and nothing new begins meanwhile. When the project is opened again, that run is shown as interrupted. A new one goes on with the tasks, and where a prompt had left the user decides, as after a crash (0012).

## What it never does

- **It never starts an agent that the yes to the run did not cover.** Codex starts without a question of the gate, so the crew itself keeps what the user agreed to at the start: the programs, the model of each, how each is paid for, and how many at once. It looks once more right before each start. When something differs, nobody starts, the run pauses, and the user reads that it needs a new yes.
- **It never answers a question.** Each start and each check goes through the gate. A start that the user denies is not tried again. The task waits for the user.
- **It never sends anything to a program that may use a key nobody chose.** A program is asked how it pays before every prompt, and after every word on its account, because the user can sign in to something else in the middle. When that is no longer what they chose, the program is ended. Work that was approved on a plan does not begin when the answer is "a key", and not when it is "not known" either. OpenCode is such a one, because the user sets up its models in OpenCode itself. It has to be allowed as a paid key, with a limit or a clear yes to go without one.
- **It never takes a missing report for nothing.** When a program does not say what a prompt cost, all that was set aside for it counts.
- **A check that could not run is no failed check.** The user hears why, and the work waits for them. When the project changes and all its checks are asked for again, that is forgotten.

## Memory

An agent starts only when the memory that is free now is enough for three things: what one agent of its program took when it was measured (Codex 200 MB, any other 600 MB), what agents that began in the last minute will still take, and 1 GB for openform's engines. A smaller one may pass. The first agent of a run needs no reserve, or a small computer could do nothing. The history says once which task waits and why. The figures are in `docs/findings/agent-memory.md`.

`sysinfo` (MIT) reads the free memory, with only its part for the system. Doing it by hand would need unsafe code for macOS and Windows.

## Limits

- Free memory is only read when an agent starts. One that grows later, or starts a big compiler, is not held back.
- Each open project counts only its own agents that still grow. Two projects that start agents in the same minute can together take more than is free.
- With less than 600 MB free, only Codex starts, also as the first agent of a run.
- The user is asked for each command that checks work. A yes for the whole run is only offered for a script in the project that is started by itself, and counts for its contents as they are now. A program from elsewhere, such as `npm test`, or one that is given a file, can do something else the next time although it looks the same.
- A task that another agent should review waits for the user, because no reviewer can be started yet.

## In the app

`openform_crew::join` puts the crews beside the core. The core knows them only as the trait `Crews`, because the crew is built on the core.

- **Every agent is a session of the core,** with the core's one way to start it. The user can say yes once for all agents of a run. With nothing to warn of, starting the run is that yes.
- **A check runs in the folder that was made for it,** without a keyboard, with a clean environment, and for an hour at most. Its last words are kept as the evidence. A program named with a folder must lie inside that copy.
- **One busy project keeps no other waiting,** and not the end of openform either.
- **Locks go one way.** The crews may hold their own lock and then ask the core for a project. The core calls the crews while it holds one only to read what they have yet to tell, and that needs no lock.
- **What others changed is written down before the crew touches it.** The core compares the folder with the history each time before a crew gets the project. What comes in between is kept by the store, and the crew writes it down before its own change. So nobody can pass off a change as openform's.
- **New conditions need the user.** When what has to be so for a task changes while an agent works on it, nothing of its work is checked or merged. The user sees the old and the new conditions, and agrees or puts them back. Then the run goes on. That holds for whoever changed them, because openform cannot tell an agent's program from another one. While an agent without a sandbox works, the old conditions are put back at once, by the rules of 0024.
- **Only the run prompts its agents.** A prompt of the user's own would count in no limit.
- **The core notices a lost project for the crews.** When another window takes it, the next step of the run finds that out and ends its agents.
- **What a crew writes is recorded once.** The core reads the crew's own events before it looks for changes by others. What the crew has changed and not yet told, as after a crash or on a full disk, the core leaves to the crew, and only for as long as the project holds exactly that.

## What the screen asks for

`start_run`, `pause_run`, `resume_run`, `stop_run` and `read_run` go to `Runs` in `crates/crew`, which holds the crew of each open project.

- **`start_run` carries everything that the user agreed to:** who may do which work, on a plan or with a key, the limits, and the files that agents may see. What is missing is refused with words and never guessed.
- **What could never send a prompt is refused at the start:** a limit on money with a key whose price nobody named, a price above the limit, and any limit on tokens, because no program says beforehand how many it will use.
- **No event says that a run is paused.** The history is about work, and only the open window needs to know. The screen asks with `read_run`.

## What the user decides about work

`read_work` shows the work of one attempt and all that is still open about it. `decide_work` and `decide_task` take one decision each.

- **Every yes names what was seen.** `seen` stands for the work and the project together. When either changed since, the yes is refused and the user looks again.
- **Nobody can say that a command passed.** The user can confirm what a person or a reviewer judges, let a check run again, or send the work back with a reason that the next agent reads.
- **Decisions need no run.** Work that waits from yesterday goes into the project with the last decision about it. Only checks need a run.
