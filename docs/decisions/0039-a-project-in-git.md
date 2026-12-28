# 0039: A project that is kept in Git as well

**Date:** 28 December 2026. **Status:** decided, with the lead's yes to the four points of the proposal.

## Why

The plan says: "With one press a project is kept in Git, and its versions are commits that another program can read." openform has versions of its own (0004, 0029). They cover results, and only openform reads them.

## Decision

- **Commits are written beside openform's versions.** openform never needs them back, so a project works without `.git`, and when somebody rewrites its history. Each commit holds the whole project, older versions included.
- **Nothing happens before the user's press,** `keep_in_git`. It makes `.git` in the project's folder, on this computer. openform adds no remote, sends nothing and fetches nothing. Commits say that "openform" made them, or a name that the user types here. It never reads the name or address in the user's Git settings. **The press is noted in openform's own data on this computer,** with a mark that it also puts into `.git/config`. Anyone can write the rest of a project, so that starts nothing: one that was begun elsewhere waits for a new press.
- **Commits come by themselves at moments that mean something:** when the project is opened or closed, before and after each piece of an agent's work, and after ten quiet minutes that follow a change. Never for each save. `save_state` makes one with the user's own words.
- **In a repository that openform did not make, only `save_state` adds a commit.** The screen first says to which branch, and where the repository is when that is above the project. Nothing else there is changed. When something is staged, a merge or the like is unfinished, or openform would do it wrong (Git LFS, a second work folder, a newer format, ignore lists or settings in another file), it says so and does nothing. The same for a repository that belongs to another account, as Git does it, because its owner could read what is added.
- **The message says what changed:** "Lid: height 60 to 80 mm". openform finds this by comparing the records with the last commit.
- **What `.gitignore` names, and new or changed files that look like a password or a key, stay out,** and are listed. The rules are the crew's, now in the core. openform's own copy of a result's file goes by a number, so it is judged by each name that a record gives it. When a record cannot be read, new copies stay out, and the record is on the list. What the last commit ignored also stays out, and a `.gitignore` that lets more in stays as it was. They are listed, and the next state that the user saves lets in what was on the list, and no more. openform's own records are not searched for secrets, because without one it is no project.
- **openform writes the commits itself** (`crates/core/src/git`). So Git need not be installed, and no hook, filter or setting starts a program. It takes Git's own lock files, and a real `git` checks every test.

## What is safe

- The files, then the list of files, then the branch: a commit counts when the branch points to it. Before that a crash leaves the old state, and what is left over is tidied up by the next commit. Tested by ending the program at each step.
- A save that is being written while a commit is made is never in it by half. The commit begins again.
- An agent can write in `.git`, at any moment. So everything read there is checked and limited, and nothing outside is reached: the project and `.git` are held open, and each name is looked up from there without following a link (`cap-std`, in the app already). What is searched for secrets is read once, and exactly those bytes go in.
- Closing, and the start of an agent's work, wait two seconds at most, and no other open project waits with them. What is given up then goes into the next commit, and for a minute nobody waits again.
- A commit that fails by itself is told once, with what to do. One that only came at a bad moment is tried again after a minute, then less and less often, up to an hour.

## Limits

- Files that other programs write are taken as they are found, so half of one can be in a commit. The next one has it whole.
- A built program can hold the Wi-Fi password of its sketch, as numbers that no search finds. It goes in, and the screen says so.
- A secret that is in the repository already stays in its history. openform rewrites none.
- A record names the files that were left out, with their SHA-256. Somebody could try many short passwords against that.
- Of the user's Git settings for the whole computer, only the usual ignore list is read, and not one that is named in a file that they include.
- Two people's work is not merged. Another program does that.
- Going back to a commit is for another program too, until "Open an earlier state as a new project" is built.
- A copy that has the same `.git` counts as the project itself once the first folder is gone.
- **OpenCode asks before it reads one of openform's copies of a result's file, but not before a search shows lines of one.** Its rule for searching sees only the words that are searched for, not the files. The same is so for `.env`. In an agent's own copy of the project neither file is there.
- Git joins its packs by itself, in the background. openform then lists them again and looks once more, as Git does. A `git gc --prune=now` or `git repack -a -d` by hand, in the moment between a commit's contents and its place on the branch, could take new contents away. [Git warns of the same for its own programs.](https://git-scm.com/docs/git-gc#_notes)
- An agent that commits by itself, or writes in `.git/info/exclude`, can still let in what was ignored. Nothing is sent anywhere.
- On Windows a file that changed, with its old size and date put back, is not seen.
- Names that differ only in capitals are one file on Windows and macOS. A renamed file is followed there.

## Measured

On Linux: 5,000 records and a 200 MB file take 0.4 s the first time, and 0.3 s when one record changed and the large file has to be read again. 60 changed sizes of the first plate are 7 MB in the project, and add 1.5 MB to the repository (0.7 MB after `git gc`).
