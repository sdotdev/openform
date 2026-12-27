# Stack and build plan

Proposed on 27 December 2026 and updated the same day. The full plan is in [build-plan.md](build-plan.md); it wins where the two differ. Only the Uno compiler trim below has been tested.

## Approach
Do not fork a whole app. Start a fresh codebase in this repository, use libraries, and write the parts that make openform distinct.

| Part | Build on | Written by us |
| --- | --- | --- |
| Desktop app | Tauri (Apache-2.0), React, TypeScript, small Rust core | App logic, persistence |
| Workspace | Dockview, Monaco, React Flow (MIT) | Layout and look |
| Agents | Codex app server (Codex is Apache-2.0); T3 Code (MIT) connection code may be borrowed with credit | Crew, hierarchy, routing |
| Cursors and characters | Nothing | All of it |
| Electronics twin | avr8js (MIT); wokwi-elements (MIT) visuals possible | Servo, button, screen, motor and other part models |
| 3D and CAD | Three.js, occt-import-js (LGPL-2.1, keep as a separate module), Rapier (Apache-2.0); CadQuery later for generation | Twin linking, clash reporting |
| Own skills | - | Loader and permission prompts |
| Onboarding and demos | - | All of it |

## Built-in tools

Users never install a tool themselves. Sizes were measured on 27 December 2026.

| Tool | Delivery | Size |
| --- | --- | --- |
| avr8js, Three.js, Rapier, Manifold | In the app | avr8js package is 0.6 MB unpacked |
| replicad's OpenCascade engine | In the app | 7 MB compressed, 22 MB on disk |
| AVR compiler for the Uno | In the app | 15 MB compressed, 102 MB on disk after trimming |
| tscircuit worker bundle (MIT): layout, routing, checks, KiCad export | In the app | 6 MB compressed, 27 MB on disk |
| KiCad engine for final checks | Automatic, first board project | Full Windows installer is 876 MB; the trimmed size is unknown |
| ESP32-S3 tools | Automatic, first ESP32 project | About 620 MB of downloads before trimming |
| Node and package manager | Automatic, first software project | Not measured |
| AI programs | One click on Connect, from the maker | OpenCode 125 MB, Antigravity 108 MB |

Trim test: the Arduino AVR toolchain (7.3.0-atmel3.6.1-arduino7, Linux x64) was cut from 215 MB to 102 MB. A small Uno sketch built with both gave byte-identical firmware. Windows and larger sketches are untested.

Claude Code may not be preinstalled without Anthropic's commercial terms, so it is fetched on Connect.

## Claude connection
Anthropic's [legal and compliance page](https://code.claude.com/docs/en/legal-and-compliance), read 27 December 2026, says developers building on the Agent SDK should use API keys and that third-party developers may not route requests through subscription plan credentials for their users. It allows an end user to sign in to the unmodified Claude Code binary. An API key is the safe path. Check the subscription route before relying on it.

## Risks
- **ESP32-S3.** The reference Mac controller uses it and it is much harder to simulate than an Arduino Uno. Espressif has a QEMU emulator; USB and display support are unconfirmed. Start the twin on the Uno and test ESP32 early as a separate experiment.
- **avr8js covers the CPU, not the circuit.** External parts need their own simulation. The first set is small and stated.
- **Velxio is AGPL.** Do not reuse its code without accepting what that does to the licence.
- **GPL tools.** KiCad, arduino-cli and the AVR compiler are GPL. They run as separate programs, with their licences and source links included.

## Order
1. App shell and the twin (electronics plus 3D).
2. Agents and crew cursors.
3. CAD import.
4. Onboarding and demos.
