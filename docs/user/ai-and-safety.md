# Your AI and your safety

## Which AI

openform drives Codex, Claude Code, OpenCode, Gemini (Antigravity), Grok Build, other [Agent Client Protocol](https://agentclientprotocol.com) agents, and local models in Ollama or LM Studio through OpenCode. Each provider's terms, limits and charges apply. What your AI is sent goes to its provider; a local model keeps it on your computer.

## What it may do

Starting a program, writing outside openform's own files, using the network or a device: all of it goes through one [gate](../decisions/0010-gate.md).

- **Auto** (the default) lets ordinary work go ahead and asks about what deletes or matters. Reading a public web page does not ask.
- **Manual** asks about everything.

This lowers risk but does not remove it. A web page an agent reads can try to steer it ([decision 0059](../decisions/0059-reading-a-page-does-not-ask.md)). Keep work you care about backed up or in git.
