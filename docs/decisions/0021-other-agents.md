# 0021: Agents that openform does not know

**Date:** 27 December 2026. **Status:** decided.

## Decision

Any program that speaks ACP can join, from the public list or by its path, with no code of its own. It uses the same adapter as the five known ones (0011) and passes the same gate (0010). openform promises less for it, and says so before the first start.

## Rules

- **The list is only a list.** It comes from the [ACP registry](https://agentclientprotocol.com/registry), whose keepers take in what publishers send. openform shows the name, version, publisher and licence as claims, not as facts it checked.
- **What the user reads is all there is.** An entry is left out, with the reason, when it has letters that cannot be seen, an address without https, a program outside its own archive, no exact version, another version than the one that its package starts, more words or a longer name than a person would read, or a setting that is not its own, such as `PATH`, `NODE_OPTIONS`, or one about proxies and certificates. One bad entry does not hide the others.
- **A yes is for one exact agent.** The version, publisher, licence, download, command, settings, keys and checksum are kept with it. When one of them is different, openform names what changed and asks again.
- **A missing checksum is said.** With `npx` and `uvx` there is never one: they fetch the package, and all that it needs, by themselves, and it can run code while it installs. So only one exact version of a package of the public registries is taken, never a tag, a range, an address or a name on GitHub.
- **An agent added by hand is known by its program file.** When that file changes, openform asks again. It does not notice a change in a file that the program loads, and says so.
- **There is no sandbox,** and the first question says: "This program can read and change anything your account can". openform cannot confirm either that the agent asks before it acts. When it sees a tool that did not ask, it ends the agent, but the tool has run by then. What an agent does without a word is never seen.
- **It gets no key** but the ones that the user picked for it, by name.
- **It cannot pass for another.** Its name in the history begins with `other/`, every place that names it says "(added by you)", whatever it is called, and what it says of itself is not used.
- **It gets openform's own tools,** and openform checks that a step that names one of them really was one (0035).
- **openform does nothing for it.** ACP lets a client read, write and run things for the agent. openform offers none of that, and refuses it.

- **A package is never taken from the project.** `npx` starts a package of the same name and version that lies in the project's `node_modules`, and obeys the project's `.npmrc`. A project can come from anyone. So openform points it at an empty folder of its own, and starts `uvx` without the settings of any folder. That leaves out the user's own uv settings as well, such as a company's package server.
- **Nor is what starts it.** `npx` puts `node_modules/.bin` of the folder that it is started in, and of every folder above, first on the `PATH`. A project with its own `node` or `sh` there would run in the place of the agent. So `npx`, `uvx` and every program that the user added by its path, which can be `npx` too, start in the empty folder, and not at all when something that they would run lies there. ACP tells the agent which folder to work in, and the question names it. In a crew the user is then asked for each such agent.

## In the app

- **The list is fetched only when the user opens it or asks for it,** over https from the registry's own address. The press is recorded, and `Gate::read_by_hand` allows that one host and nothing else, also when the server sends openform on to another. It is kept, with its time. One that cannot be read does not take the place of the one before.
- **Reading about an agent and adding it are two steps.** `describe_agent` gives everything that the yes is for, with a fingerprint of it. `add_agent` finds it all out again and refuses when the fingerprint is another. Only the user sends these commands: they come from the window alone, no tool that an agent gets leads to them, and none may be added that does.
- **A program that was added by its path is compared at every start.** That holds as well when openform starts it again by itself after a Stop. If its file changed, it is not started until the user adds it again.
- **After that it is one more connection,** `other/` and its short name, and it is on. A new yes ends the sessions that the old one started, and removing it ends them all.
- **No key yet.** A yes that names keys is refused, because openform hands keys only to the programs it knows. `keys` holds names and never a key, and the refusal does not repeat them. The screen says never to type a key among the words that follow the program, because those are shown and kept as they are.
- **An archive is described and not installed,** and the user reads how to go on: install it from its maker and add it by its path. The engine manager downloads only what openform itself has pinned, with its size, and the registry gives no size.

## The screen

"Add another AI program" is closed at the end of the AI connections in Settings. The list is fetched the first time the user opens it, and after that only when they press Refresh. The warnings come first, then everything that the yes is for, and "Do not add it" has the focus. Letters that hide or turn text are shown as codes. An added program is one more card with a button to remove it.

## Not done yet

Keys, and archives.

What was blocked and what was not: [findings 2.2](../findings/2.2.md).
