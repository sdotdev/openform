# 0008: Every other program runs under something that ends it

**Date:** 27 December 2026. **Status:** decided.

## Decision

`crates/processes` starts every other program, such as an AI agent or an engine. A stop, a quit or a crash of openform ends the program and everything it started, within 5 seconds.

- **Windows:** a job object. The program is started suspended, put in the job, and only then allowed to run. Windows closes the job when openform ends, however that happens.
- **macOS and Linux:** a small program of our own, `openform-supervisor`, one for each program. It notices when openform is gone, because a line between them closes. openform cannot tidy up after its own crash, so this cannot be a thread.
- **Leftovers:** the supervisor notes what it looks after, by process id and start time together. When it was killed as well, the next start of openform reads the notes and ends what is left. It never touches a program that only has the same id, and a process whose start time the system does not give is never noted or ended by id. A supervisor that something has frozen is woken first.

A stop first closes the program's input and asks it to end (on Windows, only the input). After 1.5 seconds it is ended by force.

## What openform may say

`Ended::rest` never says more than is known:

- **`Gone`:** the system itself says that nothing is left. On Windows the end of each process was waited for, and after that the job is empty. The job alone does not count, because it calls itself empty while its processes still finish what they had begun. On Linux every orphan becomes a child of the supervisor, and the supervisor has no children any more.
- **`NotFound`:** nothing more was found, but nobody can vouch for it. This is always so on macOS, and on Linux when the supervisor was lost.
- **`Left`:** something is still running after 5 seconds, with the process ids that could be seen. Whoever stops a program shows it. The supervisor goes on ending it for as long as it takes, looking less and less often. If the supervisor was lost, the next start does it.

## Rules

- **A program is named by its full path.** openform never searches `PATH`, where a project's own folder could come first.
- **A program gets a short list of environment variables** and no others. Keys and tokens in the user's environment do not reach it, and a proxy address with a password is left out. Debug output shows names only.
- **Silence is reported, and ends nothing.** An agent may only be thinking, so the user decides.
- **A program gets no open files** of openform, apart from its own input and output.

## What can still escape

**A hostile program of the same user cannot be fully contained this way.** It has the same rights as openform, so it can end or freeze the supervisor, or change the notes. The sandbox of the agent's maker or of the system is the answer to that (0010 and package 1.8). This is for programs that are careless, broken or slow to end.

- **Through another service, on every system.** A program can ask something that already runs to start another for it, such as the task scheduler, `launchd`, `systemd` or a container engine. That is not its child.
- **macOS:** a process whose parent began a session of its own and ended before the supervisor ever saw it, and that also wiped its environment or is one of the system's own programs. macOS says that a process started another, but not which one.
- **Linux, when the supervisor is killed:** a process whose environment openform cannot read, because it was wiped or because the process has more rights (such as through `sudo`), and that is less than 2 seconds old or whose noted parent has ended. A stop then says `NotFound`. The same holds for a chain of processes that each start the next and end.
- **When openform is killed while the supervisor is frozen,** everything goes on until the next start.
- **A program with more rights than openform**, such as one started through `sudo`. The system does not let openform end it. `Left` names it.
- **Windows:** if openform dies in the instant between creating a program and putting it in the job, the program stays. It is suspended, and has not run.

This holds programs together. It does not limit what they do while they run: that is the gate and the agent's sandbox.

## For App shell

Bundle `openform-supervisor` beside openform on macOS and Linux, signed like the rest, and give its path in `Launcher::supervisor`. Windows does not need it. Call `Launcher::sweep` once at the start, in the background because it can take 5 seconds for each note, and show what it says is left. An agent that opens the browser to sign in starts it as its own child when none is running, and the browser would end with the agent. So let openform open links.

## Why not something else

- **Process groups** miss any program that starts a session of its own, which command line tools often do.
- **Linux cgroups** need rights or a service that not every computer has.
- **Asking openform's own process to follow them** fails exactly when it is needed.
