# 0035: openform's own tools for agents

**Date:** 28 December 2026. **Status:** decided.

## Decision

Every agent gets a tool server from openform, in the Model Context Protocol, with openform's skills and its own checks. It is openform's own program, started as `openform --tools <folder>` (`crates/tools`). Its name for the programs is `openform_app`, which nobody's own settings use, so that none of theirs is joined with it.

- **It changes nothing, and reads only that one project:** openform's record files and `buying.json`, at most 64 MB together, each opened one step at a time without following a link.
- **The folder is given as the bytes in hex.** A program may read an argument's text: Claude Code replaces `${NAME}` by a variable's value, so a folder's name could put a key on the command line. It takes no lock, opens no port and starts no program. The one file that it writes is a question for the window.
- **The agent program starts it** as its own child, so it is inside what the gate allowed for the agent, and ends with it. Codex takes it as a setting of the session, the others through ACP's `mcpServers`.
- **Its nine tools run without a question,** as reading a file in the project does. Codex goes by their read-only mark. Claude Code and OpenCode are told each tool by name, OpenCode only when it is given the server. openform's own watch for a tool that did not ask lets these names through, and only when it gave the server. Claude Code's rule to ask for every tool server (`mcp__*`) is gone, because it would win over these names. Another server's tools still ask by default, and none is loaded but those that openform names.
- **What a tool answers is shown with its step,** and text from the project is marked as data, in errors too.
- **A change goes the old way:** the agent's own file tools, which ask, and what 0024 judges, or the user's own press on a proposed design (0034).

## How a question reaches the window

Not a socket or a named pipe: a folder for each open session, in openform's own data folder, with 32 random characters in its name and mode 0700, removed when the session ends and at the next start after a crash. The server, told its path in a variable of its environment, puts a question there. The window asks the core for the next one and the answer is put beside it. Both are written beside their place and then renamed, links are never followed, a question is at most 64 KB and an answer 8 MB. A question not taken in 10 seconds means the window is closed. It needs no unsafe code and is the same on all three systems.

## Limits

- Gemini and Grok Build do not get the server yet. They offer a server's tools behind a tool of their own, which needs its own work and tests.
- Only Codex says when the server did not start. The others go on without the tools and say nothing.
- The wiring rules, shapes, fit and the simulated run are computed in the window, so `wiring`, `shape`, `fit` and `run` (record 0040) answer only while it is open.
- `check` stops at the first rule that the records break together.
- With Claude Code and OpenCode, a tool of the user's own that has one of the full names, such as `openform_app_check`, would also run unasked.
