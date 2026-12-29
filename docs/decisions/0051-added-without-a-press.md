# 0051: The brief and a design go into the project by themselves

**Date:** 28 December 2026. **Status:** decided by the owner. Changes 0034 and 0049 where they ask for a press.

## Why

The owner tried openform with a real AI. Having to put each thing that was made into the project was too much friction: "it should just be in the brief already, then I can remove it myself".

## Decision

- **When an answer that completed holds a `brief` or a `design` block, openform writes it** as the answer ends. Only from a chat that openform told how to hand things over. An answer that was stopped or failed is not taken; its card has a button.
- **Removing is the user's part.** "Undo these changes" under the answer takes out all of it, and the Brief lists requirements, parts, wires and lines with a key to remove each.
- **Shapes run without a press.** Their code runs in the CAD worker (0018), as it already does when an agent asks for a picture of a shape with openform's tools.
- **Changes to what is there still wait for a press:** wiring by a script (0042), a fix for a clash and a firmware build.
- Unknown figures stay unknown, and the screen still says that nobody has checked a first sketch.

## Limits

- The records are signed as the user's, though nobody pressed anything. Requirements have no field for who proposed them.
- A requirement that the user removed comes back if the agent writes the brief again with it.
- No real AI has been tried with the new words to the agent.
