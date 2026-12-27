openform — Open-source AI product creation studio
Full product vision, requirements and technical architecture
Revision 1.3 · 27 December 2026 · Working name (not trademark-checked)
From an idea to a complete, inspectable, editable and tested product — software, physical hardware, design, branding and packaging — in one visual workspace powered by the user's own AI agents.

This is the target product, not a reduced MVP. The delivery sequence at the end exists to make the full vision achievable, not to remove features. Proposed technologies and integrations are architectural decisions, not claims that they have already been implemented or tested.
Revision 1.1 decisions
These were agreed with the project owner on 27 December 2026. Where they differ from the sections below, these win.
- Headline: your product runs before it exists. The focus is the whole loop: idea or import, design, simulate, fix, build, then compare the real thing with the simulation.
- Living twin: firmware runs on a simulated board, drives the circuit and moves the project's own 3D parts. Clashes and failures are visible, agents propose fixes, and a real board can later be compared with the twin. Simulation starts with a stated set of supported parts.
- Bring your own work and skills: a user can import their CAD, code or circuits and their own agent skills, and openform helps with the disciplines they lack. Example: a CAD designer imports an enclosure or mechanism, gets the electronics and firmware done with them, learns some of it, and ends with the whole thing made.
- Learning is optional: explanations, arrows and labels drawn on the actual part, pin or file, and the choice to do a step yourself and have it checked.
- Personal projects come first: packaging, branding, store assets and manufacturing handoff are available when wanted and never required.
- Agent crew: a lead, discipline leads and workers. Each is an original flat character whose face shifts as it turns, trailing a cursor to what it is working on, with its model shown. Cursors and messages reflect only real activity. Work is routed by model strength and by usage limits where providers report them.
- Visual references: Grok Bot for the characters, HeyClicky for pointing and drawing, T3 Code for a calm workspace.
- Onboarding: working demo products can be tried before connecting any account, with a clearly labelled replay of how each was built.
- Delivery: build in large autonomous runs with tested, runnable results, asking the owner only for real decisions.
- Closest known product: Velxio, which says it runs firmware against circuits and 3D robots with an AI agent. openform aims at the user's own mechanical design, clash finding and fixing, and real-versus-twin comparison. Velxio's open-source edition is AGPLv3, so any code reuse affects the licence choice.

Revision 1.2 decisions
The owner asked for one complete install that uses only the disk space and memory it needs (27 December 2026). The approach and the numbers below are the proposed way to do that. Where these differ from anything below, these win.
- One install: users install openform and nothing else. Common tools ship inside the app. Large specialist engines (KiCad checks, ESP32 tools, web app tools) download, verify and set themselves up the first time a project needs them. No separate installers, no command line, no "missing prerequisite" screens. The tool doctor becomes a background repair step.
- Only what it needs: engines start on demand, stop when idle, are shared between projects and can be removed in one click. Targets: first download 150 MB, installed 400 MB before extra engines, 350 MB memory when idle, 700 MB running the demo. Automated checks fail a build that exceeds them.
- Still outside our control: signing in to each AI account, Apple's Xcode for iOS builds, and AI programs whose makers do not allow preinstalling. Those get a one-click Connect that fetches the maker's own program.
- Consent stays: starting a project that needs an engine shows its name, size and licence once. Purchases, publishing and flashing a board keep their own approvals.

Revision 1.3 decisions
Agreed with the project owner on 27 December 2026. Where these differ from anything below, these win.
- Licence: Apache-2.0 for openform's own code. This settles the licence item under "Decisions still to make".
- Real materials: accurate mass, density and other properties, from construction materials to 3D printing filament, feed the design, the simulation and the agents' advice. The details are in "Real materials" in build-plan.md.

1. Product thesis
openform is a cross-platform, local-first desktop product engineering IDE. Conventional coding agents operate primarily on files and conversations; openform makes the product and its visual artifacts the primary interface. A user can describe an app, physical device, or combined hardware/software product, then work alongside specialist agents to design, implement, inspect, test and prepare it for release.

The application is a harness above existing agent runtimes, not a new foundation model or a replacement for CAD, electronics or coding tools. It orchestrates those tools, normalises their outputs, and provides a coherent user experience across them. Users retain the underlying project files and can leave the application without losing their work.
Goals
- Make product development accessible to software developers who lack hardware, design or manufacturing experience, without hiding engineering constraints.
- Make the process visually compelling: watch independent agents work, examine actual artifacts as they change, navigate dependencies, intervene and approve decisions.
- Support separate providers, models, accounts, roles and permissions for each agent.
- Support software-only, hardware-only and hybrid projects equally through composable workspaces.
- Generate meaningful editable source, not merely screenshots, renders or prose descriptions.
- Provide evidence-based testing and explicit distinction between generated, simulated, physically tested and released work.
- Start fully open source, local-first, Windows and macOS, with Linux as a follow-on target; enable future commercial services without requiring them.
- Reduce avoidable expenditure through budget-aware planning, reuse of parts and tools, and staged purchasing.
Non-goals and boundaries
- No guarantee that an arbitrary idea can be autonomously transformed into a safe manufacturable product.
- No promise of universal subscription access, unlimited model usage, or identical features between providers.
- No automatic purchasing, publishing, signing, deployment, fabrication or device flashing without appropriate explicit approval.
- Do not reinvent mature CAD kernels, circuit simulators, compilers or professional design applications. Integrate them and allow external editing.
- Initial hardware scope is low-voltage consumer prototypes. Safety-critical, medical, mains-powered and other high-risk designs require qualified external review and are outside unattended workflows.
2. Audiences and product modes
Audience	Primary outcome
Solo developer	Build a polished app with cohesive identity, icons, onboarding, site and release assets.
Electronics beginner	Get a compatible parts list, wiring, firmware, enclosure and guided assembly without owning a workshop.
Maker / embedded developer	Iterate on a device, PCB, CAD, firmware and companion application together.
Designer / founder	Explore concepts, inspect actual prototypes, validate ideas and produce a launch kit.
Small product team	Coordinate specialist agents, revisions, test evidence, design reviews and handoffs.
CAD designer / mechanical maker	Import an existing design, get electronics and firmware added, learn along the way and finish a working thing.
Project modes: software (web, desktop, mobile, CLI, game where supported); hardware (prototype, electronics, mechanical device); hybrid (connected devices and companion applications); design/launch (brand, packaging, marketing and documentation for existing products). Users can add or remove disciplines at any point. Existing repositories and CAD projects are importable; a new project need not start from a prompt.
3. The complete user journey
1. Install the desktop app, choose a project directory and connect supported local agent runtimes or API credentials. A tool doctor detects OS, versions, Git, compilers, CAD tools and available device tooling; explain missing prerequisites and obtain consent before installing anything. (Revision 1.2: openform supplies its own tools, so users do not install prerequisites themselves.)
2. Create or import a project; choose a mode, describe the idea, attach sketches, images, specifications, datasheets and existing files. Set budget, available parts, tools, target users, platform, skill level, aesthetic, accessibility, deadline and privacy constraints. Unknowns remain explicitly unknown.
3. Product architect interviews the user, proposes alternatives and trade-offs, generates requirements and success criteria. User chooses or edits a concept, reviews assumptions, and approves an initial specification.
4. Planner turns the specification into a dependency-aware task graph. User can choose an autonomous bounded run, a guided mode with checkpoints, or manual task-by-task mode. Select provider/model per role, budgets, concurrency and permissions. Preview likely external costs before executing.
5. Agents execute tasks in parallel where safe. Their progress appears in the visual agent workspace, with real tool activity, files changed, artifacts, blockers, messages, resource usage and approval requests. The user may pause scheduling, cancel supported operations, redirect a task, replace a provider, or work manually.
6. Artifacts appear progressively: executable app, screens, UI assets, diagrams, wiring, CAD models, test reports, BOM, icons, branding, packaging. Users inspect, select, annotate, compare and ask for changes to specific objects, not just filenames.
7. Verification agents run relevant checks, report reproducible evidence and surface missing physical or manual testing. Unverified design assumptions remain visible. Cross-discipline changes invalidate affected results rather than silently leaving old green ticks.
8. User builds/runs applications, simulates supported electronics, views assemblies, follows guided physical build steps, attaches photos and measurements, and records test observations. Iterate based on failures.
9. Release workspace assembles platform builds, brand kit, store assets, website, manufacturing files where appropriate, manuals, packaging, licence notices and release checklist. Distinguish prototype handoff from production release.
10. Export or publish with approval; retain an open folder and Git history, share reproducible builds and evidence, reopen earlier revisions and fork the product into new variants.
4. Experience and visual design
The app should feel like a creative studio with engineering depth, not a terminal with decorative dashboards. Default to a clean, calm interface, generous canvas, restrained colour, compact typography, keyboard-first actions, light/dark themes and accessible controls. Avoid simulated activity masquerading as actual work.
Desktop shell
- Top: project switcher, branch/revision, current mode, run/pause controls, account/usage status, command palette, global search and settings.
- Left: product explorer with discipline folders, requirements, tasks, agents, artifacts, versions and releases; optional conventional file tree.
- Centre: dockable/tabbed canvas, live previews, inspectors, split views, compare mode and full-screen artifact viewers. Persist layouts per project.
- Right: context inspector or agent conversation. Selecting an object exposes its properties, source, references, related tasks, tests and edit actions.
- Bottom: collapsible terminal, logs, diagnostics, approvals, test output and device monitor.
- Dashboard: product summary, actual latest render, app preview, task progress, BOM cost, unresolved decisions, recent activity and verification status.
- Global shortcuts, undo/redo where applicable, drag-and-drop assets, high-DPI support, reduced-motion mode and keyboard navigation.
Agent Command Centre — a flagship feature
Provide three synchronized views: a spatial agent map, a dependency/task graph and a chronological timeline. Each agent is a role instance with a user-editable name, icon, provider/model badge, scope, status and actual current task. Show parallel work as it happens, not invented internal thoughts.

Agent cards expose: current task, elapsed time, queued work, last tool invocation, changed files, generated artifacts, provider-reported usage, approval requests, evidence and recent public messages. Clicking opens a live activity panel with structured action summaries and logs. Selecting a task highlights relevant agents and artifacts; selecting an artifact highlights its provenance. Edges represent actual assignments, dependencies and handoff events, not implied communication.

Statuses: idle, planning, queued, running, waiting for dependency, awaiting user, awaiting approval, rate-limited, verifying, blocked, failed, cancelled, complete. Show precise differences between pausing scheduling and stopping a provider process. Preserve partial work and resume when supported.

Controls: assign/reassign agents; choose provider/model per role or task; duplicate a role; adjust instructions and permissions; limit simultaneous agents and cost; inspect diffs; approve/reject an action; send a correction; retry/fork a task; cancel all; replay recorded event history. Show errors and recovery options. Optional subtle animations must follow actual events; honour reduced motion.

Example: mechanical agent generates an enclosure while software agent builds a companion app; electronics agent updates display dimensions; scheduler marks dependent CAD task stale; mechanical agent receives a structured change request; tester reruns fit checks. User sees the chain and can intervene.
Visual interaction contract
A visual selection resolves to a stable object identifier and a source mapping. User can say “make this 2 mm wider”, “change this button colour”, “explain this component” or “test this screen”. Generate a scoped change proposal with affected artifacts, permissions and expected checks. Apply source edits, regenerate previews and show the diff. Never imply that a raster image is editable CAD or that a screenshot is a runnable app.
5. Workspaces and functional requirements
5.1 Product / research / planning
Idea capture, user personas, use cases, competitive research with dated sources, alternative concepts, product requirements, scope boundaries, budget and risk register. Maintain acceptance criteria, decisions (including rejected alternatives), assumptions, milestones, task dependencies and links to artifacts. Market claims need evidence, not invented user research. Support comparison of variants and feasibility review before spending money.
5.2 Software studio
Live web preview in an isolated browser context, responsive viewport presets, hot reload, DOM inspection/selection, UI annotations, code editor, terminal, file tree, routes/screens map, component explorer, design tokens and assets. Create full-stack applications with data models, APIs, authentication, accessibility, tests, error handling and deployment configuration where required. Use user-approved external services; avoid hard-coded secrets or mock data presented as production data.

Support native desktop and mobile through platform tool adapters, running simulators/emulators or physical devices when installed and supported. iOS native build/signing requires appropriate macOS/Xcode environment; Windows cannot locally provide that by default. Support previews of UI mockups separately from actual native builds. Show build logs, screenshots, network traces where safe, performance and accessibility reports, test results and release targets. Generate app store icons, screenshots, listing copy, onboarding, privacy documentation and release notes with truthful claims.
5.3 Electronics studio
Component search/import, manufacturer part identifiers, datasheet links, versioned footprints/symbols, stock/price timestamps, alternatives, owned inventory, unit costs, quantities, delivery, tools and budget. Distinguish exact part from generic module; electrical assumptions and dimensions must be sourced or measured.

Interactive schematic and connection viewer with net highlighting, pin inspector and beginner-friendly wiring diagrams. Breadboard prototype mode, component placement guidance, power/logic compatibility, pin assignment, bus conflicts, current budget and connector checks. PCB mode integrates KiCad or compatible toolchain for editable schematic/layout, layer visibility, board dimensions, DRC/ERC, BOM, placement files, Gerbers and drill files; open in external editor for advanced work. PCB routing is not assumed solved by an LLM. Support relevant simulation via actual tools and label model coverage/limitations. Hardware-specific tests require instruments and real measurements. Never treat ERC/DRC success as product safety certification.
5.4 Firmware / device studio
Board profiles, supported toolchain discovery, pin mapping tied to electronics model, dependency locks, firmware source, build logs, memory/flash reports, unit tests, protocol schemas, serial console and telemetry viewer. Compile via PlatformIO/Arduino CLI or vendor tools. Flash only selected detected devices with user approval; verify board/port, surface firmware provenance and recovery instructions. Debug supported serial/JTAG environments, expose device logs, support USB HID, BLE and Wi-Fi integrations as appropriate. Handle disconnects and errors; keep secrets out of firmware repositories; provide test harnesses and optional hardware-in-loop adapter. Do not assume a simulated peripheral or successful compilation proves hardware behaviour.
5.5 Mechanical / CAD studio
Interactive orbit/pan/zoom, orthographic views, section/exploded views, part tree, selection, measurement, bounding boxes, units, material appearance, dimensions, parameters, tolerances, fasteners, connector openings, mounting holes, clearance and assembly relationships. Generate parametric editable source using CadQuery/OpenSCAD or FreeCAD-compatible tooling; export STEP (solid interchange), STL/3MF (printing) and GLB (preview); preserve source and transformations. STEP needs a geometry conversion/kernel, not a simple Three.js loader. Check actual dimensions, collisions and clearances with an appropriate geometric tool; distinguish visual approximation from exact geometry. Optional slicing integrations show print orientation, support, estimated material/time and constraints, without pretending they replace actual printing tests. Support outsourced printing, standard enclosures and cardboard prototypes; do not require a printer. Provide assembly diagrams, exploded BOM and version comparison. Manufacturing exports require approved units, tolerances and fit evidence.
5.6 UI/UX and brand studio
Create cohesive identity: naming exploration (not trademark clearance), positioning, logo variants, vector icons, app icon families, typography, colours, spacing, component styles, design tokens, illustrations, cover art, splash screens, social banners, product render briefs and brand guidelines. Canvas supports SVG inspection, layers, editable text/colour, source-linked assets and export at required sizes. User can choose style direction, lock approved assets and propagate tokens across software and packaging. Optional image-generation adapters use supported user credentials; if unavailable, use editable vector assets or explicitly labelled placeholders. Never imply a coding subscription necessarily includes image generation. Track asset origin, licence and generation metadata; flag third-party IP and font restrictions; do not distribute unlicensed fonts.
5.7 Packaging and industrial presentation
Packaging type selection based on product size, material, protection, cost and supplier constraints. Generate editable dielines with cut/fold/bleed layers, dimensions, units and supplier-specific tolerances; layout artwork and preview assembled geometry; support label, insert, quick-start guide, cable/accessory layout, safety text, barcode placeholder and product photography/render setup. Export SVG/PDF and other supplier-approved formats through verified tools. Print colour and physical fit need proofing. Regulatory marks, certification numbers and barcodes must not be fabricated; mark placeholders as such. Offer plain digital release kit for software-only projects (store assets, installer visuals, documentation) without requiring physical packaging.
5.8 Testing / verification lab
Unified test matrix linked to requirements, revisions and artifacts. Run actual software unit/integration/e2e checks, lint/typecheck, accessibility and dependency audits; firmware compilation/tests and hardware-in-loop where configured; electronics ERC/DRC, net/pin/power checks and supported simulations; CAD clearance/fit checks; packaging dimension/bleed checks; brand consistency and export checks. Each result records command, tool version, input hashes, time, output/log and limitations. Human tests include physical fit, button operation, thermal/functional measurements, durability, packaging proof and user acceptance. Never mark a test passed unless a real execution or explicit manual observation supports it.

Status taxonomy: not run, running, passed, failed, blocked, skipped with reason, stale, manually observed, external review required. Separate simulation from bench measurement, prototype acceptance from compliance. A release gate has a configurable set of required checks and explicit recorded waivers; critical safety blockers cannot be silently ignored.
5.9 Manufacturing / sourcing / assembly
Inventory and alternative part matching, BOM variants, cost scenarios, supplier links with dated price/stock, shipping estimates, minimum order quantities, tooling requirements, lead times, expected scrap and assembly labour. Produce supplier-ready files, preview quoting handoffs, track revisions and attach quotes. No transaction without explicit user approval. Generate guided assembly steps with exact part orientation, diagrams, tools, difficulty, safety notes, and checkpoints; let user attach observations and photos. Support manual, outsourced and small-batch workflows; do not promise production capability or regulatory compliance. Track repairability (replaceable parts, standard fasteners, accessible connectors) and lifecycle considerations.
5.10 Release / business / documentation
Product page, app landing site, feature copy, screenshots, press kit, README, user guide, support FAQ, troubleshooting, assembly instructions, versioned changelog, licence notices, build/release checklist, cost and unit economics worksheet, market validation experiments. User can export project, release bundle, artifact subset or public Git repository after redaction review. Deployment/publishing through supported tools with approval. Business workspace supports assumptions and customer feedback, not guaranteed revenue or fabricated market data.
6. Agent system and orchestration
6.1 Roles (configurable templates, not hard-coded model assignments)
Role	Responsibilities	Typical outputs
Product architect	Requirements, alternatives, feasibility, cross-discipline interfaces	Product spec, decisions, acceptance criteria
Project planner	Dependencies, scheduling, work breakdown, checkpoints	Task graph, estimates, milestones
Researcher	Source-backed research, parts and documentation	Evidence, alternatives, citations
UI/UX designer	Interaction design, accessibility, screen flows	Mockups, design system, tokens
Software architect	Stack, data model, APIs, security architecture	ADRs, schemas, interface contracts
Frontend engineer	Implement and test UI	App source, screenshots, test output
Backend engineer	Services, storage, authentication, API	Source, migrations, integration tests
Mobile/desktop engineer	Platform-specific app and device integration	Native source, builds, protocol client
Electronics engineer	Component compatibility, schematic, power, layout	BOM, schematic, PCB, wiring
Embedded engineer	Firmware, peripheral drivers, protocol, device tests	Firmware, binaries, logs
Mechanical engineer	CAD, tolerances, enclosure, assemblies	Parametric source, STEP/STL/GLB
Industrial designer	Form, ergonomics, materials, repairability	Concepts, design parameters, reviews
Brand designer	Visual identity, icons, graphics and design tokens	Brand kit, SVGs, asset exports
Packaging designer	Dielines, artwork, box fit, inserts	Packaging source, print exports, mockups
Sourcing specialist	Prices, availability, substitutions, tools and shipping	Dated BOM, sourcing plan
QA engineer	Test planning and execution, regression checks	Test matrix, evidence, bug reports
Security reviewer	Threat modelling and software/device security	Findings, mitigations, release blockers
Manufacturing reviewer	Assembly and supplier constraints, verification gaps	DFM review, handoff checklist
Documentation specialist	User instructions, assembly and developer docs	Manuals, help, README
Launch specialist	Store assets, site, truthful positioning and release checklist	Launch kit, release notes
Users can create roles, change names, prompts, skills, tool scopes, allowed directories, providers, model settings and fallback policy. A task can use an explicit override. Presets include solo (one role at a time), balanced (small pool), specialist team and custom. Default concurrency is conservative; parallel runs can exhaust subscriptions or paid budgets. No requirement to use every role per project.
6.2 Provider architecture and bring-your-own-account
Define a versioned Rust adapter trait with capability discovery and async session lifecycle. Do not force all providers into the same feature set. A provider can support only a subset of streaming, sessions, resume, tool events, approvals, cancellation, structured output, model selection, multimodal inputs or usage reporting. Capability negotiation drives UI availability.
- Codex: use official Codex App Server protocol with a pinned tested binary/version; local JSON-RPC over stdio is the default transport. Use supported sign-in/account flows, and API-key mode where appropriate. Generate or validate typed protocol bindings against the installed version. Handle server requests for approval, stream notifications, reconnect and session metadata. Do not read or copy private credential stores. See official references at end.
- Claude: integrate supported unmodified Claude Code CLI and/or Claude Agent SDK through a small TypeScript sidecar if required. Subscription-based third-party use and SDK billing policies have been evolving; distinguish CLI sign-in, SDK and API-key modes, verify current provider rules before shipping, and offer only permitted paths. Do not proxy, extract or redistribute consumer OAuth tokens. A user-owned API key is the fallback where supported, not a promise of free subscription usage.
- Future: Gemini CLI, other supported agent runtimes, API-backed custom agents and local models through compatible endpoints. Each adapter gets contract tests, documented authentication modes and a capability matrix. Local model support does not guarantee adequate engineering ability.
- No mandatory openform account for local work. Authentication handled by provider where feasible; user-owned secrets in OS credential vault if openform must store them. Redact logs. Show actual billing context and limits only when provider exposes them; otherwise explicitly mark unknown. Never silently switch to a billable fallback.
- T3 Code is a conceptual precedent for wrapping agent runtimes, not a dependency or a guarantee that its auth arrangements are suitable for openform. Review its licence and source before reusing code.
Illustrative internal Rust contract (not a provider API):
#[async_trait::async_trait]
pub trait AgentProvider: Send + Sync {
    async fn capabilities(&self) -> Result<Capabilities, ProviderError>;
    async fn account_status(&self) -> Result<AccountStatus, ProviderError>;
    async fn start(&self, request: SessionRequest) -> Result<SessionHandle, ProviderError>;
    async fn send(&self, session: &SessionId, input: AgentInput) -> Result<(), ProviderError>;
    async fn subscribe(&self, session: &SessionId) -> Result<EventStream, ProviderError>;
    async fn respond_to_approval(&self, request: ApprovalResponse) -> Result<(), ProviderError>;
    async fn cancel(&self, session: &SessionId) -> Result<(), ProviderError>;
    async fn resume(&self, session: &SessionId) -> Result<SessionHandle, ProviderError>;
}
6.3 Scheduler and collaboration
Use a DAG-based scheduler with explicit prerequisites, resource locks, budgets and policy checks. The planner proposes tasks; the Rust scheduler owns task state, execution, retries and cancellation. Agents cannot mark their own tasks verified without evidence. Task contract includes stable ID, description, requirement IDs, required inputs/revisions, outputs and schemas, dependencies, role/provider selection, permission scope, cost/time limits, acceptance criteria and verification commands. Store task attempts separately.

Independent tasks can run concurrently. Give write tasks separate Git worktrees or isolated staging directories, then review and merge proposed patches. Never allow simultaneous uncontrolled edits to the same working tree. Serialize migrations, builds that share outputs, physical device operations and other exclusive resources. Detect conflicts and ask a designated integration role or user to resolve; never overwrite user edits. Read-only agents can work against a consistent snapshot.

Handoffs are structured records: originating task, receiving role, relevant spec version, artifact references, constraints, decisions, unresolved questions and expected next output. Agents receive scoped context bundles rather than every transcript; use retrieval of local project files and summaries with source references. User can inspect and correct shared memory. Cross-provider data sharing is opt-in by project or task, since local orchestration can still transmit source files to cloud providers.

Retries use bounded attempts, exponential backoff for transient failures, no retry for rejected approvals or invalid credentials without user action. Preserve checkpoints, recover orphaned tasks on restart, detect rate limits and provide fair scheduling. Fallback models are explicit and may change cost/capability; request approval if policy requires. Pause stops launching new tasks; cancellation sends supported interrupt and terminates managed child process groups if needed, with clear consequences.

Task lifecycle: draft → ready → queued → running → awaiting approval / blocked / retryable → output submitted → verifying → accepted / failed / stale / cancelled. Separate agent runtime status from task state. On upstream revision change, calculate downstream impact and mark dependent artifacts/tests stale. Do not automatically rerun everything if the user has requested manual mode.
6.4 Skills, tools and plugins
Versioned skill manifests describe roles, instructions, supported project types, required tool capabilities, input/output schemas, example fixtures and licences. Import compatible Markdown agent skills through adapters, but do not assume every external skill format is interchangeable. Use project-level AGENTS.md or provider-specific instructions where supported. Skills are untrusted content; review requested permissions and pin versions before activation.

Tool registry supports local executables, structured adapters, optional MCP servers and artifact viewers. Each tool advertises schemas, versions, supported platforms, side effects, required permissions, timeout, expected output and verifier. Prefer explicit argument arrays over shell strings. Tools emit observable events and artifacts; a trusted execution layer validates output paths. Plugin manifests have API version, author, licence, hashes, capabilities and declared network/process/file scopes. External plugins disabled by default, no arbitrary JavaScript running in privileged UI. Community registry and signed distributions later; review provenance and licences.
7. Artifacts — the core abstraction
Artifacts are versioned, typed outputs with real editable source and one or more generated representations. Every artifact has identity, ownership, lineage, source mapping, dependencies, status and evidence. The agent conversation is secondary to this record. A product can be reconstructed from its files and manifests without proprietary storage.
Artifact type	Canonical source	Visual representation / actions
Product spec	Markdown + structured JSON	Editable requirement cards, decision history
Task graph	JSON	Interactive DAG, assignment and dependency controls
Software application	Git source + run manifest	Live app, routes, DOM selection, console
UI design	SVG/structured layout/design tokens	Inspectable canvas, variants and exports
Brand assets	SVG, raster source, token JSON	Logo/icon gallery, colour and typography inspector
CAD part/assembly	Parametric source + STEP	GLB mesh, selection, measurements, exploded view
Printable part	STL/3MF + source linkage	Mesh preview, dimensions, slicing handoff
Circuit schematic	KiCad source/netlist	Net/pin inspection, SVG preview
PCB	KiCad board	Layer viewer, 3D model, fabrication exports
Wiring diagram	Structured connections + source	Interactive breadboard/net graph
Firmware	Source, board config, build manifest	Code, pin view, logs, flash status
BOM	JSON/CSV	Costs, suppliers, filters, substitutions
Device protocol	JSON Schema / documented binary schema	Message explorer, live test console
Packaging	Parametric dieline SVG/source	Flat artwork, fold/3D preview
Manuals	Markdown + assets	Rendered document, assembly step viewer
Test report	Structured results + logs	Evidence dashboard and regression diff
Release	Manifest, checksums, generated files	Export checklist and package explorer
Generic artifact	File + MIME metadata	Safe preview or external editor handoff
Proposed artifact record:
{
  "schemaVersion": 1,
  "id": "artifact-enclosure",
  "revision": 3,
  "kind": "cad.assembly",
  "title": "Controller enclosure",
  "source": {"path": "mechanical/enclosure.py", "sha256": "<computed>"},
  "representations": [
    {"kind": "model/gltf-binary", "path": "mechanical/preview.glb"},
    {"kind": "model/step", "path": "mechanical/enclosure.step"}
  ],
  "dependencies": [{"id": "artifact-bom", "revision": 2}],
  "requirementIds": ["REQ-MECH-001"],
  "createdBy": {"agentId": "mechanical-01", "taskId": "task-42", "attempt": 1},
  "status": "generated",
  "verificationRefs": [],
  "units": "mm",
  "licence": "project-defined"
}
Use JSON Schema validation, project-relative paths, content hashes and stable IDs. Revisions are immutable records; current pointer changes on acceptance. Preview caches can be regenerated. Source changes invalidate cached representations; artifact edges use exact revision references. Selection mappings (DOM selectors, CAD feature IDs, component/net IDs, SVG element IDs) must be regenerated when necessary; never silently edit the wrong object after a revision change. Allow user pinning, annotation, side-by-side visual diffs, export, open in external editor, and manual acceptance/rejection. Show provenance and licence metadata for imported and generated content.

Artifact viewer SDK: register MIME/kind, capability flags, safe read-only rendering, selection events, inspection properties, commands for source edits, export options and compatibility version. Render untrusted files in isolated contexts; sanitize SVG/HTML, restrict external resources, parse large binary formats off UI thread, enforce size limits. Missing viewer falls back to safe metadata and external editor option.
8. Shared product model and persistence
Use human-readable, versioned JSON/YAML/Markdown as portable source of truth for project specification, requirements, components, interfaces, design tokens, CAD parameters, artifact manifests and release criteria. SQLite holds indexed local state, task/event history, UI preferences and caches; generated files live in project folder. Git tracks source and manifest changes. Avoid two independent authoritative copies of editable data: store revisions and reconcile indexes from manifests. Use SQLite transactions, WAL where suitable, backups and explicit migration steps.

Entities: Project, ProductRevision, Requirement, Decision, Assumption, Risk, Component, InventoryItem, InterfaceContract, DesignToken, AgentProfile, AgentSession, Task, TaskAttempt, Handoff, ArtifactRevision, ArtifactDependency, TestDefinition, TestResult, Approval, Event, Release, ToolProfile. Stable UUIDs; schema versions; timestamps UTC; explicit units/currency; source references and measurement provenance. Distinguish user-confirmed, manufacturer-sourced, agent-proposed and measured values.

Example shared constraint: display module has exact manufacturer/module ID, board width/height/depth, screen active area, mounting hole coordinates, connector location, supply voltage, logic levels, bus and driver. CAD reads physical dimensions; electronics reads supply/pins; firmware reads driver; packaging reads assembled dimensions. Changing a value triggers dependency traversal, impacted task proposals and stale tests. User approves meaningful specification changes. Support partial dependency graphs early and clearly flag unknown coverage.

Event envelope: event_id, sequence, timestamp, project_id, run_id, task_id, attempt_id, agent_id, provider_session_id, kind, payload, schema_version. Event types include task transitions, agent public message delta, tool start/end, file diff, artifact published, dependency invalidated, approval requested/resolved, test recorded, usage updated, error and heartbeat. Append durable state transitions; coalesce high-frequency display deltas. Idempotency keys, bounded channels, ordered per-session events, snapshots and reconnect replay prevent duplicated UI actions. Do not store hidden model reasoning or unnecessary sensitive raw provider data.
9. Technical architecture and full stack
9.1 Chosen direction
Rust-first native orchestration core; Tauri 2 desktop host; React/TypeScript visual frontend. Not 100% Rust UI: rich web-based visualization libraries and mature editors reduce development risk. Rust handles asynchronous I/O, process lifecycle, filesystem safety, persistence and scheduling; it does not speed up remote inference. Keep heavy CAD/simulation engines in worker processes with cancellation and resource limits. Revision 1.2: bundle the common tools in trimmed form and fetch large engines automatically on first use, with one clear consent.
```mermaid
flowchart TD
  UI[React + TypeScript studio] --> IPC[Tauri typed IPC]
  IPC --> CORE[Rust application core]
  CORE --> SCHED[Task scheduler and policy]
  CORE --> STATE[Product model / SQLite / Git]
  SCHED --> PROVIDERS[Provider adapter registry]
  PROVIDERS --> CODEX[Codex App Server]
  PROVIDERS --> CLAUDE[Claude CLI or SDK sidecar]
  PROVIDERS --> OTHER[Other supported runtimes]
  SCHED --> TOOLS[Tool execution and plugin registry]
  TOOLS --> CAD[CAD and geometry tools]
  TOOLS --> ECAD[KiCad and simulation]
  TOOLS --> BUILD[Compilers / firmware / tests]
  TOOLS --> DESIGN[Design and asset generators]
  TOOLS --> ART[Artifact store and verifier]
  STATE --> ART
  ART --> UI
  SCHED --> EVENTS[Durable event bus]
  EVENTS --> UI
```
Layer	Proposed stack	Notes
Desktop	Tauri 2	OS WebView; scoped capabilities; Rust commands
Core language	Stable Rust, Cargo workspace	Pin toolchain; lint with clippy/rustfmt
Async/runtime	Tokio, tokio-util	Cancellation tokens, bounded queues, process management
Data/protocol	serde, serde_json, JSON Schema; generated TS types	Explicit versioning, validate IPC inputs
Errors/logs	thiserror, anyhow at application boundaries, tracing	Redacted structured diagnostics
Database	SQLite via sqlx or rusqlite (choose one; proposed sqlx)	Migrations, transactions, backups
Filesystem	notify, tempfile, platform-safe path handling	Watcher debounce, atomic writes, no symlink escapes
Git	Git executable adapter initially	Worktrees, diff, patch, commit; no automatic pushing
Frontend	React, TypeScript, Vite, pnpm	Strict types, no secrets in JS
UI	Tailwind CSS, accessible primitives e.g. Radix, Lucide	Consistent design tokens and themes
State	Zustand + TanStack Query where useful	Rust remains execution source of truth
Agent graph	React Flow / XYFlow	Task DAG and real event-driven agent map
Docking	Dockview or equivalent	Validate keyboard accessibility
Editor/terminal	Monaco, xterm.js	PTY adapter with explicit user permission
3D	Three.js, React Three Fiber, glTF/GLB	Mesh selection, orbit, clipping, measurements
Geometry	CadQuery Python/OCP, OpenSCAD CLI, FreeCAD optional	Solid modelling and conversion outside webview
Electronics	KiCad CLI/editor, optional atopile/SKIDL	Pin supported versions; integrate actual ERC/DRC
Simulation	ngspice, supported Wokwi integration	Check model availability, licensing and service requirements
Firmware	PlatformIO, Arduino CLI, vendor tools	ESP32 and Arduino initially; adapters for other boards
Device access	Rust serialport/USB adapters, platform BLE APIs when needed	Explicit device permissions and selection
Graphics	SVG, Canvas, optional Konva, resvg/approved rasteriser	Editable source and asset exports
Packaging	Parametric SVG dielines, Three.js fold previews	Exact units; supplier profile validation
Web testing	Playwright, Vitest	Real app preview/tests in isolated context
Rust testing	cargo test, integration fixtures, property tests	Provider and tool contracts
CI	GitHub Actions Windows/macOS, Linux later	Reproducible builds and signed releases
Credentials	OS keychain/credential manager through audited library	No plaintext secrets in project data
Extension transport	Versioned JSON-RPC/stdio; optional MCP	Explicit capabilities and trust boundary
Exact library versions are intentionally not fixed here: select current compatible versions at implementation time, lock them in Cargo.lock and pnpm-lock.yaml, test supported combinations and record architecture decisions. Do not add every library upfront.
9.2 Repository organisation
openform/
  README.md
  LICENSE
  CONTRIBUTING.md
  SECURITY.md
  CODE_OF_CONDUCT.md
  AGENTS.md
  Cargo.toml
  rust-toolchain.toml
  pnpm-workspace.yaml
  apps/desktop/
    src/                     # React application
    src-tauri/               # Thin desktop bridge and capabilities
  crates/
    core/                    # Application use cases
    product-model/           # Domain types, requirements, dependencies
    persistence/             # SQLite, manifests, migrations
    agent-core/              # Provider traits and session abstraction
    provider-codex/          # Official protocol adapter
    provider-claude/         # Supported CLI/sidecar adapter
    scheduler/               # DAG, budgets, concurrency, retries
    event-bus/               # Event persistence and streaming
    process-manager/         # Child lifecycle, limits, logs
    policy/                  # Permission decisions and approvals
    workspace/               # Files, Git worktrees, change review
    artifacts/               # Registry, revisions, dependency invalidation
    tool-registry/           # Tool contracts, discovery and execution
    verification/            # Test results and release gates
    cli/                     # Headless developer/CI commands
  packages/
    protocol-types/          # Generated shared TypeScript types
    ui/                      # Design system
    viewer-3d/
    viewer-circuit/
    viewer-design/
    viewer-app/
    agent-graph/
    plugin-sdk/
  sidecars/
    claude-sdk/              # Optional TS bridge, if supported
    cad-worker/              # Python geometry worker
  integrations/
    kicad/
    platformio/
    arduino/
    openscad/
    simulation/
  schemas/
  skills/
  templates/
  examples/mac-controller/
  examples/software-product/
  fixtures/
  docs/architecture/
  docs/user-guide/
  .github/workflows/
Separate domain and orchestration crates from Tauri so future CLI, CI or hosted runner reuse the same core. Start with fewer crates and split when boundaries become meaningful. Use feature flags for optional integrations. Keep the plugin API stable and independent from internal implementation details.
9.3 Generated user project layout
my-product/
  README.md
  AGENTS.md
  .gitignore
  .openform/
    project.json
    requirements.json
    agents.json
    tasks.json
    artifacts/
    decisions/
    interfaces/
    tests/
  software/
  firmware/
  electronics/
  mechanical/
  design/
  branding/
  packaging/
  manufacturing/
  documentation/
  releases/
Create directories only for enabled disciplines. Local DB/cache/credentials outside Git; ignore temporary logs, binaries and generated previews where reproducible. Users choose whether large assets use Git LFS or separate storage; preserve licences and checksums.
9.4 IPC, runtime and performance
Typed IPC commands such as create/open project, list artifacts, start run, pause scheduling, cancel task, assign agent, respond to approval, apply change proposal, run check and export release. Commands validate project identity, paths, permissions and schema. Stream batched events to frontend with sequence cursors and backpressure. Never expose unrestricted shell execution through generic UI IPC. Render large artifacts lazily, virtualise logs, cache thumbnails/meshes by hash, use background worker pools for CPU-heavy jobs, and keep UI independent from slow model output. Establish measured startup/memory/frame-time baselines on representative Windows/macOS systems before making performance claims. Target responsive interactions even during concurrent builds; enforce configurable process and memory limits where OS permits.
10. Security, privacy and trust
Threat model includes untrusted generated code, malicious repositories and skills, prompt injection in datasheets/web content, compromised plugins, credential leakage, unsafe shell commands, path traversal/symlink races, arbitrary preview scripts, exposed localhost servers, unauthorized device operations and accidental cloud disclosure. Treat agent output as untrusted data, not authority.
- Default local workspace scope; use provider-native sandboxing where supported and OS isolation where feasible. A Git worktree is not a security sandbox. If strong isolation is unavailable, state that clearly and require informed user approval for execution.
- Per-role least privilege; read/write/execute/network/device capabilities; deny by default outside approved workspace. Scope permission to command, path, run or session; review and revoke. Native file permission checks must resist symlink/path escape. Run tools without admin rights.
- Approval UI shows exact command/operation, destination, data affected, cost if known, requesting agent and risk. Purchases, uploads, destructive edits, dependency installation, external publication and hardware flashing always get appropriate approval. Preserve provider approval semantics and enforce openform's own policies for its tools; do not bypass provider safeguards.
- Sandbox application previews separately from privileged app webview; no Tauri IPC bridge or secrets exposed to generated apps. Bind dev servers to loopback by default, use ephemeral ports, origin checks and isolated browser contexts; block uncontrolled network/navigation where feasible. Sanitize SVG and Markdown, use CSP, validate MIME and file size.
- Store secrets in OS vault or let provider own credentials. Redact tokens and environment variables in logs; never place credentials in Git, prompt context or exports. User can inspect what data goes to each provider. Local-first does not mean offline/private inference when cloud agents are selected.
- Telemetry opt-in, minimal and documented; crash reports redacted. Local project export/delete controls; no mandatory server. Signed updates and installers, checksums, dependency audits, SBOM, vulnerability disclosure policy and pinned tool downloads. Verify update signatures before applying; avoid silent plugin installation.
- Budget limits are best-effort when provider reporting is incomplete; stop scheduling at known limit and warn about in-flight work. No claims of guaranteed maximum billing if external usage cannot be controlled.
- Physical engineering safety: source ratings, validate power and voltage, review real measurements, require qualified review where necessary. Separate prototype status from commercial certification. Never invent certification, supplier quotes or pass results.
11. Cross-platform, accessibility and distribution
Primary targets Windows 11 (x64; ARM64 after validation) and currently supported macOS releases (Apple Silicon first, Intel when dependency support is verified). Linux is planned, not a launch blocker. Use a platform abstraction for process groups, PTY, path canonicalization, permissions, serial ports, file dialogs, keychain, shell quoting and executable discovery. Avoid relying on Bash in core workflows; invoke explicit argument arrays. Test paths with spaces, non-ASCII characters and Windows case-insensitivity. Platform-specific tooling is optional and visible in capability matrix. iOS/Xcode on Mac, Android SDK where installed, Windows native builds on supported hosts. Do not claim cross-compilation for all targets.

Ship native installers through Tauri bundling; macOS signing/notarisation and Windows signing may incur fees. Publish checksums and tested binaries, source builds and installation docs. Handle OS WebView differences (WebView2 vs WKWebView), GPU support, accessibility and DPI. CI matrix covers core, adapters, mock providers, representative UI flows and packaging smoke tests. First launch needs no extra downloads: the Uno demo works offline. Provide a tool doctor with reproducible diagnostics and uninstall instructions.

Accessibility: keyboard-operable canvases and agent graph alternatives, meaningful labels, focus management, scalable text, contrast, reduced motion, textual equivalents for visual tests, screen reader-friendly tables and non-colour status cues. Localisation-ready strings, explicit units and currency formatting.
12. Reference project: Context One Mac controller
Use the user's real scenario as the flagship demonstration, not a fabricated completed build. A compact, context-aware physical productivity controller with programmable buttons, OLED, optional rotary dial, native companion app and cohesive brand/packaging. Start USB-powered to avoid battery complexity. Reuse Elegoo UNO R3 Super Starter Kit buttons, wires and breadboard; candidate ESP32-S3 with pre-soldered headers and native USB, SSD1306 I2C OLED with confirmed 3.3 V logic compatibility, optional rotary encoder. Electronics budget approximately £13 before delivery; enclosure later or outsourced. Exact parts, cable, stock, pinout and dimensions must be verified before purchase. No drill, soldering iron or 3D printer assumed available. Do not buy a generic box without a practical mounting plan.
Desired product experience
- Physical buttons trigger user-configured shortcuts; dial controls volume or context-specific navigation; OLED shows profile and button labels. Device continues to work with basic defaults when companion app is unavailable.
- Companion app configures profiles, shortcuts, mappings, device state and active application detection where OS permissions allow; show permissions clearly. Start macOS; Windows equivalent later. Phone companion can configure via supported BLE or local network in a future variant; iOS cannot arbitrarily control every app/system function, so define supported capabilities explicitly.
- Native USB HID plus a suitable configuration channel (e.g. USB serial) after confirming board/stack compatibility; design a versioned message protocol with device identity, capability negotiation, config update acknowledgement and reconnect behavior. No automatic execution of arbitrary shell commands by default; require user-defined and approved actions.
- Mechanical design: compact replaceable faceplate, access to USB, PCB/breadboard mounting plan, replaceable controls and standard fasteners. Use measured components to generate a CAD shell; initially cardboard/open prototype, later outsource printing. No claims that a generated model fits until validated.
- Brand: minimalist identity, matching app icon, product render, landing page, packaging dieline and quick-start manual. Packaging is a design demonstration until prototype dimensions and supplier requirements are known.
Demonstration workflow and acceptance criteria
1. Architect records budget, owned parts, platform, desired controls, no-tools constraint; sourcing produces exact candidate BOM and compatibility questions.
2. Electronics agent creates verified pin mapping and wiring plan; firmware agent compiles baseline HID firmware; software agent creates working configuration app with mock device transport for initial testing; brand agent generates editable identity in parallel.
3. User confirms physical part measurements and board; mechanical agent builds CAD and exports STEP/STL/GLB with measured inputs; package agent creates dimension-linked dieline; QA records fit checks and limitations.
4. User views real app, 3D model, schematic, BOM and agent activities side by side; selects display and requests size change; app marks impacted CAD, firmware and packaging outputs stale, proposes updated tasks.
5. User assembles low-voltage prototype, manually confirms button operation, attaches evidence. Release panel exports source, build instructions, app assets, CAD, wiring, BOM and prototype test report. Physical fit and fabrication remain pending unless actually completed.
Second reference project: software-only habit/productivity app with functioning web frontend/backend, design system, icons/cover art, accessibility checks, responsive previews, landing page and release bundle; proves hardware tools are optional.
13. Acceptance criteria for the full platform
- New and imported projects open offline without a openform account; all portable source and manifests readable outside openform.
- User can connect a supported provider without openform handling consumer OAuth tokens, select provider/model per role, and observe actual runtime events. Unsupported capabilities are clearly disabled.
- Multiple agents run independent tasks concurrently without write conflicts; dependencies and handoffs visible; cancellation, recovery and approval flows tested.
- User can create software-only, hardware-only and hybrid projects and see only relevant workspaces.
- Artifact creation and revision appear in real time, with provenance, source link, viewer, comparison and export. Changing upstream source invalidates dependent previews/results correctly.
- Software preview is actually runnable, CAD preview linked to editable parametric source, circuit viewer linked to actual schematic/netlist, branding and packaging editable/exportable. No mock screenshot represented as executable artifact.
- Test results reproducible with logs and revision hashes; physical/manual checks remain explicitly pending until observed; release gates cannot silently ignore critical blockers.
- User can export a complete project and prototype/release bundle with no proprietary lock-in and without leaking credentials.
- Windows and macOS CI and installation smoke tests pass for supported versions; optional tool failures are isolated and actionable.
- Threat model tested: malicious preview cannot reach privileged IPC, path escapes denied, rejected approval not executed, secret redaction tested, no auto-purchase/upload/flash.
- Reference projects have documented setup, fixtures, known limits and a reproducible walkthrough. Performance and accessibility measured, not asserted.
- The twin runs a reference project's firmware, moves its 3D parts, and reports a deliberately introduced clash; after a fix the clash no longer occurs.
- An imported CAD assembly and a user-supplied skill can be used in a project without converting the user's source files.
- A new user can run a demo product before connecting an account.
- A personal project can be completed without enabling packaging, branding or manufacturing.

14. Open-source strategy and future monetisation
Start with the complete local application, core engine, artifact schemas, viewers, skills and reference projects open source. Proposed licence Apache-2.0 (explicit patent provisions and permissive adoption); MIT is an alternative, AGPL if reciprocal network-use terms better suit goals. This is a decision to confirm, not legal advice. Review dependency and asset licences, provider SDK terms, trademarks and contribution policy. Use SPDX identifiers, third-party notices, DCO or agreed contribution policy, public roadmap, issue templates, security policy and clear governance. Do not assume you can later relicense third-party contributions without appropriate rights; already released versions remain available under their original terms.

Potential paid services: optional managed cloud workspace and agent execution through approved commercial auth/billing, collaboration, remote CAD/simulation compute, verified component libraries, enterprise controls/support, manufacturing coordination and marketplace services. Keep local core functional without payment. Avoid resale of subscription access or unapproved credentials. Validate willingness to pay before hosting expensive infrastructure. No mandatory telemetry or cloud account. Business differentiation should be tested engineering integrations, artifact protocol, verification datasets, community and excellent UX, not secret prompts.

Success measures (opt-in or local): time to first useful artifact, reproducible build success, successful cross-artifact changes, number of completed real reference builds, setup friction, regression rate, contributor retention, user-reported value. Stars alone are not revenue or validation. Conduct interviews and observe beginners building actual products.
15. Implementation sequence — full vision remains in scope
Phase	Deliverables and exit gate
0. Architecture spikes	Prototype official Codex connection, supported Claude connection, Tauri streaming, isolated previews, CAD export/viewer. Record actual OS/auth/tool constraints.
1. Foundation	Cross-platform shell, projects, schemas, SQLite, Rust event bus, provider adapter, approvals, single live session and source editing. Mock provider for deterministic testing.
2. Visual multi-agent	DAG scheduler, role/model picker, worktrees, agent map/timeline, live logs, handoffs, pause/cancel/recovery and conflict review.
3. Artifact platform	Registry/revisions/dependencies, source selection, viewer SDK, image/SVG/Markdown/code/GLB/live web viewers, export and staleness.
4. Software and branding	Working app generation/run/test workflow, design tokens, icon assets, landing/store kit, accessibility. Ship software-only reference project.
5. CAD and mechanical	Parametric generation, geometry worker, exact measurements, assembly and export, fit checks, outsourced printing handoff.
6. Electronics and firmware	Component library, BOM, wiring, KiCad adapters, ERC/DRC, firmware compile/serial/approved flash, device transport.
7. Hybrid product	Shared interface contracts, real Mac controller reference, companion app, device test evidence, cross-discipline invalidation.
8. Packaging and manufacturing	Editable dielines, assembled preview, supplier exports, assembly guide, quote handoff and packaging verification.
9. Extensibility and release	Plugin SDK stability, test lab completeness, accessibility, cross-platform signing/distribution, docs, security review, community governance.
10. Optional services	Only after demand: managed cloud, collaboration, remote compute, verified libraries, supplier integration.
Phases can overlap when contracts are stable. Do not build every viewer and provider simultaneously before proving the event and artifact model. Each phase should have runnable deliverables and tests. No artificial deadline implied.
16. Risks and open decisions
Risk / unresolved decision	Mitigation
Provider subscription terms change	Official adapters, auth capability checks, user-owned API fallback, review before release
Scope too broad for solo maintainer	Strong modular boundaries, open-source contributions, phased integration, external tools
Agents make plausible but wrong designs	Evidence-based checks, source-backed part data, human approvals and real measurements
Parallel agents corrupt files	Isolated worktrees, immutable inputs, resource locks and reviewed merges
Generated apps attack host	Isolated unprivileged preview and least privilege; test threat boundaries
CAD or electronics tools unavailable on OS	Tool doctor, version matrix, external editor fallbacks, optional workers
STEP/CAD semantic selection complex	Stable feature IDs, explicit source mappings, geometry kernel, fail safely
Tool licensing and bundling constraints	Audit redistribution rights, prefer user-installed tools where needed
Agent usage unpredictable	Concurrency limits, explicit budgets, provider-reported usage, no silent paid fallback
No actual demand	Reference builds, usability sessions, public feedback before costly cloud expansion
Brand name collision	Trademark/domain research before final naming
Commercial hardware obligations	External qualified review; no unverified certification claims
Different model quality per discipline	Role-level evaluation fixtures and user-selectable providers, not hard-coded rankings
Decisions still to make: final product name and licence, exact supported provider auth paths, earliest OS version and signing budget, which CAD kernel/adapter to ship, whether to bundle Node/Python workers or require installed runtimes, plugin distribution trust model, default concurrency and data retention, supported firmware boards, precise BOM supplier adapters, and release gate policies. Treat these as ADRs to resolve with implementation evidence.
17. Instructions for an implementation agent
This document is the product vision and requirements baseline. Do not treat it as a request to generate a fake full application in one turn. Begin by reading the repository, checking existing work, identifying constraints and creating architecture decision records. Produce a dependency-aware implementation plan covering the entire scope; deliver functioning increments with tests, preserving long-term architecture. Keep UI honest: no fake active agents, no fake test passes, no placeholder rendered image labelled as generated CAD, no invented provider compatibility. Use official provider protocols and tool documentation; record versions and limitations. Ask for approval for external costs, credentials, installs or destructive actions; never store secrets in source. Keep the open-source local-first commitment and artifact-first visual workflow central. At the end of each implementation increment, report changed files, actual checks run, results, known gaps and next dependencies. Update this blueprint only with explicit decisions and revision history.

Suggested first engineering spike: Tauri + Rust core on macOS and Windows; mock event stream plus official Codex adapter; actual streamed tool/approval events; SQLite persistence; agent graph with two mock independent tasks; artifact viewer for an actual SVG and GLB generated from source. Demonstrate restart recovery, cancellation and no secret leakage. Then extend to second provider and real parallel worktrees. This is the foundation, not the final product.
18. References and verification notes
Provider and tool interfaces are evolving. Selected official references consulted for this blueprint on 27 December 2026; no integration was installed or tested in preparing this document. Recheck before implementation and distribution.
- Codex App Server documentation — protocol, authentication, sessions and events.
- OpenAI: Unlocking the Codex harness — app-server architecture and local process integration.
- Codex approvals and security — provider security model.
- Claude Help Center: Agent SDK with your Claude plan — changing usage/billing arrangements; verify third-party auth permission separately.
- Claude API documentation — API-based authentication options.
- Tauri 2 — desktop architecture and capabilities; see also v2 migration/security configuration.
- KiCad CLI documentation — actual automation and exports; master docs may differ from released versions.
Additional proposed tool resources (not independently integration-tested): Rust, Tokio, React, Three.js, CadQuery, OpenSCAD, FreeCAD, PlatformIO, Wokwi, Playwright, T3 Code. These are suggested integrations, not endorsements or verified interoperability claims.
Product north star: A person with an idea, a computer and limited resources can see, understand, direct and verify the process of turning that idea into a real product. Agents do the work alongside them; artifacts make it tangible; source and evidence remain theirs.
