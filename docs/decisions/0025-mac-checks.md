# 0025: The Mac checks run on main

27 December 2026, chosen by the project's owner.

## Why

GitHub has too few Apple silicon Macs. On this day its Mac jobs often waited for more than an hour,
and some were dropped after about 95 minutes without ever getting a machine. Finished and reviewed
work waited behind them.

## What holds now

- A pull request merges when its review is done and its Windows and Linux checks pass. It has no
  Mac checks.
- `mac.yml` checks main on an Apple silicon Mac, all in one job: lint, tests, the window, the
  whole-app tests and the real agent programs. A run that waits or works is not cut off by a newer
  merge. Of the merges that come meanwhile only the newest is checked next, so one Mac can cover
  several.
- It also runs every night, and so do the installers, the engine downloads and the crew's kill test.
- A failure on the Mac is repaired before other work goes on.
- **Nothing is released unless the released commit passed `mac.yml` and the installers' check on
  both kinds of Mac.** There is no release workflow yet. The one that comes must check this itself.

## What it costs

A fault that only a Mac shows is found after the merge and not before. A green main therefore says
nothing about the Mac until its Mac run has ended. Who changes what is particular to the Mac can
start `mac.yml` by hand on their branch first.
