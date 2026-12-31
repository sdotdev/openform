# How the code is laid out

openform is a [Tauri](https://tauri.app) app: a Rust core and a React window.

```mermaid
flowchart LR
  window["Window<br/>apps/desktop + packages"] <-- "commands and events" --> shell["Tauri shell<br/>apps/desktop/src-tauri"]
  shell --> core["crates/core<br/>projects and records"]
  shell --> crew["crates/crew<br/>who does which task"]
  shell --> adapters["crates/adapters"]
  adapters <--> agent["Agent program<br/>Codex, Claude Code, …"]
  agent -- "MCP" --> tools["crates/tools<br/>openform --tools"]
  adapters --> processes["crates/processes"]
  shell --> gate["crates/gate<br/>asks before acting"]
  shell --> folder[("Project folder")]
```

The window knows about Tauri only in its two `transport` files, and the core knows nothing about it ([decision 0001](decisions/0001-desktop-shell.md)), so tests can drive either without the other. Rust is the source of every shared shape; `pnpm contracts` writes the TypeScript.

## Rust (`crates/`)

| Crate | What it does |
| --- | --- |
| `contracts` | The shapes every part shares, and the TypeScript generated from them |
| `core` | Projects, units, weights and the work behind every screen |
| `crew` | Runs a crew: who does which task, in which copy, at what cost, and how the work comes back |
| `adapters` | Connects to agent programs: Codex through its app-server, others through ACP |
| `tools` | openform's tools and skills for agents, as an MCP server |
| `gate` | What openform may do to the computer, the user's answer, and the keychain |
| `processes` | Starts other programs and makes sure nothing they start is left behind |
| `engines` | Fetches, checks, unpacks and removes large tools when a project first needs one |
| `speech` | Speech to text on this computer |

## TypeScript

| Folder | What it does |
| --- | --- |
| `apps/desktop` | The window. Screens are in `src/features` and folders such as `src/wiring` and `src/cad` |
| [`packages/ui`](../packages/ui) | Colours, type, icons and controls, in both themes |
| [`packages/crew`](../packages/crew/README.md) | The agents on screen |
| [`packages/cad`](../packages/cad/README.md) | Exact shapes, from part code and CAD files |
| [`packages/script`](../packages/script/README.md) | Runs build123d and SKiDL scripts |
| [`packages/twin`](../packages/twin/README.md) | The simulated electronics |
| [`packages/materials`](../packages/materials/README.md) | Materials and their figures |
| [`packages/library`](../packages/library/README.md) | Parts openform knows |
| [`packages/brand`](../packages/brand/README.md) | Logo, box and label files |

## Tests and the rest

| Folder | What it holds |
| --- | --- |
| [`tests/app`](../tests/app/README.md) | Tests that drive the whole app |
| [`tests/fake-agent`](../tests/fake-agent/README.md) | A scripted stand-in for an AI agent |
| [`tests/damaged-projects`](../tests/damaged-projects/README.md) | Broken project folders and what should happen to each |
| `tests/fixtures/projects` | One frozen project for each version of the format |
| [`packaging`](../packaging/README.md) | Installers, updates and releases |
| `trials` | Experiments from the first phase. The app never uses them |
