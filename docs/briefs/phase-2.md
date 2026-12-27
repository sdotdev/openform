# Phase 2 briefs: AI accounts, the crew and the twin

Phase 2 makes real agents work together on a real project, and gives the twin its parts, weights and motors. It ends when three agents finish a small job in the installed app, and the Uno twin moves a product whose weight matters.

The [Phase 1 rules](phase-1.md#rules-for-every-agent) apply to every package here. So do the layout and owners there, plus these folders:

| Folder | Holds | Owner |
| --- | --- | --- |
| `crates/crew/` | Task graph, work copies, model choice, limits | Crew engine |
| `packages/twin/` | Chip, part models, motion and clash checks | Living twin |
| `packages/materials/` | Material library, mass and print estimates | CAD |

## Order

| Package | Starts when |
| --- | --- |
| 2.6 Uno twin | 1.1 merges |
| 2.8 Materials and real weight | 1.1 and trial 0.5 merge |
| 2.1 Five AI connections | 1.8 merges |
| 2.2 Any other ACP agent | 2.1 merges |
| 2.3 Task graph and work copies | 1.2, 1.3 and 1.8 merge |
| 2.4 Model choice and limits | 2.1 and 2.3 merge |
| 2.5 Crew on screen | 1.4a, 1.4b and 2.3 merge |
| 2.7 Artifacts and versions | 1.2 and 1.4b merge |

2.6 and 2.8 may run beside Phase 1 when a builder slot is free. The torque test in 2.6 needs 2.8's masses, so it comes last. Until then, 2.6 uses masses typed into its tests.

## 2.1 Five AI connections (AI connections, Opus)

Turn the 1.8 connection layer into five connections a person can set up: ChatGPT, Claude, Gemini, Grok and OpenCode.

- Follow "AI connections" in the build plan exactly, because each provider's terms differ. openform never offers a Claude login. Claude works through the user's own Claude Code or an API key. Gemini crew runs use an API key.
- Check each provider's current terms and protocol before writing its adapter, and record the date and link.
- One setup screen per provider: what it needs, what it costs the user, who can see their data, and a test button. It shows the real state: not installed, signed out, ready, limited or broken.
- A sign-in happens in the provider's own window or program. openform never sees the password.
- Pin and verify each program that openform supplies. Never run a version it has not tested without saying so.
- Signing out removes only what openform stored.

**Done when:** every adapter passes the shared 1.8 tests against its recorded or scripted agent on all three systems, and OpenCode also passes against a free live model. Live ChatGPT, Claude, Gemini and Grok runs need the user's accounts. Write the exact steps for each, and mark them "not tested live" in the app's release notes and in `docs/findings/` until they are done.

## 2.2 Any other ACP agent (AI connections, Opus)

- Browse the ACP registry, with its source and last update shown. Nothing installs until the user reads the name, publisher, version, licence, size and what it can reach.
- A user can also add an agent by command. openform shows the full command before running it.
- An added agent gets the strictest permissions, in a separate folder for its settings.
- Test it with a hostile fake agent: wrong protocol version, huge messages, silence, paths outside the project, and a display title that hides the real command.

**Done when:** a registry agent and a hand-added one each finish a task with no new code, and every hostile case ends with a clear message.

## 2.3 Task graph and work copies (Crew engine, Opus)

- A run is a graph of tasks with owners, dependencies, budgets and pass conditions. A change to the plan is an event and shows who made it.
- Each agent works in its own copy of the project: a git worktree for code, and a folder copy for other files. Nothing reaches the user's project until its checks pass and it is merged.
- Compare each merge with the version the copy started from. Changes to the same text, part, pin or requirement are a conflict, even if git would join them. Show both sides and never pick one silently.
- Leases: an agent holds a task for a limited time and renews it. If it dies, the task returns to the queue once, with what was saved. A stale agent cannot write after its lease ends.
- Helpers count against their parent's budget. Default limits: three agents at once, two helpers each, one level deep. The user can change them.
- Stop means the program has really ended. Pause finishes the current step and starts nothing new.
- Measure memory with one, three and five agents. OpenCode idles near 640 MB, so try sharing one process between its agents. Lower the default for a computer that cannot hold three.
- Never touch the user's own git branches, stash or settings.

**Done when:** three fake agents work at once; a deliberate conflict is caught in code, in a part and in a pin; killing the app or an agent at any point loses no finished work and never runs a task twice; and work copies are removed afterwards, even after a crash.

## 2.4 Model choice and limits (Crew engine, Opus)

- The user sets which providers and models may do which kind of work, and approves fallbacks in advance. openform never moves work to a provider or a paid key the user did not approve.
- Show usage as the provider reports it. When it reports nothing, say "unknown". Never invent a percentage.
- When a provider is limited, save the work, show when it resets if known, and hand over only to an approved fallback. Otherwise pause that branch and carry on with the rest.
- A handover carries the task, decisions, changed files and test results, not the old conversation. Show the user what was sent.
- A spending cap for each run and each day. Work stops before the next request that could pass it.
- An agent that goes silent is shown as silent. OpenCode does this at its limit, so silence plus a limit message in its log counts as limited.

**Done when:** scripted limits, resets, silence, rejected keys and price changes each lead to the right state; no test can reach an unapproved provider; and the cap holds with three agents spending at once.

## 2.5 Crew on screen (Crew visuals, Opus)

- Connect the map, characters, timeline and named cursors to the real event stream.
- Every movement on screen comes from a recorded event. Nothing moves to look busy. Mark replayed, sample and test runs clearly.
- Show helpers under their parent, and what each agent waits for: the user, another agent, a limit or a tool.
- From any agent, open its task, changes, approvals and cost, and stop it.
- Smooth with 20 agents and 10,000 events. Reduced motion, keyboard and screen readers all give the same facts.
- Include the case the trial missed: an agent that joins with no task, then sends a message.

**Done when:** a replay of a recorded run draws the same final screen as the live run, and an inserted, missing or repeated event is noticed.

## 2.6 Uno twin (Living twin, Opus)

Start from the [0.3 findings](../findings/0.3.md) and rebuild it as a package the app can load.

- Run the chip in a web worker. Show speed against real time, and never hide a slowdown.
- **Part models:** servo, push button, light, dial (potentiometer), I2C character screen, SSD1306 screen, and a DC motor through a driver. A part sees only pin voltages, currents and time. Each one has tests against a hand calculation or its datasheet.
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
- Compare two versions, restore an old one as a new version, and never overwrite history.
- Test results belong to the exact version they tested.
- Screens: an artifact list, details with where it came from, a version list and an out of date label.

**Done when:** a changed material marks weight, motion, cost and packaging out of date but not unrelated work; a cycle is refused with a message that names it; and 5,000 artifacts update in under a second.

## 2.8 Materials and real weight (CAD, Opus; motion by Living twin)

Follow "Real materials" in the build plan and the sources in the 0.5 findings.

- **Library:** at least 40 materials across metals, timber, sheet, concrete, brick, glass, plastics, rubber, filament and resin. Each value keeps its unit, range, source, date, licence and test conditions. Ship only data whose licence allows it, and list every credit in the app.
- Separate a general material (PLA) from a product (one brand's PLA), and a product from the user's own measured copy. A missing value stays unknown.
- Keep direction for wood grain and print layers.
- **Mass properties** for any solid: mass, centre of gravity and the inertia tensor, with its reference point and axes. Assemblies add up correctly after moves and turns. Bought parts use their own measured or datasheet mass.
- **Prints:** estimate from walls, top and bottom, infill, supports and filament density, shown as a range. A slicer's figure replaces it once there is one.
- **Range in, range out:** if density has a range, so does the mass.
- **Screens:** pick, compare and add materials; correct one by weighing a real part; import a datasheet and confirm each value before it counts. A datasheet is data, never instructions.
- Strength checks are labelled estimates. The app refuses to call anything safe for a building, a vehicle or a person's weight.

**Done when:** a box, cylinder, sphere, hollow part and turned assembly match hand formulas within 0.1% in every material that has a density; print estimates are within 10% of PrusaSlicer for ten varied shapes, or the miss is reported; every shipped value has a source and licence, enforced by a check; and a wrong unit is rejected.

## Finishing Phase 2

1. The test engineer runs a small job from start to finish in the installed app on all three systems, with three scripted agents, one conflict, one limit and one crash.
2. An independent reviewer who wrote none of it looks for lost work, unapproved spending, permission gaps and false claims on screen.
3. The lead records memory, disk and speed against the limits, and writes the Phase 3 briefs from what was learned.
