# 0039: A project that is kept in Git as well

**Date:** 28 December 2026. **Status:** decided, with the lead's yes to the four points of the proposal.

## Why

The plan says: "With one press a project is kept in Git, and its versions are commits that another program can read." openform has versions of its own (0004, 0029). They cover results, and only openform reads them.

## Decision

- **Commits are written beside openform's versions.** openform never needs them back, so a project works without `.git`, and when somebody rewrites its history. Each commit holds the whole project, older versions included.
- **Nothing happens before the user's press,** `keep_in_git`. It makes `.git` in the project's folder, on this computer. openform adds no remote, sends nothing and fetches nothing. Commits say that "openform" made them, or a name that the user types here. It never reads the name or address in the user's Git settings. **The press is noted in openform's own data on this computer,** with the project and its folder. What stands in the project or in `.git` can have been written by anyone, so it starts nothing: a project that was begun elsewhere waits for a new press.
- **Commits come by themselves at moments that mean something:** when the project is opened or closed, before and after each piece of an agent's work, and after ten quiet minutes that follow a change. Never for each save. `save_state` makes one with the user's own words.
- **In a repository that openform did not make, only `save_state` adds a commit.** The screen first says to which branch. Nothing else there is changed. When something is staged, a merge or the like is unfinished, or openform would do it wrong (Git LFS, a second work folder, a newer format), it says so and does nothing.
- **The message says what changed:** "Lid: height 60 to 80 mm". openform finds this by comparing the records with the last commit.
- **What `.gitignore` names, and new or changed files that look like a password or a key, stay out,** and are listed. The rules are the crew's, now in the core. What the last commit ignored also stays out, and a `.gitignore` that lets more in stays as it was, until the user saves a state themselves. openform's own records are not looked at for secrets, because a commit without one would be no project.
- **openform writes the commits itself** (`crates/core/src/git`). So Git need not be installed, and no hook, filter or setting starts a program. It takes Git's own lock files, and a real `git` checks every test.

## What is safe

- The files, then the list of files, then the branch: a commit counts when the branch points to it. Before that a crash leaves the old state, and what is left over is tidied up by the next commit. Tested by ending the program at each step.
- A save that is being written while a commit is made is never in it by half. The commit begins again.
- An agent can write in `.git`, at any moment. So everything read there is checked and limited in size, and nothing outside is reached: the project's folder and `.git` are held open, and each name is looked up from there without following a link (`cap-std`, which was in the app already). The file that is looked at for secrets is the same open file that goes in.
- Closing, and the start of an agent's work, wait two seconds at most. What is given up then goes into the next commit.
- A commit that fails by itself is told once, with what to do. One that only came at a bad moment is tried again after a minute.

## Limits

- Files that other programs write are taken as they are found, so half of one can be in a commit. The next one has it whole.
- A secret that is in the repository already stays in its history. openform rewrites none.
- Two people's work is not merged. Another program does that.
- Going back to a commit is for another program too, until "Open an earlier state as a new project" is built.
- An agent that commits by itself, or writes in `.git/info/exclude`, can still let in what was ignored. It could read those files anyway, and nothing is sent.
- On Windows a file that changed, with its old size and date put back, is not seen.
- Names that differ only in capitals are one file on Windows and macOS. A renamed file is followed there.

## Measured

On Linux: 5,000 records and a 200 MB file take 0.4 s the first time, and 0.2 s when one record changed and the large file has to be read again. 60 changed sizes of the first plate are 7 MB in the project, and add 1.5 MB to the repository (0.7 MB after `git gc`).
