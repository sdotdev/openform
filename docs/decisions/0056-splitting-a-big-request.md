# 0056: A big first request is shared between agents

**Withdrawn on 30 December 2026.** In the owner's first try with a real AI, the split showed four cards, asked about PowerShell commands in a hidden copy, and made no part in seven minutes. A request in the chat is now one agent's. The split code is removed; Team still runs a crew when the user starts one. What follows is kept as the record.

**Date:** 29 December 2026. **Status:** decided by the owner ("split to agents by default no asking"), not yet tried with a real AI. It goes on from 0012, 0016 and 0047.

## Decision

- **No question.** A big first request starts the agents with the one press of Send. "Big" means: the project has no parts and no tasks, and the words ask to make something with electronics in it. Everything else goes to the chat, where one agent does it: every change to a design, and a request that is one light or button, or that says it is simple. A question is also answered there, and "can you make me one?" counts as a request, not a question.
- **The chat tells all of it:** what was asked, each task with its agent and model, the step it is on, what it said at the end, what it asks of the user, what was used and "Stop all agents". openform writes this from the events, so it costs no prompt. An agent of a run is never shown as a chat of the user's own.
- **The user can stop it and can turn it off.** The switch is in the menu of the chat's box. It is kept on this computer.
- **openform writes the tasks itself,** so no prompt is spent on planning. They are: brief and parts, then the circuit and the 3D model side by side, and the program once the circuit is done. No two of those side by side change the same record. Each is told what the agents before it said when they ended.
- **It stops at 8 prompts:** four tasks, and as many again for what has to be done over.
- **At most two work at once,** and none starts agents of its own (0011).
- **Plans only.** A paid key needs limits for each prompt. Team does that.
- **Models.** Claude Code: `sonnet`, and `opus` for the lead. Codex: its "sol" model, and its usual one for the lead. A switched-off model is never used.
- Where agents cannot start, the words go to the chat.

## Keeping usage low

- Each agent starts fresh, without the chat's history.
- Each gets its own narrow job, is told which part of the project to read and not to redo another's work, and ends with at most three sentences.
- They hand over through the project's files, not through messages.

## Limits

- It uses more of a plan than one chat. Anthropic measured about 4 times the tokens of a chat for one agent and about 15 times for [several](https://www.anthropic.com/engineering/multi-agent-research-system), on research work. Nobody has measured openform, neither usage nor speed.
- The prompt limit counts prompts, not tokens.
- The words are a guess. A product with electronics that names none of them goes to the chat.

## What others do

[Agent teams of Claude Code](https://code.claude.com/docs/en/agent-teams): a clear brief for each, one owner for each file, three to five agents, and work in sequence is better done by one. [Effective context engineering](https://www.anthropic.com/engineering/effective-context-engineering-for-ai-agents): each agent gets a clean context and hands back a short summary. [Cognition](https://cognition.com/blog/multi-agents-working): writing is best kept in one line of work at a time.
