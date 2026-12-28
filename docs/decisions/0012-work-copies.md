# 0012: Each agent works in a copy, and openform decides what comes back

**Date:** 27 December 2026. **Status:** decided.

## Decision

`crates/crew` gives each attempt at a task its own copy of the project, in openform's data folder. When the agent hands in its work, openform reads the files, keeps them, compares them with the project by what both started from, and puts them in as one planned step. The crate starts no program and talks to no model. Whoever uses it does that, and says what happened.

## Copies

- **A copy has what the user sees,** saved to git or not. What git ignores and what looks like a password or a key is left out and listed. What was ignored when the run began stays out, whatever an agent does to a `.gitignore`. The user can allow a file.
- **Every copy is looked at anew,** and so is the commit in its git. A key that the user puts into a known file reaches no later agent, and settings that an earlier agent wrote or removed are as the user has them.
- **It has a git repository of its own,** with one commit and no remote. openform writes it directly, so nobody needs git installed. It holds nothing of the user's: no name, branch, stash, hook or password helper. openform never reads it back. Only the files count.
- **Contents are kept once,** by their fingerprint, however many agents start from them.
- **A copy goes when its work is merged.** What was in it and was not taken, for any reason but that the user's own rules ignore it, is shown first, and the user says for each whether to take or leave it. Otherwise only the user can throw work away. If openform's notes are lost, it deletes no copy.

## Coming back

- **Handing in is a moment.** What the agent writes afterwards counts for nothing.
- **Nothing is not finished work.** When an agent changed nothing and the task names no condition, the user reads what it said and decides. For an agent that goes on from another, nothing means nothing beyond what it was given.
- **A task that says somebody has it when nobody does is marked as interrupted,** so that the user can go on with it. That happens when its file is gone for a moment, as when git changes the branch.
- **Every edit in a copy is that agent's,** whatever the file says. It goes through the core's rules, which sign its figures and refuse an easier test, a bigger budget or a new state. The agent is told, still holds the task, and can put it right.
- **Both changed it: a conflict.** That holds for the same or touching lines, for one record even in two different fields, and for two new wires on one signal pin. Git would join the last two. Ground and power pins take many wires. A conflict waits for the user, no agent can settle it, and an answer holds only for the three versions the user saw.
- **What another program obeys needs the user's own yes,** for exactly those contents: an agent's settings, hooks, a workflow. The list is `openform_contracts::obeyed`, shared with the permission gate (0010). So does a `.gitignore` that hides less, because the agents of the next run would see more. A change to `AGENTS.md` and the like holds nothing up, but it is pointed out.
- **A new result comes with its file.** An agent writes the record in `artifacts` and the contents in `artifacts/files`, and the core looks at the checksum when the work is tried out and again in the project. The result carries the time at which the work ended, not that of each try, or a yes to it would be out of date at once. No version is ever replaced: when two agents make the same one, the one that the user chooses becomes the next, and undoing a merge that was cut short adds a copy of the version before.
- **Checks run on exactly what would be merged,** in a folder that holds nothing else and is new for each command, so a command must install what it needs. The user's own links are not in it. A reviewer is an agent too, so it gets no file that looks like a secret, and is told which are missing. A result names the fingerprint of what was checked, and counts for nothing else. A command's result holds until anything changes. What a person or reviewer said holds until the work changes. Nobody passes their own work.
- **The plan is saved before the first file changes.** After a crash the next start finishes it. A file that the user saved in between is left alone and compared again. Work that was turned down is never finished. If its merge had stopped in the middle, the user hears which part is in the project and can have it put back, apart from what later work made too.
- **One bad attempt never keeps the crew from opening.** Its problem is told, and the work is kept.

## Attempts, leases and money

- **A lease must be renewed.** When it runs out, nothing that the agent does counts, but nobody else gets the task until its program has ended. After the computer slept, an agent has the time of one lease to answer. Each lease on a task has a higher number than the last.
- **A prompt is written down before it leaves.** After a crash, a task goes back to the queue by itself only if there was none. Otherwise the user chooses: continue, restart or drop.
- **The most a prompt may cost is set aside first,** in one database for all projects. A cost nobody reported counts in full. With a limit on money or on tokens, a prompt for which nobody knows the most does not start, and neither does one after a prompt that nobody counted. The clock of a day never goes back.
- **Helpers** work in their agent's copy, on its task and budget. Three agents at once, two helpers each and one level are the defaults.

## Limits

- **A copy is not a wall.** A program with the user's rights can still write to the real project. The permission gate and the sandbox are for that (0010).
- Secrets are guessed by name and by the first 256 KB. Code that is named after secrets goes along only when it clearly holds none. The guess can miss one, or leave out a harmless file.
- openform keeps each file of a result a second time, under its SHA-256. An agent and a reviewer get such a copy only when they may have the file under every name that a record gives it. A copy without a name stays out, and each copy while a record cannot be read.
- Lines that repeat, such as three empty ones, are a conflict when both sides change them. Git joins some of these.
- A file that git tracks although a rule ignores it is left out as well, unless the user allows it.
- Files over 8 MB, and everything past 64 MB, are in the copy but not in its git commit.
- A prompt under way can go over its limit. The next one does not start.
- Two pieces of work can fit together line by line and still not work together. Only the checks find that.

## Why not something else

- **`git worktree`** shares branches, settings, hooks and the stash with the user's repository, and needs git.
- **A git library** (gitoxide, libgit2) is large, and joins changes that must be shown. Writing one commit takes about 250 lines.
- **Letting git merge** would put half a part from one agent beside half from another, in a file that is valid and wrong.
