# Phase 1 briefs: foundation

Phase 1 closes when openform installs, saves a project, runs the scripted fake agent, and recovers after a forced quit on Windows, macOS and Linux. Read [build-plan.md](../build-plan.md), the [Phase 0 findings](../findings/) and then your section.

This is product code, not trial code. Take ideas from `trials/`, and copy only what meets the rules below. Nothing in the product may import from `trials/`.

## Before starting

- **1.1** needs trials 0.2 and 0.6 merged, and a recorded shell decision from 0.1. The decision may be provisional.
- **1.4** needs 1.1 merged. **1.7** needs `docs/findings/0.7.md` merged.

## Order

| Step | Packages | Starts when |
| --- | --- | --- |
| 1 | 1.1 | The conditions above are met |
| 2 | 1.4a, then 1.4b; 1.2; 1.5a; 1.6 | 1.1 merges |
| 3 | 1.3 | 1.2 merges |
| 4 | 1.7, 1.8, then 1.9 | 1.3 merges |
| 5 | 1.5b | 1.8 and 1.9 merge |

## Layout and owners

| Folder | Holds | Owner |
| --- | --- | --- |
| `crates/contracts/` | Shared types, with TypeScript generated from them | Foundation writes, the lead approves |
| `crates/core/` | Project files, database, event history, recovery, units | Foundation |
| `crates/runtime/` | Permissions, processes, the supervisor, silence timers | Foundation |
| `crates/engines/` | Engine download, verification, start, stop, removal | Foundation |
| `crates/adapters/` | Codex and ACP connections | AI connections |
| `apps/desktop/` | The thin desktop shell, its commands and the screens | App shell |
| `packages/ui/` | Shared components, both themes, all design tokens except agent colours | App shell |
| `packages/crew/` | Agent colours, characters, map, pointing and drawing | Crew visuals |
| `tests/fixtures/projects/` | One frozen project for each schema version | Foundation |
| `tests/` (the rest) | Fake agent, damaged projects, whole-app tests | Test engineer |
| `.github/`, `packaging/` | Checks, installers, size limits | Release and docs |

Root files belong to Foundation until 1.1 merges. After that, an agent may add its own dependencies and must say so. When lockfiles conflict, the later pull request takes main's copy and regenerates it. Never merge one by hand. Another package that needs a workflow supplies one command, and Release and docs calls it.

## Rules for every agent

- The Phase 0 rules still apply: helpers, secrets, licences, honest labels, pushing often, one pull request per package, and the lead merges.
- The core never depends on Tauri. The screen never holds the only copy of anything.
- Write tests with the code. For each important claim, break the code on purpose and confirm that a test fails. List those breaks in the pull request.
- Errors tell the user what happened and what to do. Nothing fails silently.
- Every control works by keyboard and meets WCAG 2.2 AA, in both themes.
- Record each lasting choice in `docs/decisions/NNNN-title.md`, in under a page.
- Contract changes go to the lead first.
- No telemetry and no network calls, except the ones a brief names.

## 1.1 Workspace, contracts and project files (Foundation, Opus)

**Workspace.** Set up the Rust and pnpm workspaces, formatting, linting, and one command each for checking, testing and running. Pin the toolchains. Add a basic check on all three systems, which 1.6 extends. Add the smallest desktop app that opens a window and calls the core.

**Event envelope.**

- `event_id`, `sequence`, `timestamp` (UTC), `source` (`live`, `replay`, `sample` or `test`), `kind`, `payload` and `schema_version` are always present.
- `project_id`, `run_id`, `task_id`, `attempt_id`, `agent_id`, `session_id`, `turn_id` and `provider_key` are optional. Define which kinds need which.
- There are two streams: one for each project, and one for the app (accounts, connections, engines). Each has its own gap-free `sequence`. The core sends a whole stream, never one filtered by run. A view checks gaps on the stream first, then picks its run by `run_id`.
- Events cross to the screen in batches, about every 8 ms, never one at a time ([decision 0001](../decisions/0001-desktop-shell.md)). Every command has a time limit, so a lost reply shows an error instead of a hang.
- `sequence` is given only when the event is committed. A reader that sees a gap asks again. A repeated `event_id` is ignored.
- The adapter builds `provider_key` from provider, session, turn, event kind, the provider's item id and a position for repeated pieces. It is unique within a stream, and a repeat is ignored. Where the provider gives no stable identity, leave it empty and never remove repeats by guessing. Test the same tool id used in two turns.
- Commands carry a `command_id`, so a retried prompt, answer or action runs once.

**Event kinds.** Merge the [0.2 event shape](../findings/0.2-event-shape.md) with the crew events in `trials/0.6-look/crew/src/events.ts`, with no duplicates.

- Use 0.2's outcomes (completed, refused, stopped, withdrawn, failed), not true or false.
- Every tool and approval closes, and each prompt has exactly one `turn_ended`.
- Model thinking may be shown live but is never saved. An unknown event is kept as its name and redacted details, and shown as unknown.

**Values and materials.**

- A value is either known (number, unit, optional range, source, date, licence, test conditions) or unknown (with a reason). Never use zero or null to mean unknown.
- Store who supplied it (user, manufacturer, published reference, agent) apart from how it was obtained (measured, datasheet, reference, estimate). Precedence: the user's measurement, the maker's datasheet, a published reference, then an estimate.
- Stored units are mm, kg, s, N and °C, converted in one module that rejects mismatched units.
- Mass properties are either calculated (material, process and geometry) or supplied (mass, centre of gravity, and inertia with its reference point and axes). An unknown part makes the total unknown, with the known part still shown. Leave room for properties that depend on direction.
- See "Real materials" in the build plan. Package 2.8 builds the library.

**Project folder.** Readable JSON and Markdown that opens without openform, with stable ids and a schema version.

- A save or upgrade that touches several files uses a journal, so a crash leaves either the old state or the new one. An upgrade keeps a backup.
- One writer at a time, using a lock the system releases after a crash. A second window opens read-only and says why.
- The folder is the source of truth for the product: parts, requirements, tasks and materials. History lives in SQLite in the system's app data folder.
- A copied project is noticed and offered a new id.
- A project from a newer version opens read-only with a clear message.

**Done when:** a project saves, reopens identically and upgrades; a kill at any point during a save or upgrade leaves a valid project; Rust and TypeScript types cannot drift apart without a failing check; density times volume gives a known mass; and paths with spaces, accents and long names work on all three systems.

## 1.2 Event history and recovery (Foundation, Opus)

- SQLite in WAL mode with `synchronous=FULL`. An event is confirmed when its transaction commits, and only then sent with a sequence.
- Streamed text goes to the screen at once as an unnumbered preview. It is saved in joined pieces at least every 250 ms or 4 KB, and before any tool, approval or end-of-turn event. Only unsaved preview text may be lost in a crash.
- Snapshots, replay from any sequence, and a bounded live feed that catches up after a gap.
- On start, find what was interrupted and add the missing closing events, marked as interrupted. Never send a prompt or repeat an action by itself.
- If the database is damaged, keep the damaged file, save what can be read, and tell the user the history may be incomplete. Indexes can be rebuilt from the project folder; history cannot.
- Handle a full disk, a locked database, and a project folder moved or edited outside openform.

**Done when:** a test kills the real process at random points at least 200 times on each system, during events, saves and upgrades, and loses nothing that was confirmed. 100,000 events load within a target you state and measure.

## 1.3 Permissions and processes (Foundation, Opus)

**Permissions.**

- openform's own commands, file writes, network use and device actions all pass one gate: allow once, allow for this run within stated limits, or refuse. The default is to ask.
- Outside agents act inside their own programs, so openform cannot promise to stop everything they do. 1.3 supplies the start settings, sandbox choice and informed agreement that 1.8 uses. Use the maker's or the system's sandbox where one exists. Where none exists, say so plainly and ask for informed agreement first.
- An unreadable request counts as refused. A plain refusal never becomes a standing rule.
- Folder limits hold against symbolic links, `..`, Windows short names and alternate streams.
- Programs get a clean environment with only what they need. Secrets live in the system keychain and never reach logs, events or project files.

**Processes.**

- Windows: a job object that ends everything when openform closes, with the program placed in it before it runs.
- macOS and Linux: a small separate supervisor that notices when openform dies, tracks every descendant and ends them. On the next start, sweep for leftovers by process id and start time together, so an unrelated program is never touched.
- Everything ends within 5 seconds of a stop, quit or crash. Test a child that starts its own session, and list any escape that cannot be caught.
- A silence timer reports an agent that has gone quiet, so the user can stop it.
- Supply the supervisor as a program for App shell to bundle.

**Done when:** a refused openform action has no effect on files, processes, network or devices, and the refusal is recorded; the 5-second limit holds on each system; and an attack list kept in the repository all fails.

## 1.4 Crew package, design system and app shell

**1.4a Crew package (Crew visuals, Opus).** Move the 0.6 crew work into `packages/crew` on the 1.1 contracts, including the agent colour tokens. Merge this first.

**1.4b Design system and shell (App shell, Sonnet).**

- Move the 0.6 look into `packages/ui` and the desktop app, using the agent colours from `packages/crew`.
- Dockable panels with Dockview that remember their layout, a command palette, settings, and a first launch that creates or opens a real project through 1.1.
- Every screen reads real state. A screen whose feature does not exist yet is left out, not faked.
- Load the 3D view, code editor and agent map only when first opened, and pause them when hidden.

**Done when:** panels, themes, keyboard use and the palette work in the real app on all three systems, layout survives a restart, and idle memory and processor use are measured against the limits.

## 1.5 Test tools (Test engineer, Sonnet)

**1.5a Fake agent and samples.** A scripted agent that speaks both ACP and the Codex protocol as a real separate program: replies, tools, approvals, refusals, stops, silence, usage limits, bad messages and sudden death. Its events are marked `test`. Add damaged projects, and the setup for whole-app tests with a screenshot and log on failure.

**1.5b Whole-app tests.** Drive the real app with the fake agent through WebdriverIO. Add screenshot comparison with a stated tolerance.

**Done when:** 1.5a passes protocol tests on each system. For 1.5b, the fake agent drives the real app the same way 20 times in a row on each system, and five deliberate app faults are each caught. A test that passes and fails at random is a bug.

## 1.6 Installers and checks (Release and docs, Sonnet)

- Checks for every pull request on all three systems. Cache builds, cancel outdated runs, and run only what a change affects.
- When app code, dependencies or packaging change, build the installers in the pull request and measure download size, installed size, idle memory, idle processor use and start time. Repeat timing and processor measurements and use the median. Fail a change that breaks a limit in the build plan, unless the lead has written an exception in `docs/decisions/`. Keep a history with the machine used.
- Installers for Windows (x64), macOS (Apple silicon and Intel) and Linux, unsigned and labelled as development builds.
- Uninstalling removes the program and keeps projects, history and settings. An update or reinstall loses nothing. Provide the exact list of paths that may remain on each system.
- A check that no installer contains the test-only WebDriver server.
- A licence report for every dependency that fails on anything unapproved.
- Read-only workflow permissions, actions pinned by commit, and no secrets.

**Done when:** installers install, open, update and remove cleanly on all three systems; only the listed paths remain; and a deliberately oversized build fails before merging.

## 1.7 Engine manager (Foundation, Opus)

- Use the [0.7 results](../findings/0.7.md). A pinned list names each engine's version, size, checksum, licence and source.
- Ask once with the name, size and licence. Then download with progress, resume, cancel, verify and unpack safely. A failed or changed download never runs.
- Start engines on demand through 1.3, stop them after two idle minutes, and share them between projects. Work offline once fetched.
- Report what each engine uses, and remove it cleanly.
- Where trimmed engines are hosted publicly is the owner's decision. Until then, use a local test server and the makers' own downloads.
- Use Node as the real engine in this package. KiCad and the ESP32 tools can't be trimmed on a user's computer yet: they need extra programs and up to 4.8 GB of space.
- Every engine carries its licence texts, and one without them is refused.

**Done when:** one real engine goes through the whole life cycle on all three systems, and a tampered, interrupted or disk-full download is handled safely.

## 1.8 Agent connection layer (AI connections, Opus)

- Turn the 0.2 trial into `crates/adapters`: one Codex adapter and one ACP adapter that produce 1.1 events and run through 1.3. Adapters hold no processes, files or clocks of their own.
- If a program dies mid-turn, close what was open and end the turn once.
- Force the ask setting at every start, and read back the setting in use where the program allows it. Test each pinned version against a scripted model to show that a request arrives before the action.
- If a tool that should ask starts without an approval, stop the agent, record it and tell the user. Where a version or a user's own settings cannot be checked, treat asking as unproven and get the informed agreement from 1.3. Never send a hidden prompt to a user's account.
- An approval carries the exact command or raw input, folder, reason, network host, paths or changes, and any wider scope. Offer only the choices the agent offered. After Stop, nothing can be allowed.
- Route every message by session and turn. Report a mismatch, and never apply it to another session.
- Never trust a program's own word that it stopped. After Stop, check that its commands have ended and that it has gone quiet. If not, end the whole program and reconnect the session. Codex can leave a command running on any system, and OpenCode can ignore Stop while it retries after a usage limit (see [0.2](../findings/0.2.md)). Reconnecting after a stop is allowed; sending a prompt is not.
- Cover sessions, prompts, streaming, tools, approvals, stops, resuming, account state and usage limits. Live provider checks belong to 2.1.

**Done when:** both adapters pass every fake agent script and every 0.2 recording on all three systems, including an action that starts without asking, a Codex stop that leaves its command running, and an OpenCode stop ignored during a retry.

## 1.9 Safety and recovery screens (App shell, Sonnet)

- A session panel that sends a prompt and shows the reply, tools and stop button.
- The approval card, silence notice, interrupted-work notice, damaged-history notice and read-only notice.
- Engine consent, progress, storage and removal.
- "Remove engines, caches, settings and saved secrets", with a confirmation that names what goes and says that projects stay.

**Done when:** each works by keyboard in the real app against the real core. Deny has first focus on every route to an approval.
