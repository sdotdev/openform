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
- Without a wider yes in the gate, the user is asked for each agent, because each works in another folder. One yes for all work copies of a run comes with the way that a live session takes a folder from outside.

## What the screen asks for

`start_run`, `pause_run`, `resume_run`, `stop_run` and `read_run` go to `Runs` in `crates/crew`, which holds the crew of each open project.

- **`start_run` carries everything that the user agreed to:** who may do which work, on a plan or with a key, the limits, and the files that agents may see. What is missing is refused with words and never guessed.
- **What could never send a prompt is refused at the start:** a limit on money with a key whose price nobody named, a price above the limit, and any limit on tokens, because no program says beforehand how many it will use.
- **No event says that a run is paused.** The history is about work, and only the open window needs to know. The screen asks with `read_run`.
