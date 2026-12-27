# 0005: Every other program runs under something that ends it

**Date:** 27 December 2026. **Status:** decided.

## Decision

`crates/processes` starts every other program, such as an AI agent or an engine. A stop, a quit or a crash of openform ends the program and everything it started, within 5 seconds.

- **Windows:** a job object. The program is started suspended, put in the job, and only then allowed to run. Windows closes the job when openform ends, however that happens.
- **macOS and Linux:** a small program of our own, `openform-supervisor`, one for each program. It notices when openform is gone, because a line between them closes. openform cannot tidy up after its own crash, so this cannot be a thread.
- **Leftovers:** the supervisor notes what it looks after, by process id and start time together. When it was killed as well, the next start of openform reads the notes and ends what is left. It never touches a program that only has the same id.

A stop first closes the program's input and asks it to end (on Windows, only the input). After 2 seconds it is ended by force. Everything is held still before it is ended, so a program cannot outrun this by starting others.

## Rules

- **A program is named by its full path.** openform never searches `PATH`, where a project's own folder could come first.
- **A program gets a short list of environment variables** and no others. Keys and tokens in the user's environment do not reach it, and a proxy address with a password is left out. Debug output shows names only.
- **Silence is reported, and ends nothing.** An agent may only be thinking, so the user decides.
- **`Ended::left` names what was still there when time ran out.** Whoever stops a program shows it.

## What can still escape

- **Through another service, on every system.** A program can ask something that already runs to start another for it, such as the task scheduler, `launchd`, `systemd` or a container engine. That is not its child.
- **macOS:** a process that leaves its session and loses its parent in the moment between two looks. macOS says that a process started another, but not which one. The test does this on purpose, but cannot show that it is never missed.
- **Linux:** if openform and the supervisor are both killed, a process that is less than 2 seconds old and has wiped its environment is missed.
- **A program with more rights than openform**, such as one started through `sudo` with the user's password. The system does not let openform end it. It is named in `left` where it can be seen.

This holds programs together. It does not limit what they do while they run: that is the gate and the agent's sandbox (0006 and package 1.8).

## For App shell

Bundle `openform-supervisor` beside openform on macOS and Linux, signed like the rest, and give its path in `Launcher::supervisor`. Windows does not need it. Call `Launcher::sweep` once at the start.

## Why not something else

- **Process groups** miss any program that starts a session of its own, which command line tools often do.
- **Linux cgroups** need rights or a service that not every computer has.
- **Asking openform's own process to follow them** fails exactly when it is needed.
