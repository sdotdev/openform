# 0046: The chat's agent can show things on screen

**Date:** 28 December 2026. **Status:** decided.

## Decision

openform's tool server has a sixth tool, `show`. It brings something on screen beside the chat: a tab, a piece in the 3D model, the camera turned or zoomed, the pieces apart or cut open, a wire's net in the circuit, a material, or the simulated run played, paused or reset. A cursor with the chat's character goes there.

- **A frontend tool**, as in AG-UI: the call's arguments reach the screen with the tool's end (`tool.ended.show`, a typed field), and the screen carries them out. No channel back into the window, no port, no new process.
- **It runs without a question,** like the reading tools: it changes only what is in view.
- **It never** adds, saves, exports, buys, allows or types. The shape has no field for any of that, and unknown fields are refused.
- **A run that the agent begins is not saved** as the user's result. It is a simulation, and says so as always. Where a run of the user's is on screen, the agent's play, pause and reset wait for "Show me".
- **The arguments are untrusted:** a fixed list, ids looked up in the records, numbers in a range.
- **Only as it happens:** history read back moves nothing.
- **The user comes first:** for 5 seconds after they move the pointer, press, type or scroll on that side or go to another view, and while a button is held, a dialog is open or a field there has the keyboard, nothing moves and a "Show me" button appears. A press ends what is being shown. One press right after the view changed is not acted on, as it was aimed at the old one.

## Limits

- Gemini and Grok Build do not get openform's tools yet (0035).
- The agent gets no picture and no word on whether the user saw it.
- The turn of the camera and the cut are not remembered as something to undo.
