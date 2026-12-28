# 0029: Older versions of results in files of their own

**Date:** 28 December 2026. **Status:** decided. This is project format 3. It changes where 0004 and 0014 keep the versions of a result, and nothing of what they promise.

## Why

A result's record held all its versions, and the core reads and writes every record in one piece. With 1,500 versions of 50 sources each, a record was 16 MB: a read took 107 ms, and saving any other result took 429 ms. At 1,534 versions it was full, and the result could not be saved again. Splitting the record alone did not help, because all of it was still read each time. So what is not needed must not be read.

## Decision

- **The record holds the newest version, `latest`.** Every screen that shows a result needs that one and nothing else.
- **Each older version has a file, `artifacts/older/<id>/<number>.json`, that never changes.** It is written in the same step as the record that makes it an older one, so a crash leaves both or neither.
- **Each version says which revision the one before it has,** in `follows`. So the record vouches for the whole line without reading it. A version that is missing or was changed is named when somebody asks for it, and the rest of the project goes on. Its layout and line endings do not count.
- **Older versions are read when somebody asks.** That is `read_versions`, newest first and at most 100 at once. In the core, `store/versions.rs` is the only place that reads them, and in the app it is `results/versions.ts`.
- **An upgrade loses nothing without a word.** A field that openform does not know, a name that is there twice, or a gap in the numbers stops the upgrade, and the message names the file. A project that cannot be upgraded yet, as when another window has it, still shows its older versions.
- **An agent may add versions, and only that.** If several came at once, they must lead back to the one that openform knew, and each is signed as made outside openform. If they do not, the result is set aside and the user is told.
- **A removed result can come back.** Its older versions stay until the user cleans up, or until a new result takes its name.

## Not decided here

- **Nothing makes versions without the user.** When something should, how long the contents of such versions are kept is a decision of its own.
- Nothing removes old versions. A changed size of a part made by code is two versions, of its file and of its shape. For the plate that a new part begins with, that is 0.14 MB on the disk, most of it the shape.

## Limits

- Asking for the first of 5,000 versions reads the 4,999 after it: about 1.3 s, once. A list of the newest is not affected.
- Cleaning up reads every version of every result.
- Git sees one small new file for each version. Two people who both add version 5 get a conflict in the record, as before, and also in the file of version 5.

## Measured

Released build on Linux, 50 sources in each version:

| | 1 version | 5,000 versions |
| --- | --- | --- |
| Open the project | 4 ms | 4 ms |
| One read | 0.5 ms | 0.5 ms |
| Save another version | 8 ms | 8 ms |
