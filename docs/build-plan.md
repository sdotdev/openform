# openform build plan

27 December 2026. The living copy is the project's Claude Doc; this is the version agents work from.

One lead and 17 specialist agents build openform in seven phases, with a design phase running beside them. Each phase ends in something you can run, and no phase closes on an agent’s word alone. Phase 0 is finished, and phases 1 and 2 are being built.

## What is decided and what needs you

The plan settles these:

- **UI library:** shadcn/ui on Base UI, with Tailwind.
- **AI connections:** one shared protocol (ACP) for Claude, Gemini, Grok, OpenCode and the rest, plus a direct Codex connection for ChatGPT.
- **Desktop:** Tauri with a Rust core, as your documents chose. Phase 0 [measured it and chose it](decisions/0001-desktop-shell.md).
- **First proof of the idea:** a desk arm whose firmware moves its 3D parts, hits its own lid, and gets fixed by agents.
- **One install:** common tools ship inside openform, and large engines arrive automatically when a project first needs them. Users never install KiCad or a compiler themselves.
- **Ready-made boards only in version 1** (the owner, 29 December): Arduino and Elegoo boards with wired modules. openform builds for the Uno and the ESP32-S3 today.
- **Custom circuit boards: wanted, after version 1** (the owner, 29 December). So version 1 has no board layout and ships or hosts no KiCad, and the rows below about circuit boards and KiCad wait. When it is built, use the KiCad the person already has before hosting one.

These need you:

- [x] Say go, and allow the lead to merge work into the main branch once it passes tests and review. Given on 27 December 2026.
- [x] Allow the lead to continue with its recommended look if you have not replied. Given on 27 December 2026. You can change it later.
- [x] Confirm the Apache-2.0 licence. Given on 27 December 2026. It also matters for ChatGPT sign-in, which OpenAI currently opens to open-source projects.
- [ ] Pick the AI accounts for live tests in Phase 2. Sign-ins happen on your Windows laptop, with you there.
- [ ] Optional: add test keys with a low spending cap for OpenAI, Gemini and xAI as network secrets in the project’s environment settings, never in chat. Agents can then test those three while you are away. Claude is best tested on your laptop.
- [ ] Later: an Arduino Uno, a servo and a USB cable for the real board tests, and signing accounts before release.

The plan can go a long way without you, but not to a finished 1.0. Live sign-ins, a real board, paid signing accounts and outside testers all need a person.

## AI connections

Every provider you named has a supported way in, but the rules on using a paid plan differ. openform runs each maker’s own program on the user’s computer and never reads or stores their login tokens. All five work with each maker's real program and a scripted model ([decision 0011](decisions/0011-agent-connections.md)), and OpenCode with a real free one. The other four still need a [run with a real account](findings/2.1.md).

| AI | How openform connects | Using a paid plan | API key | Watch out for |
| --- | --- | --- | --- | --- |
| ChatGPT | [Codex app-server](https://developers.openai.com/codex/app-server.md) | Yes, through [Sign in with ChatGPT](https://developers.openai.com/cookbook/articles/sign-in-with-chatgpt), for Plus and Pro | Yes | Open to open-source and local personal projects now. A paid openform would need OpenAI’s agreement. |
| Claude | The user’s own unmodified Claude Code | Yes, if they sign in inside Claude Code itself | Yes | openform [may not offer a Claude login or route plan credentials](https://code.claude.com/docs/en/legal-and-compliance.md). The API key is the safest path. |
| Gemini | Google’s official antigravity-acp program | Yes, for [one person’s interactive development](https://discuss.ai.google.dev/t/conflicting-guidance-on-using-t3-code-with-personal-google-ai-subscriptions/197131) | Yes | Google's [terms](https://antigravity.google/terms), as read on 27 December 2026, allow running the unmodified program from another app and without a screen. A user [still reported a ban on 1 December](https://discuss.ai.google.dev/t/tos-clarification-is-human-supervised-codex-to-antigravity-acp-delegation-permitted/200697/13), and the risk is to the user's own Google account. So a crew run starts with an API key, and uses a personal plan only after the user turns that on, on a screen that says this. |
| Grok | [Grok Build over ACP](https://docs.grok.com/build/cli/headless-scripting) | Sign-in works in the browser | Yes | xAI [supports its plan inside OpenCode](https://x.ai/news/grok-opencode). We found no written rule for other apps. |
| OpenCode | [OpenCode over ACP](https://opencode.ai/docs/acp/) | Uses whatever the user connected in OpenCode | Yes | Also our route to local models. |
| More | The [ACP registry](https://github.com/agentclientprotocol/registry) | Depends on the maker | Depends | Cursor, GitHub Copilot, Mistral Vibe, Kimi, Qwen, Goose, Kiro and others are listed. |

A connection counts as working only when it passes all of these on a real account: find the program, show who is signed in, start, stream a reply, show a tool being used, approve, refuse, stop, resume, pick a model, and recover from a usage limit. Where a provider lacks one, the app shows it as unavailable.

**Choosing the model for a job.** Each role has a preferred model and an approved fallback. The router looks at the job type, then at usage limits where the provider reports them. Codex [reports its limits](https://developers.openai.com/codex/app-server.md); the others are shown as unknown until we confirm they do. openform never switches to a paid key without asking.

[T3 Code](https://github.com/pingdotgg/t3code) already drives most of these agents and is MIT licensed, so we can study it and reuse parts with credit.

## UI library and look

Use **shadcn/ui on Base UI**. The code is copied into our repository, so we can restyle every part and never fight a vendor’s theme. Base UI became [its default in July 2026](https://ui.shadcn.com/docs/changelog), and in October it added parts made for agent apps: step-by-step traces, code and diff blocks, tool approvals, plans and subagents.

| Need | Library | Licence |
| --- | --- | --- |
| Buttons, menus, forms, dialogs, agent chat | shadcn/ui on Base UI, Tailwind 4 | MIT |
| Dockable panels | Dockview | MIT |
| Agent map and task graph | React Flow | MIT |
| 3D view | Three.js with React Three Fiber | MIT |
| Code and terminal | Monaco and xterm.js | MIT |
| Movement | Motion | MIT |
| Icons | Lucide | ISC |
| Agent characters and cursors | Our own | Ours |

**Look:** calm and dark by default like T3 Code, with a matching light theme. Colour belongs to the agents and to status, so the crew stands out and the workspace stays quiet. Characters move only when an agent really does something. The product views look like a technical drawing that runs ([Phase D](briefs/design-audit.md)).

### References to work from

| Screen | Reference | What to take |
| --- | --- | --- |
| Main workspace | [Tines](https://mobbin.com/screens/127a090b-a8da-4a9f-8778-7103ed754326) | Conversation on the left; code, live result and workflow together on the right |
| Changes made by an agent | [Figma](https://mobbin.com/screens/1e12dd2c-131e-4a89-831a-eccdbde30212) | A short list of edited files with line counts beside the conversation |
| Accept or reject | [Evernote](https://mobbin.com/screens/a21943fe-e301-4c9a-a5bb-7518e8bfc1f5) | Decide on each change where it sits, or all at once |
| Asking permission | [AI Tool Approval](https://21st.dev/@kokonutd/components/ai-tool-approval) | The exact command, a reason, Deny and Allow |
| AI accounts | [hilos](https://mobbin.com/screens/2d6de908-d457-468c-bc73-e16ab2abc0c6) | One row per connection with one clear button |
| API key entry | [n8n](https://mobbin.com/screens/7326ce32-4c44-40aa-9048-a9dd10dbf950) | Key, address and help in a single dialog |
| First launch | [Jitter](https://mobbin.com/screens/6a19fc44-f49d-4085-9400-9a81325e738a) | Three large choices: start fresh, import, try a demo |
| Dark canvas | [FLORA](https://mobbin.com/screens/b5fa9982-b9db-4acd-b51e-d25b591fcd18) | Floating tools around one large object |

Mobbin returned no real CAD or circuit screens. The design work for the twin will use Onshape, Fusion and Wokwi as references instead.

## What the app is built from

The Rust core owns the truth: files, tasks, permissions and events. The screen only shows it. The core does not depend on Tauri, so we can swap the desktop shell without losing the engine.

| Part | Choice | Why, and what could change it |
| --- | --- | --- |
| Desktop shell | Tauri 2 | Small and Rust-based. macOS uses Apple’s web engine, so 3D speed must be measured there. Fallback: Electron around the same core. |
| Saved data | Plain project files plus SQLite | The project opens without openform. SQLite holds history and indexes. |
| Arduino Uno simulation | avr8js | MIT and active. It covers the chip only, so we write the servo, button, screen and motor models. |
| ESP32-S3 simulation | [esp32sim](https://github.com/Xorlev/esp32sim), on trial | MIT, written in Rust, and says it boots real S3 firmware. Its readme does not mention acting as a USB keyboard, which your Mac controller needs. |
| Physics and clashes | Rapier for motion, Manifold for exact overlap | Both Apache-2.0. |
| CAD | replicad, on trial | Editable parametric parts without asking users to install Python. CadQuery stays as an optional extra. **28 December:** the owner asks for a widely used scripting language beside it, build123d or OpenSCAD (2.17). |
| Circuit boards | tscircuit inside the app, with a hidden KiCad engine for final checks | Design works at once, and KiCad’s own checks run before anything goes to a factory. Files stay in KiCad format, so users can leave. |
| Firmware builds | Compilers supplied by openform, run as separate programs | The Uno compiler ships in the app. The GPL tools stay separate from openform’s own code. |
| App previews | A separate locked-down window | Generated apps cannot reach openform’s own controls. |

Velxio’s code is AGPL, so no agent may copy from it.

## Everything inside the app

A user installs openform once and never runs another installer. Common tools ship inside it. Large specialist engines arrive by themselves the first time a project needs them, after one prompt showing the name, size and licence, then a progress bar.

Putting literally everything in the first download would break the size goal. KiCad’s Windows installer alone is 876 MB, and the ESP32 toolchain adds about 420 MB of downloads. Trimmed, they are 44 MB and 94 MB.

| Tool | How it arrives | Measured download | Notes |
| --- | --- | --- | --- |
| Uno simulator, 3D and physics | In the app | Under 1 MB for the simulator | Works offline from the first launch |
| CAD engine | In the app | 7 MB | 22 MB on disk |
| Shapes from build123d scripts | In the app | 25 MB | 33 MB on disk. Python in WebAssembly, sealed, without network ([0041](decisions/0041-shapes-by-a-script.md)) |
| Arduino Uno compiler | In the app | 16 MB | About 58 MB on disk; Arduino Uno only for now |
| Circuit and board design | In the app | 6 MB | tscircuit: layout, routing, checks and KiCad export. MIT |
| Git features | In the app | Part of the core | Users do not need Git installed |
| KiCad engine | Automatic, first board project | 44 MB trimmed, 168 MB on disk (Windows) | Runs hidden, for final checks and factory files. No 3D model library. |
| ESP32-S3 tools | Automatic, first ESP32 project | 94 MB trimmed, 355 MB on disk (Windows) | Only the S3 parts, not the full 2.3 GB set |
| Web app tools | Automatic, first software project | About 30 MB, 121 to 168 MB on disk | Node and a package manager, private to openform |
| AI programs | One click on Connect | OpenCode 125 MB, Antigravity 108 MB | Only the AIs the user picks. An existing install is reused. |

[Trial 0.7](findings/0.7.md) built seven Uno sketches with the trimmed compiler on Windows, Intel macOS and Linux, and the firmware was identical to Arduino's own. Our Apple silicon build behaves the same in the simulator. The trimmed KiCad and ESP32-S3 sizes depend on openform hosting those engines, which waits for the owner. Trimming them on a user's computer doesn't work yet.

**Limits that no design can remove:**

- Each person signs in to their own AI accounts.
- Claude Code is fetched from Anthropic when the user clicks Connect. Shipping it preinstalled [requires Anthropic’s commercial terms](https://code.claude.com/docs/en/legal-and-compliance.md).
- Building iPhone apps still needs Apple’s Xcode on a Mac.
- KiCad and the compilers use GPL licences. They run as separate programs, with their licences and source links included.

### Disk and memory limits

These are targets. Every build measures them, and a change that breaks one cannot merge without the lead’s written reason.

| Measure | Limit |
| --- | --- |
| First download | 150 MB |
| Installed, before extra engines | 400 MB |
| Memory when idle | 350 MB |
| Memory running the desk arm demo | 700 MB |
| Processor use when idle | Under 1% |
| Temporary files | 1 GB, oldest cleared first |

How the app stays inside them:

- An engine starts when needed and stops after two idle minutes.
- Only the visible 3D view renders. Hidden panels pause.
- The code editor, CAD engine and board tools load when first opened.
- Three AI agents run at once by default. New ones wait when the computer is short of memory.
- A storage screen shows what each engine uses and removes it in one click.
- Engines are shared between projects, never copied into each one.

AI programs are made by other companies and use their own memory. openform shows that separately and limits how many run.

## Real materials

Every part has a material, and the material changes what openform calculates. The library covers construction materials (steel, aluminium, timber, plywood, concrete, brick, glass, acrylic), engineering plastics, rubber, fasteners and 3D printing filament and resin.

- **Each material records:** density, stiffness, strength, stretch before breaking, friction, thermal expansion, the temperature where it softens, and direction where it matters, such as wood grain or print layers. Finish and typical forms, such as sheet sizes, are included.
- **Every number has a source, a date, a unit and a range.** A brand's own datasheet beats a generic value, and a user's measurement beats both. A missing number is shown as unknown, never filled in with a guess.
- **3D prints are not solid blocks.** Weight comes from walls, top and bottom layers, infill, supports and filament density. Once the part is sliced, the slicer's figure replaces the estimate. Strength across layers is treated as weaker than along them.
- **Whole products add up.** Bought parts such as motors, batteries and screws carry their own measured or datasheet mass, so total weight, centre of gravity and moment of inertia are real.
- **The twin uses it.** Gravity, friction and inertia come from the materials. A servo whose torque is too small stalls or slows, and the app says why.
- **Agents use it.** They compare materials on weight, strength, heat, cost and how the part will be made, and changing a material marks weight, motion, cost and packaging checks as out of date.
- **Users can add their own,** weigh a real part to correct it, or import a datasheet and confirm each value.

Strength results are estimates that help a design along. openform labels them so, and never presents them as approval for a building, a vehicle or anything where failure could hurt someone.

Material data comes only from sources whose licence allows reuse, and each source is credited. Community filament databases and FreeCAD's material library are candidates, once their licences are confirmed.

## The agent team

*Diagram: Builders never approve their own work (build team · 1 lead, 12 builders, 5 checkers)*

Lead · Writes the briefs, owns shared contracts, · sets merge order, reports to you\
Engine · Foundation · AI connections · Crew engine\
Physical product · Living twin · CAD · Electronics and firmware\
Experience · Design lead · App shell · Crew visuals · Software studio · Product and brand studio · Onboarding and demos\
Independent checks before anything merges · Code review · Design review · Testing · Security · Release and docs

Opus 5.6 takes work where a mistake spreads: contracts, simulation, permissions and reviews. Sonnet 5.6 takes work with a clear brief and a clear test. If Sonnet fails the same check twice, the job moves to Opus.

| Agent | Model | What it does | What it hands over |
| --- | --- | --- | --- |
| Lead | Opus | Plans, briefs, contracts, merge order, your decisions | A runnable build and a short report per phase |
| Foundation | Opus | Project files, database, event history, automated checks | The core every other agent builds on |
| AI connections | Opus, then Sonnet | Codex and ACP links, sign-in status, approvals, usage | One working connection per provider, with test recordings |
| Crew engine | Opus | Task graph, roles, model choice, separate work copies, handoffs, user skills | Several agents working at once without clashes |
| Living twin | Opus | Chip simulation, part models, link from pin to moving 3D part | Firmware that moves the product and reports faults |
| CAD | Opus | Import, editable parts, measuring, fit checks, exports | STEP, STL, 3MF and GLB files checked for size |
| Electronics and firmware | Sonnet | Parts, wiring, board design, builds, serial monitor, approved flashing | A wiring plan and firmware that match each other |
| App shell | Sonnet | Design system, panels, command palette, settings, themes | Every screen’s frame, in light and dark |
| Crew visuals | Opus | Characters, cursors, pointing, drawing on parts, agent map | Movement driven only by real events |
| Software studio | Sonnet | Live preview, editor, terminal, click-to-change | A real app built, run and tested inside openform |
| Product and brand studio | Sonnet | Requirements, research, brand, packaging, sourcing, launch files | Editable sources, all optional |
| Onboarding and demos | Sonnet | First launch, automatic setup, demo products, learning mode | A demo that runs before any account is connected |
| Design lead | Opus | The design phase: audit, drawing language, movement and plain words on every screen | An audit with pictures, shared design rules, and screens that follow them |
| Code reviewer | Opus | Reads each change fresh, against the brief | Pass, or a list of defects with proof |
| Design reviewer | Opus | Compares real screenshots with the references and accessibility rules | Pass, or marked-up screenshots |
| Test engineer | Sonnet | Test tools, sample projects, whole-app tests, repeat failures | A test report for each build |
| Security reviewer | Opus | Attacks previews, file access, skills and approvals | Findings, with blockers marked |
| Release and docs | Sonnet | Installers, trimmed engines, size limits, updates, licences, user guide | Installable builds for each system |

These agents build openform. They are separate from the crew that users will see inside it, though both follow the same pattern of lead, specialists and independent checks.

### Helpers under each agent

Every agent may bring in helpers. The agent stays responsible for the result and checks what its helpers return.

| Who | Helpers at once | Good uses |
| --- | --- | --- |
| Sonnet builders | Up to 3, all Sonnet | Separate screens or part models, writing tests, checking documentation |
| Opus builders | Up to 2, usually Sonnet | Research, test data, repetitive changes. None is fine. |
| Reviewers | Up to 2 | A second opinion on risky changes, or attacking one part each |

- Helpers get a narrow job, the files they may touch, and a test that proves it is done.
- Two helpers never edit the same file.
- When a job is large enough for its own branch and review, the agent asks the lead to open a new thread for it. Those threads count towards the five builders.
- Helpers do not start more helpers.

### Working inside your usage limits

- Sonnet does most of the volume. Opus is kept for contracts, simulation, security and reviews.
- Work runs widest just after a limit resets. When usage gets tight, helpers stop first, then new packages wait. Reviews and fixes finish before anything new starts.
- Agents save to GitHub after every working step, so a limit pauses work instead of losing it.
- The lead sets a reminder for the reset time and restarts what was paused.
- The lead never turns on paid extra usage. That setting is yours.

### Working while you are away

Once you say go, the lead keeps starting the next package until the plan is finished or only your items remain.

1. The lead checks on every agent as it reports, and at regular intervals if one goes quiet.
2. If a choice can be undone, the lead takes the recommended option, writes it down, and carries on.
3. If a choice needs you, the lead asks once and moves other work forward.
4. A stuck agent gets two more tries with fresh evidence. Then the lead changes the approach.
5. You get one short message per finished phase, plus anything only you can do.

Nothing is bought, released to the public or sent to anyone without you.

## How the agents stay in step

Agents share contracts, not conversations. A contract is the exact shape of the data one part gives another, such as an event, an artifact or a pin-to-joint link.

1. The lead writes a brief: goal, files the agent owns, contracts it uses, tests to pass, and what is out of scope.
2. The agent works on its own branch and opens a pull request with the commands it ran, their output, and screenshots for anything visible.
3. Automated checks run on Windows, macOS and Linux.
4. A reviewer that did not write the code checks it. Visible work also goes to the design reviewer. Anything touching permissions, previews or credentials goes to security.
5. The lead merges in dependency order, then runs the whole-app tests on the merged result.

House rules:

- **One owner per folder.** Another agent asks for a change instead of making it.
- **Contracts change only through the lead.** Every agent that depends on one is told in the same step.
- **One design system.** No agent invents a colour, spacing or component outside it.
- **Look it up, do not guess.** Before an agent builds something, it looks at how one good product or open project does the same, and reads the current official documents. What failed twice is searched for before a third try. Each pull request says what was looked at and what was taken, with licences kept.
- **Short sessions.** An agent that has run long hands over in writing and stops, and a fresh one goes on. Nobody carries more context than the work needs.
- **Small pull requests, one owner for each folder.** Reviews are the bottleneck, so what waits for a review stays small.
- **Written decisions.** Each lasting choice gets a short record in the repository, so a new agent starts with the same facts.
- **Honest status.** Nothing fake is shown as working. Sample data and replays are labelled.
- **You are asked only for real decisions:** spending, accounts, publishing, direction, and anything that cannot be undone.

## Build phases

*Diagram: The idea is proven at phase 3, before the wider studios are built (build order · 7 phases and the gate that closes each)*

Phase\
It closes when\
0\. Prove the risky parts · Small experiments, look and feel · Each risk has a measured yes or no, · and you approve the look\
1\. Foundation · Core, shell, automated checks · It installs, saves a project, and recovers · after a forced quit on all three systems\
2\. Twin and AI, side by side · Uno twin, five connections, crew · Firmware moves the arm, and live · accounts pass the connection checks\
3\. The full loop, once · CAD import, clash, fix, demo · Agents find and fix a real clash in the · desk arm, and you try it yourself\
4\. All the studios · Software, boards, CAD, brand, packaging · Each studio makes a file that opens · correctly in another program\
5\. Two whole products · Mac controller and a habit app · Both go from idea to export, and the · real board is compared with its twin\
6\. Release · Security, speed, signing, beta · Signed installers update themselves, · with no open release blockers

Phases 0 to 6 are an order, not a calendar. Phase 0 will give the first real evidence of pace, and the lead will add dates after it.

### Phase D: look, feel and motion, at any time

A full audit of the interface, the experience and the animation, asked for by the owner. It sits outside the order above: it can run alongside any phase and repeats after one adds screens. Release needs one full pass. The look is a technical drawing that runs, in dark mode, with a matching light theme. The [brief](briefs/design-audit.md) has the direction, the rules and packages D.1 to D.5.

**On 28 December the owner gave a complete new design, [the handoff](openform-ui-handoff/), to be followed exactly.** It takes the place of the look above: calm surfaces, one accent (dark blue since the owner tried the app on 28 December, no longer orange), pills and cards, the chat on the left and the views as tabs. Everything on the screen comes from component libraries (shadcn on Base UI, KokonutUI, assistant-ui), not from parts of our own. That is package D.6, in five steps, each merged as it is ready: foundation, shell, home, chat, views. No feature, warning or permission check goes with the old look without the owner's yes.

## Work packages

Each row is one brief for one agent. Together they cover every workspace in the vision document.

**One product, not a set of studios.** Packages 2.9 to 2.20 come before any further studio. A package is done only when a user can reach it in the app, an agent in the chat can see and use what it adds, and it leads the user to the next step.

**Every phase ends with an audit,** by a thread that built none of it. It uses the app as a newcomer would, reads the code, and compares both with what the owner asked for. What it finds goes into this plan, and the phase counts as done only when the audit finds it fully there (package A of each phase after the trials). Smaller pieces get a quick look after they are merged, which holds up nothing.

**Kinds of project (3.6), from the owner on 29 December:** a project can be software, hardware, or both, and in some the two talk to each other, such as an app and the board it controls. Only a project of software alone hides anything. A mixed one keeps every tab and is never marked as software only, even before it has its first part. Today openform shows what a board or the twin writes to serial. Nothing connects the app in the preview to either, or tests that the two understand each other.

**The order from here:** D.7 first among the screens, 2.9 to 2.20 beside it, and 4.6 as the owner asked for it on 28 December. Then what a real board needs (flashing in 4.3, the build guide in 4.7, readings beside the twin in 5.3), then 3.3 and 3.6 to 3.8, and then the other studios.

| ID | Package | Agent | Done when |
| --- | --- | --- | --- |
| 0.1 | Tauri trial on three systems | Foundation | A 3D scene and a fast event stream are measured on Windows, macOS and Linux |
| 0.2 | Codex and one ACP agent | AI connections | A real reply, tool use, refusal and stop are recorded |
| 0.3 | Uno twin trial | Living twin | Compiled firmware turns a simulated servo and a 3D part |
| 0.4 | ESP32-S3 trial | Living twin | Screen, buttons and USB support are each marked yes or no |
| 0.5 | CAD trial | CAD | A STEP file imports, one size changes, and it exports correctly |
| 0.6 | Look and feel | App shell, Crew visuals | The workspace, characters and first launch are clickable. You approve them, or the lead continues with its pick if you allowed that. |
| 0.7 | Built-in engines trial | Release and docs | The trimmed Uno compiler, KiCad and ESP32 engines each run on a clean Windows machine with nothing else installed, and their sizes are known |
| 1.1 | Contracts and project files | Foundation | A project reopens identically and old versions upgrade |
| 1.2 | Event history and recovery | Foundation | A forced quit mid-task loses nothing already recorded |
| 1.3 | Permissions and processes | Foundation | A refused action never runs, and stopping leaves no stray programs |
| 1.4 | Design system and shell | App shell | Panels, themes, keyboard use and command palette work |
| 1.5 | Test tools | Test engineer | A scripted fake agent drives the whole app the same way every time |
| 1.6 | Installers from day one | Release and docs | Each merge produces a build for three systems |
| 1.7 | Engine manager and size limits | Foundation, Release and docs | An engine asks once with its size and licence, downloads, is verified, starts, stops when idle and is removed, all inside the app. A build over the size or memory limit fails. |
| 1.8 | Agent connection layer | AI connections | Codex and ACP adapters pass every fake agent script and every recording |
| 1.9 | Safety and recovery screens | App shell | Approvals, silence, interrupted work, engine consent and removal all work by keyboard in the real app |
| 2.0 | Phase 2 contracts | Foundation | Pins, joints, artifacts, tasks and budgets have one shared format, tested on one example project |
| 2.1 | Five AI connections | AI connections | ChatGPT, Claude, Gemini, Grok and OpenCode pass on real accounts |
| 2.2 | Any other ACP agent | AI connections | A user adds one from the registry without new code |
| 2.3 | Task graph and work copies | Crew engine | A user starts a crew in the app, three agents work at once, and a deliberate conflict is caught |
| 2.4 | Model choice and limits | Crew engine | A limited provider hands over only to an approved fallback |
| 2.5 | Crew on screen | Crew visuals | Map, timeline and cursors match the recorded events of real work in the app, an agent of a single chat among them |
| 2.6 | Uno twin | Living twin | Servo, button, light, dial, screen and motor models pass known answers, and a servo with too much weight stalls at the calculated load |
| 2.7 | Artifacts and versions | Foundation, App shell | Changing a source marks everything that depends on it as out of date |
| 2.8 | Materials and real weight | CAD, Living twin | Known shapes in at least 40 sourced materials give the calculated mass, centre of gravity and inertia, and a printed part's estimate is checked against a slicer |
| 2.9 | openform's tools and skills for every AI | AI tools | An AI in the chat reads the project, its parts, wiring, clashes and runs through openform's own tools, knows how to write each kind of record, and sees what its change did. It works with every connected AI, and the user can see which tools were used |
| 2.10 | From an idea to a design | Guide | From one sentence in an empty project to a run of that design, or a plain statement of why it cannot run, with no file written by hand. openform asks a few questions first, and there is one clear next step at every moment |
| 2.11 | Firmware from source | Release and docs, Living twin | An Uno sketch in the project is built inside the app by a press or by an agent, a mistake leads to its line, and the result runs in the twin |
| 2.12 | ESP32-S3 twin | Living twin | A sketch for an ESP32-S3 with keys and a screen is built and runs in the app, and what is not simulated is said on the screen |
| 2.13 | Point at it and ask | Guide, AI tools | A part, a wire, a clash, a price or a requirement is selected and handed to the AI with what to change. The AI gets exactly that, and its change is seen where it was asked for. A clash that is handed over is fixed by the agent, and the retest is clean |
| 2.14 | Electronics and motion by hand | Living twin, CAD | Someone who brings only a CAD file adds an Uno, a servo and a button from openform's parts, places them, says what turns, wires them, and sees it move. No file is written by hand, and no AI is needed |
| 2.15 | An AI with one press | AI connections, Release and docs | On a computer without any AI program, one press in openform fetches the chosen one from its maker, checks it and leads to the sign-in. No command line and no unzipping |
| 2.16 | See the files | App shell | Code, text and what an agent changed can be read inside the app, with each change beside what was there. A sketch can be edited and saved |
| 2.17 | Shapes and circuits by a script | CAD, AI tools | An agent can make a part in a widely used scripting language for CAD, and a circuit in one for circuits, as one way beside the others. Which languages is decided by a trial in which fresh agents write the same parts and circuits in each. A skill for each says when to use it and when not. The script stays with the part and its sizes can be changed, and a circuit is a proposal until the user adds it |
| 2.18 | The AI shows you things | AI tools, App shell | The chat's AI opens a view and lights a part, a wire or a material with a cursor that the user can see. It presses nothing that changes, saves, buys or allows, and never moves what the user is touching |
| 2.19 | The best AI by itself | AI connections, Crew engine | Any number of AIs are connected. "Auto" is the default for the chat and for each agent, picks by the task, the plan and what is left of it, says what it chose in one line, and can be overruled. Work never moves from a plan to a paid key without a yes |
| 2.20 | Printable parts and the whole product | CAD | One view shows only the parts to print, one shows them with boards, parts and wires. One press opens the files in Bambu Studio, the Arduino IDE or a CAD program that the user has |
| 3.1 | Import your own CAD | CAD | STEP and STL open, measure correctly and stay unconverted |
| 3.2 | Clash and fix | Living twin, CAD | The lid clash is found, a fix is proposed, and the retest is clean. An agent that is handed the clash does the same |
| 3.3 | Bring your own skills | Crew engine | A user’s skill loads after its permissions are reviewed |
| 3.4 | First launch and desk arm | Onboarding and demos | It runs with no account connected |
| 3.5 | Learning mode | Onboarding and demos | Arrows and labels land on the right part or pin, and a user’s step is checked |
| 3.6 | Memory and kinds of project | Crew engine, App shell | What was decided and why is kept in the project, the user can read and change it, and a new session with any AI knows it. A project of software alone shows no CAD or hardware |
| 3.7 | The project's own Git history | Foundation | With one press a project is kept in Git, and its versions are commits that another program can read |
| 3.8 | More to explore | Onboarding and demos | A second finished product opens beside the desk arm, and how it was built can be played back step by step |
| 4.1 | Software studio | Software studio | Click a button in the preview, ask for a change, and the source changes |
| 4.2 | Electronics studio | Electronics and firmware | Wiring and parts list agree. KiCad checks wait for custom boards, after version 1 |
| 4.3 | Firmware studio | Electronics and firmware | Build, serial monitor and approved flash work on a real Uno |
| 4.4 | CAD studio | CAD | Select, resize, section, explode, check fit and export |
| 4.5 | Product and research | Product and brand studio | Requirements link to tasks, tests and dated sources |
| 4.6 | Brand and packaging | Product and brand studio | Logo, icons and box outline export as editable files at true size |
| 4.7 | [Buying the parts](briefs/buying.md) and building it | Product and brand studio | A personal project shows where to buy each part, with a link and a dated price, a total that openform adds up itself, alternatives, and a step-by-step build guide |
| 4.8 | Test lab | Test engineer | Every result shows its command, version, time and log |
| 4.9 | [Costs of making it to sell](briefs/buying.md) | Product and brand studio | The cost for one is shown at each batch size, with price steps, minimum orders, tooling, assembly and what is still unknown |
| 4.10 | The app talks to the board | Software studio, Living twin | A web page in the preview reads and writes the simulated or a real board through Web Serial, unchanged, and a scripted talk passes or fails. Text only; programs outside the preview are not connected yet |
| 5.1 | Context One controller | Electronics, CAD, Software studio | Firmware, case, companion app and wiring share one set of sizes and pins |
| 5.2 | Habit app | Software studio, Brand | Built, tested and exported without fetching any hardware engine |
| 5.3 | Real against twin | Living twin | Readings from the real board appear beside the simulated ones |
| 5.4 | Share and remix | Product and brand studio | A project exports, opens on another computer and leaks no secrets |
| 6.1 | Security pass | Security reviewer | No open critical or high findings |
| 6.2 | Speed and accessibility | Design reviewer, Test engineer | Targets in the release section are met |
| 6.3 | Plugins | Crew engine | An outside viewer runs with only the access it was given |
| 6.4 | Signing, updates, guide | Release and docs | A signed build installs and updates on a clean computer |
| 6.5 | Beta | Lead | Five people outside the project finish the demo without help |
| D | [Design and motion audit](briefs/design-audit.md) | Design lead, App shell, Design reviewer | Every screen and movement passes the audit, and no blocker or major finding is open |

## How testing works

Every feature is tested at the lowest level that can prove it, then again inside the real app. The agent that wrote the code is never the only one who tested it.

| Level | What it proves | Tool | When |
| --- | --- | --- | --- |
| Logic | Rules, data and limits are right, including odd inputs | cargo test, property tests, Vitest | Every change |
| Contracts | Rust and the screen agree on every message | Schema checks | Every change |
| Components | Each control works by keyboard, in both themes | Vitest and Playwright | Every change |
| AI connections, replayed | We handle each provider’s real messages, errors and limits | Recorded sessions, private data removed | Every change |
| AI connections, live | The provider still behaves that way today | Real accounts, small prompts | Each phase and each release |
| Crew | Order, conflicts, refusal, stop and recovery | Scripted fake agents | Every change |
| Twin | Simulated parts match known answers | Reference firmware with expected pin timings | Every change to the twin |
| CAD | Size, volume and overlap within a stated tolerance | Known shapes, STEP and STL round trips | Every change to CAD |
| Materials | Mass, balance and motor load are right, and every value has a source | Hand calculations, slicer results and range checks | Every change to CAD, materials or the twin |
| Whole app | A person’s path works in the installed app | [WebdriverIO’s Tauri service](https://v2.tauri.app/develop/tests/webdriver/) on Windows, macOS and Linux | Every merge |
| Looks | Nothing shifted, overlapped or lost contrast | Screenshot comparison, then the design reviewer | Every visible change |
| Security | Previews, paths, skills and secrets stay contained | Deliberate attacks kept as permanent tests | Every merge touching them |
| Size and memory | The app stays inside its disk and memory limits | Measured on a real installed build | Every merge |
| Clean install | openform works with no other tools installed | Fresh Windows, macOS and Linux machines | Each phase and each release |
| Agent quality | Agents finish real jobs, not just reply | A fixed set of jobs per discipline, scored on results | Each phase |

### Who can test what

- **Agents, in the cloud:** everything on Linux, the twin, CAD, screenshots and replayed AI sessions.
- **GitHub’s machines:** builds and whole-app tests on Windows, macOS and Linux. Standard machines are [free for public repositories](https://docs.github.com/en/billing/concepts/product-billing/github-actions), and openform is public.
- **Your Windows laptop:** live sign-ins, real feel, and flashing a real board.
- **Only a person:** whether a part fits, whether a button feels right, and whether the app makes sense to a newcomer. These stay marked pending until someone records them.

### When something fails

1. The test engineer reproduces it and writes a test that fails for the same reason.
2. The agent that owns the code fixes it. The new test stays forever.
3. Only the failed tests rerun while fixing. The full set runs once before merging.
4. A test that passes and fails at random is treated as a bug. Tests are never skipped to turn a build green.
5. After two failed attempts, the job moves to Opus with the evidence. After a third, the lead changes the approach.

### The six journeys that must always pass

1. Open the desk arm demo offline with no account, see the clash, apply the fix, and run it clean.
2. Connect an AI, approve one action, refuse another, stop it, then resume.
3. Import a CAD case, add electronics, and see its parts move.
4. Run three agents together, force-quit the app, reopen it, and carry on.
5. On a clean computer with nothing else installed, build a software-only app and export it.
6. In a new, empty project, say "I want to make a macropad" and answer the questions. Get to parts, wiring, a shape, built firmware, a run, a price list and an export, with no file written by hand and the next step always on the screen.

Journey 6 runs in the real app with a scripted agent, on every pull request that touches it. Tests that start from a finished sample project do not replace it.

## What production ready means

Version 1.0 ships when every line here is true. The speed figures are proposed targets, to be adjusted once Phase 0 measures real machines.

| Area | Bar for 1.0 |
| --- | --- |
| Reliability | All six journeys pass on Windows and macOS for 20 builds in a row |
| Recovery | Ten forced quits at random moments lose no saved work |
| Speed | Opens in under 3 seconds; the demo twin holds 60 frames a second on a mid-range laptop |
| Security | No open critical or high findings; previews cannot reach the app; secrets live in the system keychain |
| Accessibility | WCAG 2.2 AA on core screens; full keyboard use; a list view of the agent map; reduced motion |
| AI connections | All five named providers pass live within a week of release |
| Privacy | No openform account needed; usage reporting off unless switched on |
| Installing | One signed installer, no other setup, automatic updates, clean uninstall, and every disk and memory limit met |
| Licences | Every dependency listed, with nothing incompatible bundled |
| Help | User guide, known limits and a way to report problems |

Linux builds are produced throughout but stay labelled preview until after 1.0.

### Release costs to expect

- **Apple:** [99 USD a year](https://developer.apple.com/programs/whats-included/), needed for a Mac app that opens without warnings.
- **Windows:** Microsoft’s signing service accepts [individuals only in the US and Canada](https://learn.microsoft.com/en-us/azure/artifact-signing/quickstart), but organisations in more countries, including the UK. Otherwise you would buy a certificate elsewhere.
- **AI use:** live tests spend your plan allowance or key credit. The lead will agree a cap with you before Phase 2.

## Main risks

| Risk | What we do |
| --- | --- |
| A provider changes its plan rules | Keep an API key route for each, recheck the rules before each release, and ask Anthropic and xAI in writing before 1.0 |
| Several agents on a personal plan look like misuse | Crew runs default to API keys where the rules only cover interactive use |
| 3D is slow in Apple’s web engine | Measure in 0.1 and switch the shell to Electron if it misses the target |
| ESP32-S3 USB cannot be simulated | Simulate the screen and buttons, and test USB on the real board, clearly labelled |
| Simulation looks more certain than it is | Every part model states what it covers, and simulated results never count as real tests |
| KiCad does not run well once trimmed | Fetch a larger KiCad engine, still automatically. Everyday board work does not depend on it. |
| The scope is very large | Phase 3 proves the idea first, and later studios can move without breaking it |
| Agents drift apart | Contracts, folder owners, one design system, and whole-app tests after each merge |
| The name openform is taken | Check trademarks and domains before any public launch |

## How it starts

On your go, every agent gets its brief from this plan. Five agents then start Phase 0: Foundation on 0.1, AI connections on 0.2, Living twin on 0.3 then 0.4, and App shell with Crew visuals on 0.6. CAD takes 0.5, and Release and docs takes 0.7, as the first ones finish. You next hear from the lead with the look to approve and the measured results.

## Sources

All read on 27 December 2026. Library versions and licences come from the npm registry on the same day.

- [openform vision and requirements](https://github.com/sdotdev/openform/blob/main/docs/beginning.md) and the [stack plan](https://github.com/sdotdev/openform/blob/main/docs/stack-and-build-plan.md)
- [Codex app-server](https://developers.openai.com/codex/app-server.md) and [Sign in with ChatGPT for open-source apps](https://developers.openai.com/cookbook/articles/sign-in-with-chatgpt)
- [Claude Code legal and compliance](https://code.claude.com/docs/en/legal-and-compliance.md) and [Agent SDK use on a Claude plan](https://support.claude.com/en/articles/15036540-use-the-claude-agent-sdk-with-your-claude-plan)
- Google staff replies on [antigravity-acp in other apps](https://discuss.ai.google.dev/t/conflicting-guidance-on-using-t3-code-with-personal-google-ai-subscriptions/197131) and [wrapping the Antigravity CLI](https://discuss.ai.google.dev/t/can-a-third-party-desktop-app-run-the-official-antigravity-cli-with-the-user-s-own-google-ai-pro-ultra-subscription/190447)
- [Grok Build headless and ACP](https://docs.grok.com/build/cli/headless-scripting) and [Grok in OpenCode](https://x.ai/news/grok-opencode)
- [OpenCode ACP](https://opencode.ai/docs/acp/) and the [Agent Client Protocol overview](https://agentclientprotocol.com/protocol/overview.md)
- [shadcn/ui changelog](https://ui.shadcn.com/docs/changelog)
- [Tauri WebDriver testing](https://v2.tauri.app/develop/tests/webdriver/)
- [esp32sim](https://github.com/Xorlev/esp32sim)
- [Apple Developer Program](https://developer.apple.com/programs/whats-included/), [Microsoft Artifact Signing](https://learn.microsoft.com/en-us/azure/artifact-signing/quickstart) and [GitHub Actions billing](https://docs.github.com/en/billing/concepts/product-billing/github-actions)
- Tool sizes: measured from the [KiCad Windows downloads](https://downloads.kicad.org/kicad/windows/explore/stable), [Arduino package index](https://downloads.arduino.cc/packages/package_index.json), [ESP32 package index](https://espressif.github.io/arduino-esp32/package_esp32_index.json), [ACP registry](https://github.com/agentclientprotocol/registry) and npm packages
- [tscircuit](https://github.com/tscircuit/tscircuit) and [KiCad licences](https://www.kicad.org/about/licenses/)
