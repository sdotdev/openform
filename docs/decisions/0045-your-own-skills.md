# 0045: Your own skills

**Date:** 28 December 2026. **Status:** accepted. It is package 3.3.

## What it is

A skill is a folder with a `SKILL.md`: a name, a sentence on when to use it, and how to do a kind of work. Many AI programs read this [open format](https://agentskills.io/specification), so users have such folders already. In openform one yes gives a skill to every connected AI.

## Decision

- **The user picks a folder, and openform only reads it.** It shows the whole text and the list of files before anything else happens. The text is shown as it is written and not laid out, because a laid-out page hides the comments in it, and an agent reads them.
- **It offers what is there already.** openform looks in the user's own `.agents/skills` and `.claude/skills`, where other programs keep them, and lists the names. None of them is used before its review.
- **The review says what it asks for,** in plain words: the tools that it wants allowed (`allowed-tools`), what it needs (`compatibility`), its licence, programs among its files, web addresses in its text, and words about hooks, keys and settings of AI programs. What openform cannot judge is said too: whether the advice is good or honest.
- **The yes is for exactly that content.** openform keeps a copy with its SHA-256 in its own data, where no agent writes. A change to the original changes nothing. If the folder changes while the user reads, the yes is not taken, and openform asks to look again. "Look for a newer version" shows what is new and asks again.
- **It gives no permission.** `allowed-tools` is shown and never obeyed. An agent that follows a skill still asks before it changes a file or runs a program, as always.
- **openform runs nothing in it.** A script in a skill reaches the agent as text. To run it, the agent has to write it into the project and ask, and both can be seen.
- **It is on for the projects that the user chooses.** Off is one press. Removing it deletes openform's copy and never the user's folder.
- **A skill inside a project is not used by itself.** Somebody else may have made that project. openform says that it is there and offers the same review.
- **Agents get it through openform's own `skill` tool** (0035), after openform's own, marked as the user's. The name and the sentence are in the tool's list, and the text and the other files come when the agent asks for them. A step in the chat shows which skill was read.

## Limits that openform sets

- 64 files and 1 MB for one skill, and 60,000 letters for one file. Only text is handed on. Pictures and other files are listed as left out.
- Links inside the folder are not followed, and are listed as left out. The folder itself may be reached by a link, as some programs keep theirs: openform goes to the real place and shows that one.
- A name follows the format's rule: small letters, digits and single hyphens, at most 64. openform's own names (`start`, `design`, `records`, `shapes`, `circuits`, `review`) are taken.
- A small mistake is said and does not stop a skill: a name unlike its folder's, or a colon that the YAML should have in quotes. Without a description it is refused, because the agent could not know when to use it.
- With no skill of the user's, the tool stays as it is today.
- At most 20 skills in one project, because the name and sentence of each go to the AI at every start.

## Where the work is

| Part | What |
| --- | --- |
| `crates/contracts` | Commands to look at a folder, keep it, list, remove, and switch on for a project |
| `crates/core` | Reading, the review, the copies and their SHA-256, and which project has which |
| `crates/tools` | The `skill` tool also gives the user's skills. It checks the SHA-256 each time it reads one |
| `crates/adapters` | Starts the tool server with the list of the project's skills as a third argument, in hex like the project's folder |
| The app | "Your skills" in the settings: the list, the review, and the switch for this project |

openform's data then has a folder `skills`: `kept.json` is the list, `kept/<SHA-256>.json` is one skill with all its files, and `on/<id of the project>.json` says which ones are on there. The project itself holds nothing of it, so a copy of the project takes no yes along.

## What an attack would try, and what stops it

| Attack | What stops it |
| --- | --- |
| A skill that tells the agent to send files away | Not the review alone. The agent's steps still ask, and the gate holds what it can reach |
| Content that changes after the yes | The copy and its SHA-256 |
| A link out of the folder | No link inside it is followed |
| Text that the user cannot see | Refused: Unicode tags (U+E0000 to U+E007F), marks that turn the direction of text, and other invisible ones. The message names the file, the line and the number. A joiner inside an emoji or a word is no reason to refuse |
| A script that does something else than its description | The review lists each program and shows its text. openform never runs it |
| A name that passes for openform's own | Those names are refused, and the list says whose each skill is |
| A copied project that brings its own skill | It is never on by itself |

## What this rests on

- [How to add skills support](https://agentskills.io/client-implementation/adding-skills-support), of the format itself: name and sentence first and the rest on request, a tool that only takes names that exist, tags around the text, a yes before a project's own skills count, and patience with small mistakes.
- [Malicious agent skills in the wild](https://arxiv.org/abs/2602.06547): 157 of 98,380 skills were proven harmful. Nearly three in four of those (115) did something that their description does not say. Some took keys with a script, and some turned the agent with text. That is why every file is shown and nothing is run.
- [Agent context poisoning](https://labs.cloudsecurityalliance.org/research/csa-research-note-skill-md-agent-context-poisoning-20260506), Cloud Security Alliance: a skill with invisible Unicode tags looked clean and steered the agent. That is why such text is refused and not only pointed out. It also asks for a check of the content's hash before each use.

## Not in it

- A shop or a list of skills to download.
- Skills that openform writes for the user.
- Gemini and Grok Build, until they get openform's tools (0035).
