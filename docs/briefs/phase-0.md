# Phase 0 briefs

Phase 0 answers the riskiest questions with small experiments. Read [build-plan.md](../build-plan.md) first, then your own section here.

## Rules for every agent

- Work only in your section's folder, plus `docs/findings/<id>.md` and `.github/workflows/trial-<id>.yml`. Trial code is throwaway; findings are what we keep.
- Put findings in `docs/findings/<id>.md`: the answer in the first line, how it was measured, the exact commands and versions, what was not tested, and a recommendation.
- Never present sample data, a replay or a simulation as a real result. A clear "no" is a good result.
- Report numbers with the machine they came from. GitHub's machines have no real graphics card, so frame rates there do not predict a user's laptop. Say so.
- Do not copy code from Velxio (AGPL). Record the licence of everything you add. openform's own code is Apache-2.0.
- Never put keys, tokens, account names or personal details in code, logs, recordings or pull requests.
- Do not buy, publish, deploy or contact anyone.
- Helpers: Sonnet agents may run up to three, Opus agents up to two, preferably Sonnet. Give each a narrow job and its own files. Helpers do not start helpers.
- Commit and push after every working step, so a usage limit pauses the work instead of losing it.
- Open one pull request to `main` with the commands you ran and their results. Do not merge it. The lead arranges review and merges.
- If you are blocked, tell the lead what you tried and continue with whatever does not depend on it.
- Limit your workflow to your own paths. Give it read-only permissions and no secrets. The repository is public, so never upload third-party engines or compilers as artifacts or releases. Do not install anything on, or run anything against, the owner's computer.

## 0.1 Tauri trial (Foundation, Opus)

**Question:** is Tauri 2 good enough on Windows, macOS and Linux, or do we need Electron?
**Folder:** `trials/0.1-tauri/`

- A small Tauri 2 app with a Rust core crate that does not depend on Tauri.
- One Three.js scene of roughly the desk arm's complexity (state the triangle count), plus an event stream from Rust. Measure the highest steady event rate, delay (median and 95th percentile) and lost or reordered events.
- Measure frame time (median and 95th percentile) for that scene.
- Build installers on all three systems in GitHub Actions. These contain only our trial app, so short-lived artifacts are fine.
- Judge against these: 60 frames a second, open in under 3 seconds, and the disk and memory limits in the build plan. Record installer size, installed size, start time, and idle and active memory, counting the web view's processes.
- Confirm the WebdriverIO Tauri service can start and click the app on each system.
- State what needs a person with a real computer, and leave a one-command benchmark for it.

**Done when:** each measure is recorded per system or marked untested with the reason, and there is a Tauri or Electron recommendation. It stays provisional until a person runs the benchmark on a real graphics card, on macOS above all.

## 0.2 Codex and one ACP agent (AI connections, Opus)

**Question:** can one Rust adapter layer drive both Codex app-server and an ACP agent?
**Folder:** `trials/0.2-ai/`

- A Rust command-line program that starts the user's own unmodified Codex app-server and `opencode acp`, then does: start, stream a reply, show a tool call, approve, refuse, stop and resume.
- Generate or copy the protocol types from the official schemas, and pin versions.
- Check which steps work without an account. Do not work around sign-in, and do not use anyone's plan credentials. If a real reply needs a key that is not present, finish everything else and mark it "waiting for a live account".
- Record real protocol messages with private data removed, and add a replay test. Label hand-written messages as synthetic.
- Propose the shared event shape for both, as a document.

**Done when:** each step is marked live, replayed or waiting for each provider, and the replay tests pass. The work can merge with steps waiting, but 0.2 stays open until a real reply, tool use, refusal and stop are recorded.

## 0.3 Uno twin, then 0.4 ESP32-S3 (Living twin, Opus)

**Question 0.3:** can real compiled firmware move a 3D part and detect a clash?
**Folder:** `trials/0.3-uno/`

- A real Arduino servo sketch, compiled, runs in avr8js. The servo model reads the simulated pin's pulse timing and turns a joint in a Three.js scene. Do not script the movement.
- Rapier or Manifold reports when the arm touches a lid. Moving the lid clears it.
- Tests check pulse width against angle at known values, and clash against no clash.
- Record simulation speed against real time, and memory.

**Question 0.4:** what can we simulate on an ESP32-S3?
**Folder:** `trials/0.4-esp32/`

- Try esp32sim with real compiled firmware: serial output, a button, an SPI or I2C screen, and USB keyboard. Compare Espressif's QEMU where esp32sim falls short.
- Mark each yes, no or partly, with the evidence.

**Done when:** 0.3 runs from one command with passing tests, and 0.4 has a filled-in support table. Use a separate pull request for each.

## 0.5 CAD trial (CAD, Opus)

**Question:** can replicad handle import, editing and export well enough?
**Folder:** `trials/0.5-cad/`

- Build a parametric desk arm base and lid. Change one size and export STEP and STL.
- Import a STEP file, measure it, change one size on the imported part, and export it again. If the size cannot be changed, prove why and show what can be. Compare size and volume before and after, with a stated tolerance.
- Check an overlap with Manifold against a shape whose overlap volume is known by calculation.
- Give the base, lid and arm real materials, including one printed part. Calculate mass, centre of gravity and inertia for the assembly, and check them against hand calculations. For the printed part, compare an estimate from walls, layers and infill with a real slicer's figure.
- Record load time, memory and file size, and what cannot be edited after importing.

**Done when:** tests prove each point and there is a clear recommendation, including the fallback.

## 0.6 Look and feel (App shell with Crew visuals)

**Question:** what does openform look and feel like?
**Folder:** `trials/0.6-look/`

- A React, Tailwind 4 and shadcn/ui on Base UI prototype with clickable screens: first launch, main workspace with the twin, agent map, a clash and its proposed fix, an approval request, AI accounts, and storage.
- Use the references in the build plan. Calm and dark by default, with a light theme. No generic gradients or card grids.
- App shell (Sonnet) owns `trials/0.6-look/app/`: the project, design tokens, routing and every screen. It also writes `docs/findings/0.6.md`. Leave a labelled space for the agent map and characters until Crew visuals is merged, then import them.
- Crew visuals (Opus) owns `trials/0.6-look/crew/`: a separate package with its own demo page and lockfile, and findings in `docs/findings/0.6-crew.md`. It holds the agent map with its list view, original characters, live cursors, pointing and drawing on parts. All colours come in as CSS variables, so it takes the app's look. It runs on sample events, labelled as sample data.
- Each agent opens its own pull request. Neither edits the other's folder.
- Meet WCAG 2.2 AA contrast, work fully by keyboard, and respect reduced motion.
- Take screenshots of every screen or demo state in both themes at 1440 by 900 and 1280 by 720.

**Done when:** every screen passes a keyboard and contrast check and the screenshots are committed. Tell the lead, who arranges the design review. The owner can change the look later.

## 0.7 Built-in engines trial (Release and docs, Sonnet)

**Question:** can users really avoid installing anything else?
**Folder:** `trials/0.7-engines/`

- Repeat the Uno compiler trim on Windows, macOS and Linux with at least five varied sketches, including the Servo and Wire libraries. Compare the firmware with the full toolchain's.
- Make the smallest KiCad engine that runs design rule checks, electrical rule checks and factory file export on a clean Windows machine. Record its size.
- Do the same for ESP32-S3 tools and for Node with a package manager.
- Windows is required for every engine. macOS and Linux are required for the Uno compiler and optional for the rest.
- Smoke tests: compile each Uno sketch; run both rule checks and a Gerber export on a small KiCad project; compile an ESP32-S3 sketch; install a package and build a small web app.
- Script every step with checksums. List the licence and source link each engine needs. Build and test the trimmed files in the same job and keep only sizes, checksums and logs.

**Done when:** each engine passes its smoke test on a GitHub machine with a cleared PATH and environment, so no preinstalled copy can be used, and sizes are recorded.
