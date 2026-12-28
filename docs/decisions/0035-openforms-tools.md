# 0035: openform's own tools for agents

**Date:** 28 December 2026. **Status:** decided.

## Decision

Every agent gets a tool server from openform, in the Model Context Protocol, with openform's skills and its own checks. It is openform's own program, started as `openform --tools <folder> [<skills>]` (`crates/tools`). The second path is the list of the user's own skills that are on in this project ([0045](0045-your-own-skills.md)). Its name for the programs is `openform_app`, which nobody's own settings use, so that none of theirs is joined with it.

- **It changes nothing, and reads only that one project:** openform's record files and `buying.json`, at most 64 MB together, each opened one step at a time without following a link. The user's own skills come from openform's data, where no agent writes.
- **The folder is given as the bytes in hex.** A program may read an argument's text: Claude Code replaces `${NAME}` by a variable's value, so a folder's name could put a key on the command line. It takes no lock, opens no port and starts no program. The one file that it writes is a question for the window.
- **The agent program starts it** as its own child, so it is inside what the gate allowed for the agent, and ends with it. Codex takes it as a setting of the session, the others through ACP's `mcpServers`.
- **Its ten tools run without a question,** as reading a file in the project does. Codex goes by their read-only mark. Claude Code and OpenCode are told each tool by name, OpenCode only when it is given the server. openform's own watch for a tool that did not ask lets these names through, and only when it gave the server. Claude Code's rule to ask for every tool server (`mcp__*`) is gone, because it would win over these names. Another server's tools still ask by default, and none is loaded but those that openform names.
- **What a tool answers is shown with its step,** and text from the project is marked as data, in errors too.
- **A change goes the old way:** the agent's own file tools, which ask, and what 0024 judges, or the user's own press on a proposed design (0034).

## How a question reaches the window

Not a socket or a named pipe: a folder for each open session, in openform's own data folder, with a long random name and mode 0700, removed when the session ends and at the next start after a crash. Each start of openform has a folder of its own for them, with a lock on it, so that a second openform leaves the first one's alone. The server, told the path and a key of 32 random bytes in variables of its environment, puts a question there, sealed with the key (ChaCha20-Poly1305). The window asks the core for the next one and the answer is put beside it, sealed too. Another session, or anything else that can list the folders, can neither read them nor make one up, and the key is hidden in the history. An agent that reads another server's environment gets past this, and a program may put its tool server's settings, the key among them, on its own command line: the key is no secret from other programs of the same user.

Both files are written beside their place and then renamed, links are never followed, a question is at most 64 KB and an answer 8 MB. Each session has one question waiting and the window has one at a time, the oldest first. A question not taken in 10 seconds means the window is closed. Which project is asked about is the session's own, and records that name another are refused. A stopped turn stops its check.

In the window, a check of a shape, fit or run waits up to a minute while the user's own simulation runs. An agent's scripts run in a Python of their own that ends with the question, never the user's, and the picture of a shape is drawn in a worker that is stopped after 10 seconds. A check only reads. It needs no unsafe code and is the same on all three systems.

## Limits

- Gemini and Grok Build do not get the server yet. They offer a server's tools behind a tool of their own, which needs its own work and tests.
- Only Codex says when the server did not start. The others go on without the tools and say nothing.
- The wiring rules, shapes, fit and the simulated run are computed in the window, so `wiring`, `shape`, `fit` and `run` (record 0040) answer only while it is open.
- `check` stops at the first rule that the records break together.
- With Claude Code and OpenCode, a tool of the user's own that has one of the full names, such as `openform_app_check`, would also run unasked.
