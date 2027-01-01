<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/agents-dark.png">
  <img src="docs/assets/agents-light.png" alt="openform: a crew of AI agents that helps you design a physical product. The agents are Lead, Mechanical, Electronics, Firmware, Software, Brand, Packaging and Testing." width="900">
</picture>

[![Check](https://github.com/sdotdev/openform/actions/workflows/check.yml/badge.svg)](https://github.com/sdotdev/openform/actions/workflows/check.yml)
[![Licence: Apache 2.0](https://img.shields.io/badge/licence-Apache%202.0-blue)](LICENSE)
![Platforms: Windows, macOS, Linux](https://img.shields.io/badge/platforms-Windows%20%7C%20macOS%20%7C%20Linux-lightgrey)

[**Download**](#get-it) · [Getting started](docs/user/getting-started.md) · [Guide](docs/user/guide.md) · [What it can't do yet](docs/user/limits.md) · [Docs](docs/README.md) · [Contributing](CONTRIBUTING.md)

</div>

### Describe a gadget. Watch AI agents design it.

openform is a free, open source desktop app for making a physical product by talking to AI. Say what you want, such as a desk lamp, a robot arm or a car you can drive. You get the shapes, the wiring, the program, a simulation that runs it, assembly steps and a shopping list, all in one project folder on your computer.

![The chat beside the circuit of a desk arm, with a problem found and a command waiting to be allowed](docs/assets/app-chat-and-circuit.webp)

<sub>The screenshots show real screens on sample data. The chat in them is a recorded example, not a live AI.</sub>

> [!IMPORTANT]
> openform is at an early stage and has no stable release. Nobody has yet built a working product from its output and reported back. Simulations and checks are not proof that a design works, is safe or may be sold. See [what it can't do yet](docs/user/limits.md).

## How it goes

1. **Say what you want**, by typing or talking. Attach sketches, datasheets or CAD files.
2. **Answer a few questions** when a choice changes the design. Each comes with a recommendation.
3. **Watch it being made.** The 3D model, wiring and code change beside the chat, and you see each agent's work arrive.
4. **Try it.** The program runs in a simulation that moves the joints, lights the lights and reports clashes and wiring faults.
5. **Build it.** Follow picture steps to a finished product, buy the parts and print the pieces. Trying the circuit on a breadboard first is optional.
6. **Sell it, if you want to.** Make a logo, box and label, and see what is still yours to check.

Not sure what to make? The first screen has an example robot arm, and Settings has more projects to load and change.

## What you get

| | |
| --- | --- |
| ![The 3D model of the desk arm, with sizes and a joint](docs/assets/model.webp) | ![The team map: a lead and the agents under it](docs/assets/team.webp) |
| **3D model.** Real shapes with sizes, joints, materials and weight. Drag a joint to move it. Export STEP, 3MF, STL or GLB. | **A team.** With Claude Code or Codex a lead can hand work to helpers, and you see each one's steps. With Claude Code there is one agent for each tab. |
| ![The brief of the desk arm with a picture of the product](docs/assets/brief.webp) | ![The firmware of the desk arm in the code view](docs/assets/code.webp) |
| **Brief and tests.** What the product must do, and whether each requirement passed, failed or was not tested. | **Code and files.** An editor on your project folder. Your project is ordinary files. |

- **Circuit.** Draw the wiring or have the AI write it. openform checks it for faults, such as a supply that is asked for too much current. The wires are also laid in the 3D model.
- **Simulation.** Your unchanged program runs on a simulated Arduino Uno, ESP32-S3, ESP32-C3 or Raspberry Pi Pico. A Wi-Fi page the board serves can be used from a simulated phone.
- **Parts.** Boards, screens, sensors, motors, lights, batteries and screws that openform already knows, and new ones the AI writes up from a datasheet.
- **Build and buy.** Step-by-step assembly pictures, a parts list, a view of the print bed, prices you accept, and a file of notes for whoever makes it.
- **Safety and legal check.** It reads your design, with UK and EU rules in mind, and lists what applies and what is plainly missing. It cannot pass a product.
- **Talk.** Dictate, or hold a voice call. Speech is turned into text on your computer.

The [guide](docs/user/guide.md) covers each of these.

## Get it

| System | Where |
| --- | --- |
| Windows | The installer on the [`testing` prerelease](https://github.com/sdotdev/openform/releases/tag/testing). It follows `main` and updates itself. |
| macOS, Linux | Installers built by the [Installers workflow](https://github.com/sdotdev/openform/actions/workflows/installers.yml), or [run it from source](CONTRIBUTING.md). |

The installers are not code signed, so your system warns before opening one. Then follow [getting started](docs/user/getting-started.md).

## Bring your own AI

openform has no model and no account of its own. It drives an agent program on your computer, under your plan or your key: Codex, Claude Code, OpenCode, Gemini (Antigravity), Grok Build, any [Agent Client Protocol](https://agentclientprotocol.com) agent, or a local model in Ollama or LM Studio through OpenCode.

Agents act through one [gate](docs/decisions/0010-gate.md). Ordinary work goes ahead, and openform asks you about what deletes or matters. More in [your AI and your safety](docs/user/ai-and-safety.md).

## Contributing

Issues and pull requests are welcome. [CONTRIBUTING.md](CONTRIBUTING.md) has the setup and commands, and [architecture.md](docs/architecture.md) shows how the code fits together.

## Licence

[Apache 2.0](LICENSE). The programs and libraries openform uses or fetches keep their own licences.
