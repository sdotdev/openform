# 0060: Auto is the program's own auto mode

**Date:** 2 January 2027. **Status:** asked for by S ("99% of people would never see the permission card"). It replaces most of 0055 for Claude Code and Codex.

openform's own rules in 0055 still put cards up, and one bin run sat 80 minutes on a card for a Python command that only read.

## Decision

In Auto:

- **Codex** runs with `approvalPolicy: "on-request"` and `approvalsReviewer: "auto_review"` in the `workspace-write` sandbox. It works inside the project by itself, and its own reviewer decides on what would leave the sandbox.
- **Claude Code** starts without our "ask" rules and is put in its `auto` mode. Where the model has none, it goes back to `default` (the adapter would otherwise take `acceptEdits`, which edits without asking).
- Codex's sandbox keeps its network off and gets no extra writable folders, whatever the user's own Codex settings say.
- A tool that runs without having asked openform no longer ends the agent.
- Whatever either still asks goes through 0055's check, so a card appears only if that check also wants one.

Manual is unchanged: every change and every command asks. Grok Build, Gemini and other programs are unchanged too, since none of them has a reviewer openform can rely on.

## What is given up

For Claude Code and Codex, 0055's fixed list (delete, push, publish, install) no longer holds: their reviewer decides. Codex's reviewer only sees what leaves the sandbox, so a command may delete files inside the project unseen. openform no longer notices a program that acts without asking, which includes commands that the user's own Codex rules (`~/.codex/rules`) let leave the sandbox.

## Looked at

Codex's app-server source and [auto-review docs](https://learn.chatgpt.com/docs/sandboxing/auto-review), Claude Code's [permission modes](https://code.claude.com/docs/en/permission-modes), `claude-agent-acp` 0.120.1 (it overrides a permission mode given at start, so the mode is set afterwards), Gemini CLI and Grok Build's permission settings, and T3 Code, whose "auto" mode sends Codex and Claude the same settings.
