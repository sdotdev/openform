# 0054: openform asks only for what matters

**Date:** 28 December 2026. **Status:** decided by the owner. It changes 0010 ("The default is to ask"), 0011 and 0021.

The owner, after the first try with a real AI: "it should only do ask permissions if its deleting or doing something really important not for every littel change", and then: "lets get non ai scripts to ensure eery comand is legible correct, safe not in the wrong place and then that is a check".

## Decision

- **Auto is the default. Manual asks about every change**, as before. The switch is "Approvals" in AI connections.
- **In Auto, ordinary code reads what an agent wants** (`crates/adapters/src/ordinary.rs`). No AI takes part. It lets a list through, and does not stop one: whatever it does not know, or cannot read in full, is asked about.
- **The agents are told to ask as before.** openform answers the question itself, and records the question and its answer, marked as `by_rule`. So the history holds every action, and a tool that does not ask still ends the agent (0011).
- **What goes without a question:** writing a text file in the project whose old text the history can keep; a search of the web by words; moving or deleting a file that the agent made in this session; and commands of a Unix shell, PowerShell or cmd in which every program and every flag is one openform knows (`ordinary/flags.rs`), and every path stays in the project.
- **Running the project's own code** (`python3 sim.py`, `npm test`, `make`, `cargo build`) goes without a question only inside a sandbox of the agent's maker, which today is Codex's on macOS and Linux. Everywhere else it is asked about, and a yes holds for that exact line until a file of the project changes, plain data such as text, tables, pictures and models aside. A shell script needs no yes only if it has no quotes, writes nothing and reads as harmless line by line.
- **What is asked about:** deleting or moving what may be the user's, replacing a file that cannot be got back, anything outside the project, keys and `.env` files, installing, the internet, sending or publishing, system settings and programs, a real board, the files that a program or an agent takes orders from, and a way out of Codex's sandbox.
- **Starting a connected agent is not asked about.** Connecting it was the yes, and its card says what it can do. A program that lies in the project's own folder is still asked about.
- Programs that openform does not know (0021) start without a question, and every tool of theirs that asks still asks the user. OpenCode's commands are asked about, because it names their folder only afterwards.

## What the check cannot catch

It is no sandbox, and is never called safe.

- **What a script or program does once it runs.** In Codex's sandbox it stays in the project and off the internet, and can still delete the user's files there. Without a sandbox the user's yes is all that stands before it, and the question cannot say what the code does.
- A file that openform counts as plain data, or one outside the project (a `package.json` in a folder above it), can change what an approved run does without a new question.
- What a build writes counts as a change, so the next run of code after a build asks again.
- Two rounds of an independent review each found lines that got past. The list of flags narrows what is left, and there can still be ways through.
- A program on the list can be another one of the same name earlier on the `PATH`, or a shell alias of the user's.
- Git runs what the user's own git settings name.
- The check looks at files before the program runs. Something else can change them in between.
- A file that was made by a command, and not by a change that openform saw, counts as the user's. A change that was allowed and then failed still counts its new file as the agent's.
- PowerShell and cmd are read from their documented rules. No Windows shell has run these cases.
- Reading inside the project needs no question in Claude Code at all (0011), `.env` included.

## What was looked at

- [Claude Code's permission modes](https://code.claude.com/docs/en/permission-modes): "accept edits" lets edits and a few file commands through in the working folder, `rm` among them. openform does not let `rm` of the user's files through.
- [OpenCode's permissions](https://opencode.ai/docs/permissions/): each part of a compound command is judged on its own, as here.
- [T3 Code's runtime modes](https://www.mintlify.com/pingdotgg/t3code/concepts/runtime-modes): two ends, everything or "supervised" with a workspace sandbox.
- Codex keeps `untrusted` with `workspace-write`, so what openform answers still runs in its sandbox where that works.

## Not done

"Allow for this chat" for the same kind of thing, and a list that the user can add to.
