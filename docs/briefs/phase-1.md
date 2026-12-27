# Phase 1 briefs: foundation

Phase 1 closes when openform installs, saves a project, and recovers after a forced quit on Windows, macOS and Linux. Read [build-plan.md](../build-plan.md), the [Phase 0 findings](../findings/) and then your section.

This is product code, not trial code. Take ideas from `trials/`, and copy only what meets the rules below. Nothing in the product may import from `trials/`.

## Layout and owners

| Folder | Holds | Owner |
| --- | --- | --- |
| `crates/contracts/` | Shared types, with TypeScript generated from them | Foundation writes, the lead approves |
| `crates/core/` | Project files, database, event history, recovery | Foundation |
| `crates/runtime/` | Permissions, processes, silence timers | Foundation |
| `crates/engines/` | Engine download, verification, start, stop, removal | Foundation |
| `apps/desktop/src-tauri/` | The thin desktop shell and its commands | App shell |
| `apps/desktop/src/` | Screens | App shell |
| `packages/ui/` | Design tokens and shared components | App shell |
| `packages/crew/` | Characters, map, pointing and drawing | Crew visuals |
| `tests/` | Fake agent, sample projects, whole-app tests | Test engineer |
| `.github/`, `packaging/` | Checks, installers, size limits | Release and docs |

Root files (`Cargo.toml`, `package.json`, lockfiles) belong to Foundation until 1.1 merges. After that, an agent may add its own dependencies and must say so in its pull request.

## Rules for every agent

- The Phase 0 rules still apply: helpers, secrets, licences, honest labels, pushing often, one pull request per package, and the lead merges.
- The core never depends on Tauri. The screen never holds the only copy of anything.
- Write tests with the code. For each important claim, break the code on purpose and confirm that a test fails. List those breaks in the pull request.
- Errors tell the user what happened and what to do. Nothing fails silently.
- Every control works by keyboard and meets WCAG 2.2 AA, in both themes.
- Record each lasting choice in `docs/decisions/NNNN-title.md`, in under a page.
- Contract changes go to the lead first.
- No telemetry and no network calls, except the ones a brief names.

## Order

1.1 goes first and alone, because everyone uses it. When it merges, 1.2, 1.4, 1.5 and 1.6 start together. 1.3 follows 1.2, and 1.7 follows 1.3.

## 1.1 Workspace, contracts and project files (Foundation, Opus)

- Set up the Rust and pnpm workspaces, formatting, linting, and one command each for checking, testing and running. Pin the toolchains. Add a basic check on Linux; 1.6 extends it.
- Add the smallest desktop app that opens a window and calls the core.
- **Event envelope:** `event_id`, `sequence`, `timestamp` (UTC), `project_id`, `run_id`, `task_id`, `attempt_id`, `agent_id`, `session_id`, `turn_id`, `source` (`live`, `replay` or `sample`), `kind`, `payload`, `schema_version`.
- **Ordering:** the core gives each project one gap-free `sequence`. Provider order is kept separately. A reader that sees a gap must know it and ask again. A repeated `event_id` is ignored.
- **Event kinds:** start from the [0.2 event shape](../findings/0.2-event-shape.md) and the crew events in `trials/0.6-look/crew/src/events.ts`, merged into one set with no duplicates. Unknown kinds are kept and shown as unknown, never dropped.
- **Commands** from the screen to the core, with typed errors.
- **Project folder:** readable JSON and Markdown that opens without openform, with stable ids, a schema version, and explicit units.
- **Measured values:** one shared type holds a number, unit, range, source, date and who supplied it (user, manufacturer, published reference, agent or measured). "Unknown" is a valid value.
- **Materials and mass:** every part points to a material and how it is made (solid, sheet, printed with its settings, or bought with its own mass). Leave room for direction-dependent properties. See "Real materials" in the build plan; 2.8 builds the library. Write files atomically.
- **Upgrades:** each schema version keeps a sample project forever, and tests upgrade every one. A project from a newer version opens read-only with a clear message.

**Done when:** a project saves, reopens identically and upgrades; Rust and TypeScript types cannot drift apart without a failing check; and paths with spaces, accents and long names work on all three systems.

## 1.2 Event history and recovery (Foundation, Opus)

- SQLite for events, tasks and indexes. The project folder stays the source of truth for the product, and the index can be rebuilt from it.
- Append events durably. Join streamed text into sensible pieces before saving, without losing any on a crash.
- Snapshots, replay from any sequence, and a bounded live feed to the screen that catches up after a gap.
- On start, find what was interrupted and mark it so. Never resume an agent or repeat an action by itself.
- Handle a full disk, a locked or damaged database, and a project folder moved or edited outside openform.

**Done when:** a test kills the real process at random points at least 200 times, on all three systems, and loses no event the core had confirmed. 100,000 events load within a target you state and measure.

## 1.3 Permissions and processes (Foundation, Opus)

- One gate that every command, file write, network use and device action passes. The answers are allow once, allow for this run within stated limits, or refuse. The default is to ask.
- A refused action never runs. An unreadable request counts as refused. A plain refusal never becomes a standing rule.
- Folder limits that hold against symbolic links, `..`, Windows short names and alternate streams.
- Start programs with a clean environment and only the variables they need. Secrets live in the system keychain and never reach logs, events or project files.
- Stop and quit end the whole process tree on every system, including after openform itself crashes. See findings 4 and 5 of [0.2](../findings/0.2.md).
- A silence timer that tells the user an agent has gone quiet, and offers to stop it.

**Done when:** tests prove a refused action leaves no trace, no process outlives a stop, quit or crash, and an attack list kept in the repository all fails.

## 1.4 Design system and app shell (App shell, Sonnet)

- Move the approved 0.6 look into `packages/ui` and the desktop app: tokens, both themes, components and the agent colours from `packages/crew`.
- Dockable panels with Dockview that remember their layout, a command palette, settings, and a first launch that creates or opens a real project through 1.1.
- Every screen reads real state. A screen whose feature does not exist yet is left out, not faked.
- Load the 3D view, code editor and agent map only when first opened, and pause them when hidden.
- Crew visuals (Opus) moves the 0.6 crew package into `packages/crew` on the 1.1 contracts, in its own pull request.

**Done when:** panels, themes, keyboard use and the palette work in the real app on all three systems, layout survives a restart, and idle memory and processor use are measured against the limits.

## 1.5 Test tools (Test engineer, Sonnet)

- A scripted fake agent that speaks both ACP and the Codex protocol as a real separate program: replies, tools, approvals, refusals, stops, silence, usage limits, bad messages and sudden death. It is always labelled as a test.
- Sample projects, including a damaged one and one from each schema version.
- Whole-app tests with the WebdriverIO Tauri service, with a screenshot and log on failure.
- Screenshot comparison with a stated tolerance. A test that passes and fails at random is a bug.

**Done when:** the fake agent drives the real app the same way 20 times in a row on each system, and five deliberate app faults are each caught.

## 1.6 Installers and checks (Release and docs, Sonnet)

- Checks for every pull request on all three systems, fast enough to be useful. Cache builds, cancel outdated runs, and run only what a change affects.
- Each merge builds installers for Windows (x64), macOS (Apple silicon and Intel) and Linux. They are unsigned and labelled as development builds.
- Record download size, installed size, idle memory, idle processor use and start time. Fail a change that breaks a limit in the build plan. Record the machine used, and keep a history.
- Install and remove each build on a clean machine, and check that nothing is left except the user's projects.
- A licence report for every dependency that fails on anything unapproved.
- Read-only workflow permissions, actions pinned by commit, and no secrets.

**Done when:** a merge produces installers that install, open, close and remove cleanly on all three systems, and a deliberately oversized build fails.

## 1.7 Engine manager (Foundation with Release and docs, Opus)

- Use the [0.7 results](../findings/0.7.md). A signed or pinned list names each engine's version, size, checksum, licence and source.
- Ask once with the name, size and licence. Then download with progress, resume, cancel, verify and unpack safely. A failed or changed download never runs.
- Start engines on demand through 1.3, stop them after two idle minutes, and share them between projects.
- Show what each uses and remove it in one click. Work offline once fetched.
- Where trimmed engines are hosted publicly is the owner's decision. Until then, use a local test server and the makers' own downloads.

**Done when:** one real engine goes through the whole life cycle inside the installed app on all three systems, and a tampered, interrupted or disk-full download is handled safely.
