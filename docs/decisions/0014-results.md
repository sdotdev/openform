# 0014: Results, their versions, and what is out of date

**Date:** 27 December 2026. **Status:** decided. It carries out what 0004 decided about results, and changes no saved format.

## Decision

- **Contents first, then the record, then the readable copy.** Each file is put whole at `artifacts/files/<sha256>` before the version that names it is saved. Only then is it copied to its readable path. A note, `.openform/copies.json`, says which copies are still to be made, so a crash at any point leaves the old version or the new one, and the next open finishes the rest.
- **Nothing the user wrote is lost.** When the file at the readable path is not one that openform put there, it moves to `.openform/kept` and the user is told.
- **A copy that cannot be made yet stops nothing else.** Another program may hold the file open. The save that needs it says so, and every later save tries again.
- **Sources are looked up before the work.** Whoever makes a result asks what its sources are, does the work, and hands the answer back with the result. If something changes meanwhile, the result is out of date the moment it is saved.
- **The same again is no new version.** When files, sources and tool are all the same, the current version is given back. When only the files are the same, there is a new version, and nothing after it is out of date.
- **The first change is named.** A result that is only behind another says which change began it, however long the line is.
- **A file that another result made counts as that result.** So a report about `parts.csv` is out of date when the parts list is, before anyone writes the file again.
- **A shape is a result about its part,** with solids that the 3D view and the twin can use in a file that ends in `.solids.json`, and how far those may be from the true surface. The user's own CAD file is another result, and the shape's source. When that file changes, the shape is still shown, marked as out of date. Of two shapes, the one that is not out of date counts.
- **Restoring adds a version.** It keeps the sources of the old one, so an old result of old sources is shown as out of date.
- **Clean-up is asked for,** and removes only contents that no version names. It refuses while any file of the project cannot be understood, because that file may name them.

## Limits

- One file of a result may hold 256 MB, and one of solids 16 MB. It is read whole into memory, and once more to check it.
- A file that has the same size and date as before counts as unchanged, once the date is more than three seconds old. Records and kept contents are always read and compared by their SHA-256.
- A solid narrower than a thousandth of its length is refused, because Rapier 0.21 could not use about half of those that were tried. A flat sheet may be as thin as 0.000001 mm.
- Nothing removes old versions yet. The project folder grows with every version whose contents are new.
- An agent's own copies of results come back through the core (package 2.3).

## Measured

5,000 results in one project, half of them in one long line: 61 ms in the released build to say which are out of date, and 151 ms with the change that caused it.
