# 0030: An agent proposes tasks, and the user says which count

**Date:** 27 December 2026. **Status:** decided. It goes on from 0012 (who does what) and 0023 (carrying out a run).

## Decision

Planning is an ordinary task of the kind "lead". It has a run of its own, with one agent, on the program and the payer that the user chose. So everything that holds for work holds for planning too: the user's yes to the start, the limits, a stop at any time, and going on after a crash.

- **The agent only proposes.** It writes one file, `proposed-tasks.json`, in its own copy. openform reads that file and never puts it into the project. When the agent changed anything else, its work is refused, and it hears why. So it cannot touch the brief or the requirements.
- **The file has to be right.** Each task has a title, a kind, what it waits for, the id of the requirement that it is for, and at least one way to tell that it is done: a command, or the user who judges. When something is missing or cannot be read, the agent hears what, and tries again. openform guesses nothing. At most 40 tasks, in 64 KB.
- **openform gives the ids.** The agent uses names of its own, so it can never mean a task that exists by accident.
- **The yes covers exactly the tasks in it.** `take_tasks` carries them whole, as the user changed them. The others are dropped. A task that was not proposed there is refused, and so is one that waits for a task that was left out.
- **A command is shown as it is.** Words with blanks or signs stand in quotes. One with a line break or another control character is refused, because what follows could look like a comment.
- **All or nothing.** When something else about the planning is still open, no task is added.
- **Nothing is written over.** A task whose id exists stays as it is. So the same yes twice, as after a crash, adds nothing twice.
- **Nothing starts by itself.** A run can be only for some tasks (`only`), and the one for planning ends with it. The new tasks wait until the user starts a run.
- **A gap shows.** The window names each requirement that no task is for, also after the user left a task out.
- **The agent looks things up.** It is told to look up what it is not sure of before it splits the work, to say where it found it, and to write down what it assumed where the brief is open.

## What others do

Read on 28 December 2026. [Agent teams of Claude Code](https://code.claude.com/docs/en/agent-teams) give each agent its own files and one clear thing to hand over, but do not ask the user before they start. [Task Master](https://github.com/eyaltoledano/claude-task-master) gives each task a way to test it, and can research first. It fills gaps in the wish by itself, where we have the agent say what it assumed. [Spec Kit](https://github.com/github/spec-kit) lists requirements without a task in a check of its own, which is where our list of gaps comes from. Only ideas are taken, no code.

## Why a file

All programs can write a file, and none needs a tool of openform's for it. Reading it is one small function with tests. A command or a tool would have to be made for each program, and could be called in the middle of the work.

## Limits

- What else lies in the agent's copy at the end, such as notes that git ignores, goes with the copy, and the user is not asked about it.
- openform cannot tell whether a command that the agent named does check the right thing. The user sees each command before the yes, and is asked again before it runs (0010).
- Sending a proposal back starts a new one, which reads the earlier list and the user's words.
