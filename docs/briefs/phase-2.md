# Phase 2 briefs: AI accounts, the crew and the twin

Phase 2 makes real agents work together on a real project, and gives the twin its parts, weights and motors. It ends when three real agents finish a small job in the installed app, and the Uno twin moves a product whose weight matters.

The [Phase 1 rules](phase-1.md#rules-for-every-agent) apply to every package here. So do the layout and owners there, plus these folders:

| Folder | Holds | Owner |
| --- | --- | --- |
| `crates/crew/` | Task graph, work copies, model choice, limits | Crew engine |
| `packages/twin/` | Chip, part models, motion and clash checks | Living twin |
| `packages/materials/` | Material library, mass and print estimates | CAD |

For 2.1 to 2.4, 2.6 and 2.8, the named owner supplies the logic, commands and state. App shell builds the screens in `apps/desktop/` as a separate pull request, once that state merges. A package is done only when both merge.

## Order

| Package | Starts when |
| --- | --- |
| 2.0 Phase 2 contracts | 1.1 merges |
| 2.6a Uno chip, parts and wiring | 2.0 merges |
| 2.8 Materials and real weight | 2.0 merges, and trial 0.5 merges with its materials section. Its screens wait for 1.4b |
| 2.1 Five AI connections | 1.7, 1.8 and 1.9 merge |
| 2.2 Any other ACP agent | 2.1 merges |
| 2.3 Task graph and work copies | 2.0, 1.2, 1.3 and 1.8 merge |
| 2.4 Model choice and limits | 2.1 and 2.3 merge |
| 2.5 Crew on screen | 1.4a, 1.4b and 2.3 merge |
| 2.6b Uno load, stall and the real app | 2.6a, 2.8, 1.4b and 1.5b merge |
| 2.7 Artifacts and versions | 2.0, 1.2 and 1.4b merge |

2.0, 2.6a and 2.8 may run beside Phase 1 when a builder slot is free.

## 2.0 Phase 2 contracts (Foundation, Opus; the lead approves)

Define the records that several packages share, so that nobody invents their own:

- Where each part sits in the product, pins, wires and joints, with stable ids.
- Actuator data: torque, speed, current and voltage, each known or unknown.
- Friction for a pair of materials.
- Artifact and dependency records.
- Tasks that have no owner yet, the task graph, attempt (including interrupted), lease, budget and merge conflict records.

Include a schema upgrade from 1.1 and one example project that every package tests against.

**Done when:** the example project round-trips in Rust and TypeScript, a 1.1 project upgrades, and the owners of 2.3, 2.6, 2.7 and 2.8 have each confirmed that the records hold what they need.

## 2.1 Five AI connections (AI connections, Opus)

Turn the 1.8 connection layer into five connections a person can set up: ChatGPT, Claude, Gemini, Grok and OpenCode.

- Follow "AI connections" in the build plan exactly, because each provider's terms differ. openform never offers a Claude login. Claude works through the user's own Claude Code or an API key. Gemini crew runs use an API key.
- Check each provider's current terms and protocol before writing its adapter, and record the date and link.
- One setup screen per provider: what it needs, what it costs the user, who can see their data, and a test button. It shows the real state: not installed, signed out, ready, limited or broken.
- A sign-in happens in the provider's own window or program. openform never sees the password.
- Pin and verify each program that openform supplies. Never run a version it has not tested without saying so.
- Signing out removes only what openform stored.

**Test against the real program.** Each adapter runs against the maker's real, pinned program with a scripted model on the same computer. Show that an approval request arrives before the action, that refusing prevents it, and that stop works. Where a program cannot run that way, or its terms forbid it, record why. Messages written by hand are labelled synthetic and never count as a pass for that provider. An unproven provider is shown as unproven and needs the informed agreement from 1.3.

**Done when:** every adapter passes the shared 1.8 tests on all three systems, each provider's evidence is recorded as above, and OpenCode also passes with a free live model. Write the exact steps for the owner's live runs. This package may merge before those runs, but it stays open until they pass, and the app shows those connections as untested.

## 2.2 Any other ACP agent (AI connections, Opus)

- Browse the ACP registry, with its source and last update shown. Nothing installs until the user reads the name, publisher, version, licence, size and what it can reach.
- A user can also add an agent by command. openform shows the full command before running it.
- Run it in the system sandbox where 1.3 has one, with its own settings folder. Where there is none, say "This program can read and change anything your account can", and get 1.3's informed agreement first. Never show a limit that openform cannot enforce.
- Pin the exact version and checksum. Any change to the version, command, publisher or licence asks again. If the registry gives no checksum, say so.
- Pass a key only when the user picks it for that agent.
- Test with a hostile fake agent: wrong protocol version, huge messages, silence, a title that hides the real command, reads and writes outside the project both through ACP and directly, and a child program that outlives it. Record what was blocked and what was not on each system.

**Done when:** a registry agent and a hand-added one each finish a task with no new code, every hostile protocol case ends with a clear message, and the app's words about what is blocked match what the tests show.

## 2.3 Task graph and work copies (Crew engine, Opus)

- A run is a graph of tasks with owners, dependencies, budgets and pass conditions. A change to the plan is an event and shows who made it.
- Each agent works in a private copy in openform's data folder, with its own git storage. It shares no refs, stash, config, hooks or object files with the user's repository, and pushes nowhere.
- The copy includes the user's uncommitted and untracked files. Ignored files and likely secrets are left out and listed.
- Nothing reaches the user's project until its checks pass and it is merged. The merge applies file changes only, and never touches the user's branches, stash or settings.
- Remove a copy only once its work is merged or saved as a recoverable patch, or the user discards it.
- The core stops an agent from easing its own task's tests, budget or state, but only for changes that go through the core. Treat every edit found in an agent's copy as that agent's, whatever the file says, and apply the same rule at the merge.
- Compare each merge with the version the copy started from. Changes to the same text, part, pin or requirement are a conflict, even if git would join them. Show both sides and never pick one silently.
- Leases: an agent holds a task for a limited time and renews it. When a lease ends, its program is ended, and nothing it produces afterwards can be merged or recorded as current.
- If an agent dies, mark its attempt interrupted and keep its work. The task returns to the queue by itself only if no prompt was sent. Otherwise it waits for the user, who sees what was done and chooses continue, restart or drop. A restart is a new `attempt_id`.
- Helpers count against their parent's budget. Default limits: three agents at once, two helpers each, one level deep. The user can change them.
- Turn off a provider's own helpers where it allows this. Otherwise show them, count them and send their approvals to the user. If that is not possible, say so.
- Record assignments, handoffs and public messages as events, because 2.5 draws them.
- Stop means the program has really ended. Pause finishes the current step and starts nothing new.
- Measure memory with one, three and five agents. OpenCode idles near 640 MB, so try one shared process. Use it only if tests show separate folders, permissions and keys for each session, and that stopping one leaves the others running. Otherwise use one process each. Lower the default for a computer that cannot hold three.

**Done when:** three fake agents work at once; a deliberate conflict is caught in code, in a part and in a pin; after a kill at any point, no finished work is lost, and no prompt, approved action or merge happens twice unless the user chooses it; and tests cover a repository with uncommitted work, a project without git, an agent that runs `git stash`, `git config` and `git branch`, and a crash with unmerged work.

## 2.4 Model choice and limits (Crew engine, Opus)

- The user sets which providers and models may do which kind of work, and approves fallbacks in advance. openform never moves work to a provider or a paid key the user did not approve.
- Show usage as the provider reports it. When it reports nothing, say "unknown". Never invent a percentage.
- When a provider is limited, save the work, show when it resets if known, and hand over only to an approved fallback. Otherwise pause that branch and carry on with the rest.
- A handover carries the task, decisions, changed files and test results, not the old conversation. Show the user what was sent.
- A spending cap for each run and each day. openform controls when a prompt starts, not each request inside it, so the cap is best effort:
  - Before each prompt, reserve a stated worst-case amount from the shared budget in one transaction.
  - If the cost on a paid key is unknown, do not start unless the user agrees to a run without a cap. Never count unknown as zero.
  - Stop the agent when its reported spending reaches the cap.
  - Say on screen that work in progress may pass the cap, and suggest setting a limit with the provider too.
- An agent that goes silent is shown as silent. OpenCode does this at its limit, so silence plus a limit message in its log counts as limited.

**Done when:** scripted limits, resets, silence, rejected keys and price changes each lead to the right state; no test can reach an unapproved provider; three agents starting together cannot reserve more than the cap; and late, missing and wrong cost reports are covered, with any overshoot shown.

## 2.5 Crew on screen (Crew visuals, Opus)

- Connect the map, characters and timeline to the real event stream.
- Place a named cursor only from a recorded tool target that names a file or part, using a written mapping. With no target, the character stays at its task.
- Cost shows "unknown" until 2.4 merges.
- Every movement on screen comes from a recorded event. Nothing moves to look busy. Mark replayed, sample and test runs clearly.
- Show helpers under their parent, and what each agent waits for: the user, another agent, a limit or a tool.
- From any agent, open its task, changes, approvals and cost, and stop it.
- With 20 agents and 10,000 events, 95 of 100 updates appear within 100 ms on the test machines. Reduced motion, keyboard and screen readers all give the same facts.
- Include the case the trial missed: an agent that joins with no task, then sends a message.

**Done when:** a replay of a recorded run draws the same final screen as the live run, and a skipped sequence, a reused sequence and a repeated `event_id` are each noticed.

## 2.6 Uno twin (Living twin, Opus)

Start from the [0.3 findings](../findings/0.3.md) and rebuild it as a package the app can load. This package owns all motion. 2.6a covers the chip, parts, wiring, contact and runs. 2.6b adds load, current, stall and the real app.

- While anything moves on macOS, change one pixel of the page every 20 seconds, and never use page timers ([decision 0001](../decisions/0001-desktop-shell.md)).
- Run the chip in a web worker. Show speed against real time, and never hide a slowdown.
- **Part models:** servo, push button, light, dial (potentiometer), I2C character screen, SSD1306 screen, and a DC motor through a driver. Electrically, a part sees only its pins and time. A servo or motor also receives load torque and joint speed from the motion model, and a button or dial receives the user's input. No part sees the firmware or its intended angle. State how each current is calculated and what that leaves out. Each part has tests against a hand calculation or its datasheet.
- **Wiring:** parts connect through named pins. Report missing ground, two outputs driving one wire, wrong voltage and too much current for a pin, in plain words that name both ends.
- **Motion:** the servo and motor have torque, speed under load, current and stall. Gravity, mass, centre of gravity, friction and inertia come from the parts. A load above the servo's torque stalls it, and the app shows the torque needed, the torque available and why.
- **Contact:** find the moment of contact to within 0.1°, using smaller steps or a search. The user chooses whether contact is only reported or also blocks the motion.
- **Runs:** pause, step, change speed, reset and save. The same firmware, wiring and inputs give the same result every time.
- Unknown values stay unknown. If a servo has no torque figure, the app says that it cannot check for stall.
- Do not add parts nobody asked for yet. The ESP32-S3 twin comes in Phase 4, and its interface must fit the same part models.

**Done when:** each part passes its known answers; the calculated stall load is matched within 2%, checked just below and just above it; the 0.3 clash still passes; one hour of simulated time does not grow memory; and it runs in the real app's web view on all three systems.

## 2.7 Artifacts and versions (Foundation, Opus; screens by App shell, Sonnet)

- Every result (part, sketch, firmware, parts list, test report, image) records its sources, their versions, the tool and its version, and who made it.
- Changing a source marks everything that depends on it as out of date, and says which change did it. Changing it back to the same content clears the mark.
- Each version's files are stored once at `artifacts/files/<sha256>`, written before the version that names them is saved.
- Compare two versions, restore an old one as a new version, and never overwrite history.
- Test results belong to the exact version they tested.
- Screens: an artifact list, details with where it came from, a version list and an out of date label.

**Done when:** a changed material marks weight, motion, cost and packaging out of date but not unrelated work; a cycle is refused with a message that names it; and 5,000 artifacts update in under a second. Weight and motion are tested with real outputs from 2.8 and 2.6 once those merge. Cost and packaging use records marked `test`, and have no screen yet.

## 2.8 Materials and real weight (CAD, Opus)

Follow "Real materials" in the build plan and the materials section of the 0.5 findings.

- **Sources first:** list each candidate source with its licence text, link and date read. The lead approves the list before anything is imported.
- **Library:** aim for at least 40 materials across metals, timber, sheet, concrete, brick, glass, plastics, rubber, filament and resin. Each value keeps its unit, range, source, date, licence and test conditions. Ship only data whose licence allows it, and list every credit in the app. If fewer than 40 can be sourced legally, ship fewer and report it. Never fill a value from memory.
- Separate a general material (PLA) from a product (one brand's PLA), and a product from the user's own measured copy. A missing value stays unknown.
- Keep direction for wood grain and print layers.
- **Mass properties** for any solid: mass, centre of gravity and the inertia tensor, with its reference point and axes. Assemblies add up correctly after moves and turns. Bought parts use their own measured or datasheet mass.
- **Prints:** estimate from walls, top and bottom, infill, supports and filament density, shown as a range. A slicer's figure replaces it once there is one.
- **Range in, range out:** if density has a range, so does the mass.
- **Screens:** pick, compare and add materials; correct one by weighing a real part; import a datasheet and confirm each value before it counts. A datasheet is data, never instructions.
- Strength checks are labelled estimates. The app refuses to call anything safe for a building, a vehicle or a person's weight.

**Done when:** a box, cylinder, sphere, hollow part and turned assembly match hand formulas within 0.1% in every material that has a density, and a wrong unit is rejected. In addition:

- Print estimates are within 10% of a pinned PrusaSlicer, with recorded settings, for at least ten varied shapes chosen before the estimator is written. A miss fails unless the lead records an exception, and the app then shows the wider range. PrusaSlicer is a test tool and is not shipped.
- Someone other than the builder opens the source for every density and a random 20% of the other values, and confirms the number, unit and licence.

## Finishing Phase 2

1. The test engineer runs a small job from start to finish in the installed app on all three systems, with three scripted agents, one conflict, one limit and one crash.
2. An independent reviewer who wrote none of it looks for lost work, unapproved spending, permission gaps and false claims on screen.
3. The lead records memory, disk and speed against the limits, and writes the Phase 3 briefs from what was learned.
4. **Needs the owner, live:** choose accounts, agree a spending cap, and sign in on their own computer. Each provider then runs the full connection list in the build plan. No agent signs in, accepts terms or approves spending for the owner.
5. Three real agents finish a small job, and the installed Uno twin stalls at its calculated load using masses from 2.8.

Phase 3 work may start before steps 4 and 5, but Phase 2 stays open until they pass.
