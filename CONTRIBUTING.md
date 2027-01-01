# Contributing to openform

Thank you for helping. For a large change, open an issue first so the work is not done twice.

## Set up

You need [Rust](https://rustup.rs) (the version is pinned and installs itself), Node 24 or newer and pnpm 10.28.0 (`npm install -g pnpm@10.28.0`). On Linux you also need [Tauri's packages](https://tauri.app/start/prerequisites/).

```sh
pnpm install
pnpm start
```

| Command | What it does |
| --- | --- |
| `pnpm start` | Opens the app, and reloads it as you edit |
| `pnpm preview:ui` | The screens in a browser, on sample data with a stand-in core |
| `pnpm quick` | Before a push: checks and tests only what your branch changed |
| `pnpm check` | Checks format, lint and types |
| `pnpm format` | Formats the Rust and TypeScript |
| `pnpm test` | Runs every test that needs no window |
| `pnpm smoke` | Opens the real window and checks what it shows |
| `pnpm --filter @openform/desktop test:browser` | Keyboard, layout and accessibility tests in Chromium |
| `pnpm --filter @openform/app-tests e2e` | Drives the whole app ([how](tests/app/README.md)) |
| `pnpm contracts` | Writes the TypeScript again after a change in `crates/contracts` |

How the code is laid out is in [docs/architecture.md](docs/architecture.md). UI changes follow the [UI rules](docs/openform-ui-handoff/UI-RULES.md).


## Before a pull request

- Run `pnpm quick`.
- Say in the pull request what you changed, how you checked it and what you did not check.
- A lasting choice gets a short record in [docs/decisions](docs/decisions/).
- Update the [user docs](docs/user/) when what a person sees changes, and say what is not done rather than leaving it out.

Contributions are under [Apache 2.0](LICENSE).
