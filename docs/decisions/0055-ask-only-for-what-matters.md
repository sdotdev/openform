# 0055: Auto asks only for what matters

**Date:** 29 December 2026. **Status:** decided by the owner. It changes 0010 ("The default is to ask"), 0011 and 0021.

The owner, after trying the installer: ask "if its deleting or doing something really important", and make it work like Claude Code's auto mode, where "theres a small wiuck model that validates stuff but its also a lot mroe allowing".

## Decision

- **Auto is the default. Manual asks about every change.** The switch is "Approvals" in AI connections.
- In Auto a step goes in one of three ways (`crates/adapters/src/ordinary.rs`):
  - **At once:** searching the web by words, reading a public page by a plain address (0059), and writing text files in the project whose old text the history can keep.
  - **The user's, always:** deleting or moving what the agent did not make, writing outside the project or to files that programs and agents take orders from, a command that names a key file, sends (`git push`, `publish`, `ssh`) or changes the system (`sudo`, `format`), and a way out of a maker's sandbox.
  - **A small model decides** everything else: commands, any other fetch, other tools (`setup::judge`). It is the same program and way of paying, on its small model (`luna` for Codex, `haiku` for Claude Code, else the program's default), in a new session in an empty folder, which refuses anything asked of it. It sees the last request and the step, not what the agent says for itself. Only the word "allow" lets the step go. No answer in 30 seconds, or no model, asks the user.
- The agents are told to ask as before. openform answers, and records the question and answer as `by_rule`.
- Starting a connected agent is not asked about. Since 2 Jan a chat's agent is not with Approvals on Manual either; the agents of a team's run then still are. A program that lies in the project's own folder is.
- Programs openform does not know (0021) still ask the user about every tool.

## What this cannot catch

It is no sandbox, and is never called safe.

- A model can be wrong, or be talked round by words in a file name, a command or the request (which can quote project text).
- The list of words can miss a way to delete or send, such as a script that does it. The model is then the only check.
- Running the project's own code does whatever that code does.
- Where a program reads inside the project without asking, so does it here, `.env` included (0011).

Each judged step starts a session, which takes a few seconds and uses a little of the plan.

## What was looked at

[Claude Code's auto mode](https://code.claude.com/docs/en/permission-modes): reads and edits in the project go at once, a classifier model judges the rest. Codex has a reviewer of its own (`approvalsReviewer: "auto_review"`), but it only looks at steps that leave Codex's sandbox, which Windows lacks here, and other agents have none. So openform does the judging itself, the same for all.
