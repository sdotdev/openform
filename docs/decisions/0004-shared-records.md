# 0004: One set of records for the twin, materials, tasks and results

**Date:** 27 December 2026. **Status:** decided. It extends 0002 and 0003, and is project format 2.

## Decision

| Subject | Records | Where |
| --- | --- | --- |
| What the product is | `Part` with pins, motor and settings; `Instance`, one real piece of a part, with its place; `Joint`; `Wire` | Project folder |
| What things are made of | `Material`, `FrictionPair` | Project folder |
| What to do | `Task`, with what it waits for, what must hold, and a budget | Project folder |
| What came out | `Artifact` and its versions; `Simulation`, a saved run of the twin | Project folder |
| What was tried | `Attempt`, `Lease`, `Reservation`, `MergeConflict` | With the events, on one computer |

## What follows from it

- **Joints form trees.** Every piece has one position. Closed linkages need a later format.
- **Unknown stays unknown.** A missing torque, place, friction or cost is written as unknown, with a reason, and never as zero.
- **"Out of date" is never saved.** A result names its sources, down to the fields it used, with a fingerprint of each. Comparing them with what is there now gives the answer, so changing a source back clears it, and renaming a part changes nothing.
- **A mass belongs to the part it was made for.** Each mass on record carries a fingerprint of the material, process and shape, and of the density when it came from one. After a change it no longer counts, and after changing back it does.
- **Old results are kept.** Each file of each version is stored once at `artifacts/files/<sha256>`, before the version is saved. The core refuses a change to an older version. Whoever makes that folder puts a `.gitattributes` in it with `* -text`, as in the example, because git on Windows would otherwise change line endings and with them the fingerprints.
- **An agent cannot ease its own test.** Only the user and the lead agent can add or remove tasks, or change requirements, conditions, budgets and states. The core also decides who a figure is signed by.
- **A dead agent cannot hand in work.** Each lease on a task has a higher number than the last, and only the highest counts. A task returns to the queue by itself only when no prompt was sent.
- **Rings are refused**, among tasks, joints, results and materials, and the message names one.
- **Paths stay inside.** A path in a record cannot leave the project, or reach `.git` or `.openform`, under any name that Windows or macOS would accept for them.

## The example project

`tests/fixtures/projects/v2` is a small desk arm with an Uno, a servo, a button and a light. Every package tests against it. Its figures are examples, not data about real products. `@openform/contracts/example` is the same project for TypeScript. `v1` is frozen, to test the upgrade.

## Limits

The rules hold for changes that go through the core. An agent whose program can write to the project folder could go around them, so package 2.3 must give each agent its own copy and take work back through the core.
