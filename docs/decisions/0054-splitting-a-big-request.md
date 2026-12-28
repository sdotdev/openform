# 0054: A big first request can be shared between agents

**Date:** 28 December 2026. **Status:** built, not yet tried with a real AI. It goes on from 0012, 0016 and 0047.

## Decision

- **Asked once, only when it is big.** Big means: the project has no parts and no tasks, and the words ask to make something with electronics in it. Everything else goes to the chat as before.
- **openform writes the tasks itself,** so no prompt is spent on planning, and nothing an agent proposes has to be agreed to (0030 does not change). They are: brief and parts, then the circuit, then the 3D model and the program side by side. The order keeps two agents from changing the same record, which would ask the user to settle it.
- **The one yes starts the run.** It covers the agents and models named on the card (0016). At most two work at once.
- **Plans only.** A paid key needs limits for each prompt, so it is not offered here. Team does that.
- **Models.** Claude Code: `sonnet`, and `opus` for the lead. Codex: its "sol" model, and its usual one for the lead. A switched-off model is never used.
- **"Just this chat"** is always beside it.

## Limits

- Nobody has measured whether this is faster than one chat. Each agent reads the project anew, so it uses more of a plan. Only the 3D model and the program overlap.
- The words are a guess. A product with electronics that names none of them goes to the chat.

## What others do

[Agent teams of Claude Code](https://code.claude.com/docs/en/agent-teams) say that teams cost more tokens than one session, and help most where the parts are independent; work in sequence or on the same files is better done by one.
