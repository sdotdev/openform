# 0012: Each agent works in a copy, and openform decides what comes back

**Date:** 27 December 2026. **Status:** decided.

## Decision

`crates/crew` gives each attempt at a task its own copy of the project, in openform's data folder. When the agent hands in its work, openform reads the files, keeps them, compares them with the project by what both started from, and puts them in as one planned step. The crate starts no program and talks to no model. Whoever uses it does that, and says what happened.

## Copies

- **A copy has what the user sees,** saved to git or not. What git ignores and what looks like a password or a key is left out and listed.
- **It has a git repository of its own,** with one commit and no remote. openform writes it directly, so nobody needs git installed. It holds nothing of the user's: no name, branch, stash, hook or password helper. openform never reads it back. Only the files count.
- **Contents are kept once,** by their fingerprint, however many agents start from them.
- **A copy goes when its work is merged.** Until then only the user can throw work away. If openform's notes are lost, it deletes no copy.

## Coming back

- **Handing in is a moment.** What the agent writes afterwards counts for nothing.
- **Every edit in a copy is that agent's,** whatever the file says. It goes through the core's rules, which sign its figures and refuse an easier test, a bigger budget or a new state. The agent is told, still holds the task, and can put it right.
- **Both changed it: a conflict.** That holds for the same or touching lines, for one record even in two different fields, and for two new wires on one signal pin. Git would join the last two. Ground and power pins take many wires. A conflict waits for the user, no agent can settle it, and an answer holds only for the three versions the user saw.
- **Checks run on the work joined with today's project.** A command's result holds until anything changes. What a person or reviewer said holds until the work changes. Nobody passes their own work.
- **The plan is saved before the first file changes.** After a crash the next start finishes it. A file that the user saved in between is left alone and compared again.

## Attempts, leases and money

- **A lease must be renewed.** When it runs out, the attempt is over, even if its program still runs. Each lease on a task has a higher number than the last.
- **A prompt is written down before it leaves.** After a crash, a task goes back to the queue by itself only if there was none. Otherwise the user chooses: continue, restart or drop.
- **The most a prompt may cost is set aside first,** in one database for all projects. A cost nobody reported counts in full. With a limit on money, a prompt of unknown price does not start.
- **Helpers** work in their agent's copy, on its task and budget. Three agents at once, two helpers each and one level are the defaults.

## Limits

- **A copy is not a wall.** A program with the user's rights can still write to the real project. The permission gate and the sandbox are for that (0010).
- Secrets are guessed by name and by the first 256 KB. The guess can miss one, or leave out a harmless file. The user can allow a file.
- A file that git tracks although a rule ignores it is left out as well.
- Files over 8 MB, and everything past 64 MB, are in the copy but not in its git commit.
- A prompt under way can go over its limit. The next one does not start.
- Two pieces of work can fit together line by line and still not work together. Only the checks find that.

## Why not something else

- **`git worktree`** shares branches, settings, hooks and the stash with the user's repository, and needs git.
- **A git library** (gitoxide, libgit2) is large, and joins changes that must be shown. Writing one commit takes about 250 lines.
- **Letting git merge** would put half a part from one agent beside half from another, in a file that is valid and wrong.
