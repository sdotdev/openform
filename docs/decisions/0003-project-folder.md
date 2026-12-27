# 0003: A project is a folder of plain files, changed through a journal

**Date:** 27 December 2026. **Status:** decided.

## Decision

Each part, material, requirement, task and other record is its own JSON file, named by its id. The brief is Markdown. `openform.json` holds the name, id and format version. openform's own files (lock, journal, backups) are in `.openform/`, which git ignores. Anything else in the folder is the user's and is never touched.

## How a change is made

1. The new files are written to `.openform/journal/` and flushed to the disk.
2. `plan.json` is put there by a rename. The change happens at this moment.
3. The files are renamed into place, and the plan is removed.

After a crash, the next window to open the project repeats step 3. A window that may only read shows the plan's files instead of the old ones. A file that someone edited in between is kept in `.openform/kept/`.

## What follows from it

- One file for each item keeps git changes small, and lets two people change different parts.
- The folder is read again before each change, so an edit from a text editor is taken in, and is a conflict only when it touches the same record.
- A project with an unknown field opens to read only, and names the file and the field, because the next save would drop it.
- Before each write, openform checks that `.openform/lock` is still the very file it holds. Deleting `.openform`, or moving the folder and putting a copy in its place, would otherwise let two windows write.
- A file that a sync program copied, such as `lid-DESKTOP-7F3K.json`, is left out and named, and the project still opens.
- One file may hold 16 MB. Pipes and other special files are refused.
- Links inside a project are refused, so that a downloaded project cannot reach other files.
- A network drive without file locks opens read-only.

## Limits

The tests end the process at every disk operation and fill the disk at every one. They do not cut the power. They check instead that contents are flushed before they get their real name, and on Linux that the system saw every flush. Windows offers no way to flush a folder's names, so there openform relies on NTFS to keep them in order.

## Why not SQLite

It would survive crashes as well, but nobody could read or repair a project without openform, and git could not show what changed. The event history (package 1.2) does use it.
