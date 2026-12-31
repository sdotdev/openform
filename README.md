<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/agents-dark.png">
  <img src="docs/assets/agents-light.png" alt="openform: a crew of AI agents that helps you design a physical product. The agents are Lead, Mechanical, Electronics, Firmware, Software, Brand, Packaging and Testing." width="900">
</picture>

[![Check](https://github.com/sdotdev/openform/actions/workflows/check.yml/badge.svg)](https://github.com/sdotdev/openform/actions/workflows/check.yml)
[![Licence: Apache 2.0](https://img.shields.io/badge/licence-Apache%202.0-blue)](LICENSE)
![Platforms: Windows, macOS, Linux](https://img.shields.io/badge/platforms-Windows%20%7C%20macOS%20%7C%20Linux-lightgrey)

[What it does](#what-it-does) · [Get it](#get-it) · [Your AI](#your-ai) · [Develop](#develop) · [Docs](docs/README.md)

</div>

openform is a desktop app for making a physical product by talking to AI agents. Describe what you want, and the agents work on the shapes, the circuit, the firmware and the box, while you watch the product change beside the chat. Your project is an ordinary folder on your computer.

![The chat beside the circuit of a desk arm, with a problem found and a command waiting to be allowed](docs/assets/app-chat-and-circuit.webp)

> [!IMPORTANT]
> openform is at an early stage and there is no stable release yet. Simulations and checks are not proof that a product works or is safe.

<sub>The screenshots show the real screens on sample data: the chat is a recorded example, not a real AI, and no agents are running.</sub>

## What it does

| | |
| --- | --- |
| ![The 3D model of the desk arm, with sizes and a joint](docs/assets/model.webp) | ![The team map: a lead and the agents under it](docs/assets/team.webp) |
| **3D model.** Sizes, joints, materials and weight, and a check of whether pieces fit. Parts are written as code (JavaScript or build123d) or imported from CAD files, and exported as STEP, 3MF, STL or GLB. | **Team.** Who does what, who waits for whom, and what each agent changed. |
| ![The brief of the desk arm with a picture of the product](docs/assets/brief.webp) | ![The firmware of the desk arm in the code view](docs/assets/code.webp) |
| **Brief.** What the product is, what it must do and what is still open. | **Code and files.** The project folder, with an editor for the sketch and other files. |

- **Circuit.** Draw the wiring or write it with SKiDL, and have it checked for faults such as a supply that is asked for too much current.
- **Simulation.** The unchanged firmware runs in a twin of an Arduino Uno, an ESP32-S3 or an ESP32-C3, and moves the model. openform can also put it on a real Uno (not yet tried on a real board).
- **Build.** Step-by-step assembly pictures, the list of parts, and what to buy.
- **Brand and tests.** A logo, box and label for a product you want to sell, and the tests it has passed or not.
- **Talking.** Hold the microphone (or Ctrl+M) to dictate. The speech is turned into text on your computer.

## Get it

There are no releases yet. The [`testing` prerelease](https://github.com/sdotdev/openform/releases/tag/testing) holds a Windows installer of a recent `main`, which updates itself. It is not code signed, so Windows warns before opening it. Installers for macOS and Linux are built by the [Installers workflow](https://github.com/sdotdev/openform/actions/workflows/installers.yml), or you can [run it from source](#develop). See [packaging](packaging/README.md).

## Your AI

openform brings no model and no account. It drives agent programs on your computer, under your plan or your key:

- Codex, Claude Code, OpenCode, Gemini (Antigravity) and Grok Build
- any other agent that speaks the [Agent Client Protocol](https://agentclientprotocol.com)
- local models in Ollama or LM Studio, through OpenCode

openform can fetch Codex and OpenCode for you when you ask. Each provider's terms and limits apply, and Settings says what each program needs.

Everything openform does to your computer (starting a program, writing outside its own files, using the network or a device) goes through one [gate](docs/decisions/0010-gate.md). By default it asks you about what deletes or matters, and lets ordinary work pass ([decision 0055](docs/decisions/0055-ask-only-for-what-matters.md)).

## Develop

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

## Licence

[Apache 2.0](LICENSE). The programs and libraries openform uses or fetches keep their own licences.
