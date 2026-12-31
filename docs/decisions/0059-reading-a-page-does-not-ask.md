# 0059: Reading a public page does not ask

**Date:** 31 December 2026. **Status:** done under the owner's standing go-ahead for obvious fixes. It changes one line of 0055.

In real runs Auto put "Use the internet" to the user for every page the AI read, dozens of times in one run.

## Decision

In Auto, code lets a fetch go, with no model and no question, when all of this holds:

- its input is an address and at most a prompt, a format or a time limit, so it posts nothing;
- the address is `http` or `https`, names a public host (no address by number, no port, no name and password, not `localhost`, `.local`, `.internal` and the like);
- the address is at most 300 characters, its query and fragment at most 100, and nothing in it looks like a key.

Anything else goes to the small model as before, and to the user if that does not say "allow". Sending from a command (`curl -d`, `git push`), other tools (browsers, connectors) and a sandbox's request for the network are unchanged. Manual still asks about everything.

## What this cannot catch

A page's words can tell the agent to put something short (under 300 characters) in an address. A public name can also lead to this computer's network. Only a sandbox with its own network stops both.

## What was looked at

- [OpenCode](https://opencode.ai/docs/permissions/) allows `webfetch` unless told otherwise.
- [Claude Code's auto mode](https://code.claude.com/docs/en/permission-modes) allows read-only HTTP requests and blocks sending sensitive data to outside endpoints.
- [Codex](https://learn.chatgpt.com/docs/web-search) searches a cached index by default and keeps commands off the network.
- [Gemini CLI](https://github.com/google-gemini/gemini-cli/blob/main/docs/tools/web-fetch.md) confirms each fetch, which is what was wrong here.
- [OpenAI](https://openai.com/index/ai-agent-link-safety) fetches without asking only addresses that its own crawler has seen. openform has no such index, so it limits what an address can carry.
