# 0035: openform's own tools for agents

**Date:** 28 December 2026. **Status:** decided.

## Decision

Every agent gets a tool server from openform, in the Model Context Protocol, with openform's skills and its own checks. It is openform's own program, started as `openform --tools <folder>` (`crates/tools`). Its name for the programs is `openform_app`, which nobody's own settings use, so that none of theirs is joined with it.

- **It only reads, and only that one project:** openform's record files and `buying.json`, at most 64 MB together, each opened one step at a time without following a link.
- **The folder is given as the bytes in hex.** A program may read an argument's text: Claude Code replaces `${NAME}` by a variable's value, so a folder's name could put a key on the command line. It writes nothing, takes no lock, opens no port and starts no program.
- **The agent program starts it** as its own child, so it is inside what the gate allowed for the agent, and ends with it. Codex takes it as a setting of the session, the others through ACP's `mcpServers`.
- **Its five tools run without a question,** as reading a file in the project does. Codex goes by their read-only mark. Claude Code and OpenCode are told each tool by name, OpenCode only when it is given the server. openform's own watch for a tool that did not ask lets these five names through, and only when it gave the server. Claude Code's rule to ask for every tool server (`mcp__*`) is gone, because it would win over these names. Another server's tools still ask by default, and none is loaded but those that openform names.
- **What a tool answers is shown with its step,** and text from the project is marked as data, in errors too.
- **A change goes the old way:** the agent's own file tools, which ask, and what 0024 judges, or the user's own press on a proposed design (0034).

## Limits

- Gemini and Grok Build do not get the server yet. They offer a server's tools behind a tool of their own, which needs its own work and tests.
- Only Codex says when the server did not start. The others go on without the tools and say nothing.
- The wiring rules, shapes, fit and the simulated run are computed in the window. No tool gives them yet, and `check` says so.
- `check` stops at the first rule that the records break together.
- With Claude Code and OpenCode, a tool of the user's own that has one of the five full names, such as `openform_app_check`, would also run unasked.
