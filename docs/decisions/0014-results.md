# 0014: Results, their versions, and what is out of date

**Date:** 27 December 2026. **Status:** decided. It carries out what 0004 decided about results, and changes no saved format.

## Decision

- **Contents first, then the record, then the readable copy.** Each file is put whole at `artifacts/files/<sha256>` before the version that names it is saved. Only then is it copied to its readable path. A note, `.openform/copies.json`, says which copies are still to be made, so a crash at any point leaves the old version or the new one, and the next open finishes the rest. The same note says which version was last put in place. A result with another one, as after `git pull`, gets its copy too, and an edit by hand in that place is kept aside and told.
- **Nothing the user wrote is lost.** The file at the readable path moves to `.openform/kept` first, and only then is it read. If openform put it there, it is deleted once the new one is in place and its contents are safe in `artifacts/files`. If not, it stays, and the user is told, also after a crash. Nothing that is kept is ever replaced. The new one takes its place with a rename that never replaces, so a file that appears there in the last moment is kept too.
- **What came with the project stays.** In a copy of the project that has not had a result before, such as a fresh `git clone`, an old file of that result at a place it no longer uses was put there by somebody. openform leaves it.
- **A copy that cannot be made yet stops nothing else.** Another program may hold the file open. The version counts all the same, so the answer is `saved` with the notice `copy_late`, and every later save tries again.
- **Sources are looked up before the work.** Whoever makes a result asks what its sources are, does the work, and hands the answer back with the result. If something changes meanwhile, the result is out of date the moment it is saved.
- **The same again is no new version.** When files, sources and tool are all the same, the current version is given back. A test report is the exception, because testing again is a new test. When only the files are the same, there is a new version, and nothing after it is out of date.
- **The first change is named.** A result that is only behind another says which change began it, however long the line is.
- **A file that another result made counts as that result.** So a report about `parts.csv` is out of date when the parts list is, or has a newer version, before the file itself changes. A generated file that the user edited by hand counts as it is, unless a newer version is waiting for its place.
- **An agent cannot relabel the user's work.** Nobody changes the kind of a result, and an agent does not change the name or the subject of one that others worked on. The core dates and signs each version, checks that a restored one is a true copy, and refuses an agent that names a tool of openform's.
- **A shape is a result about its part,** with solids that the 3D view and the twin can use in a file that ends in `.solids.json`, and how far those may be from the true surface. The user's own CAD file is another result, and the shape's source. When that file changes, the shape is still shown, marked as out of date. Of two shapes, the one that is not out of date counts.
- **Figures that openform measured stay openform's.** A part's volume, centre and inertia keep that evidence only when they are exactly those in `shape.json` of its shape, when that is not out of date and was made by a tool of openform's.
- **Restoring adds a version.** It keeps the sources of the old one, so an old result of old sources is shown as out of date.
- **Clean-up is asked for,** and removes only contents that no version names. It refuses while any file of the project cannot be understood, because that file may name them.

## Limits

- One file of a result may hold 256 MB, and one of solids 16 MB. One save may hold 512 MB. All of it is in memory at once.
- All versions of a result are in one record of at most 16 MB. That is full after 1,534 versions with 50 sources each. Before openform remakes anything by itself, versions must move into files of their own.
- A file that has the same size and date as before counts as unchanged, once the date is more than three seconds old. On macOS and Linux, setting the date back does not hide a change. On Windows it does. Records and kept contents are always read and compared by their SHA-256.
- A solid narrower than a thousandth of its length is refused, because Rapier 0.21 could not use about half of those that were tried. A flat sheet may be as thin as 0.000001 mm.
- An edit can still be lost in a moment far below a millisecond: when a program that has the old copy open writes to it after openform has read it. On a disk that has neither a rename that never replaces nor second names for a file, also between the last look at a free place and the rename into it.
- Nothing removes old versions yet. The project folder grows with every version whose contents are new.
- An agent's own copies of results come back through the core (package 2.3).

## Measured

5,000 results in one project, half of them in one long line: 61 ms in the released build to say which are out of date, and 151 ms with the change that caused it. One more version after 10,000: 0.33 s.
