# openform

A desktop app in which a crew of AI agents helps you design a physical product. It is at an early stage: today it creates and opens projects and shows their records. The plan is in [docs](docs/README.md).

## Working on it

You need [Rust](https://rustup.rs), Node 24, and pnpm 10.28.0 (`npm install -g pnpm@10.28.0`). On Linux you also need [Tauri's packages](https://tauri.app/start/prerequisites/). The Rust version is pinned, and installs itself.

| Command | What it does |
| --- | --- |
| `pnpm install` | Fetches the TypeScript tools. Run it first |
| `pnpm start` | Opens the app, and reloads it as you edit |
| `pnpm quick` | Before a push: checks and tests only what your branch changed, in a few minutes |
| `pnpm check` | Checks format, lint and types |
| `pnpm test` | Runs every test that needs no window |
| `pnpm smoke` | Opens the real window and checks what it shows |
| `pnpm --filter @openform/desktop test:browser` | Keyboard, layout and accessibility tests in Chromium, on a stand-in core |
| `pnpm contracts` | Writes the TypeScript again after a change in `crates/contracts` |

| Folder | What it holds |
| --- | --- |
| `apps/desktop` | The window. Its two `transport` files are the only code that knows about Tauri |
| `packages/ui` | Colours, type and controls, in both themes |
| `packages/crew` | The agents on screen |
| `crates/core` | Projects, units and weights |
| `crates/contracts` | The shapes that every part shares, and the TypeScript written from them |
| `tests/fixtures/projects` | One frozen project for each version of the format |
| `trials` | Experiments from Phase 0. The app never uses them |

Licensed under [Apache 2.0](LICENSE).
