# Stack and build plan

Proposed on 27 December 2026. Nothing here has been installed or integration-tested yet.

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

## Claude connection
Anthropic's [legal and compliance page](https://code.claude.com/docs/en/legal-and-compliance), read 27 December 2026, says developers building on the Agent SDK should use API keys and that third-party developers may not route requests through subscription plan credentials for their users. It allows an end user to sign in to the unmodified Claude Code binary. An API key is the safe path. Check the subscription route before relying on it.

## Risks
- **ESP32-S3.** The reference Mac controller uses it and it is much harder to simulate than an Arduino Uno. Espressif has a QEMU emulator; USB and display support are unconfirmed. Start the twin on the Uno and test ESP32 early as a separate experiment.
- **avr8js covers the CPU, not the circuit.** External parts need their own simulation. The first set is small and stated.
- **Velxio is AGPL.** Do not reuse its code without accepting what that does to the licence.
- **arduino-cli is GPL-3.0.** If used for compiling, run it as a separate tool.

## Order
1. App shell and the twin (electronics plus 3D).
2. Agents and crew cursors.
3. CAD import.
4. Onboarding and demos.
