# 0011: How openform connects to agent programs

**Date:** 27 December 2026. **Status:** decided.

## Decision

`crates/adapters` drives the unmodified programs of other makers: Codex 0.180.0 through its app-server, and OpenCode 1.19.6 through the Agent Client Protocol (ACP). It has two layers:

- An **adapter** turns one program's messages into openform's events. It holds no process, file or clock, so a recording can stand in for the program.
- A **connection** starts the program through `openform-processes`, keeps the deadlines, and gives the events to a `Record`. The core will save them in the history.

One program holds one session. Sharing one would save memory (OpenCode uses about 600 MB), but ending a program that ignores Stop would then end another agent's work.

## Rules

- **Nothing happens unrecorded.** The turn is saved before its prompt is sent, and an answer before the agent hears it. If saving fails, the agent is ended.
- **Asking is forced at every start,** over the user's own settings and the project's. Codex reads its settings back, and a looser answer means that it is not used. OpenCode does not, so its asking counts as unproven, and the user has to agree to that first (0010).
- **Every start passes the gate (0010),** also one after a Stop that ended the program, because a yes is for one start. The question then says why it comes again. OpenCode counts as having no sandbox and no proof that it asks. Codex's sandbox counts on macOS, and on Linux only when nothing the system says of itself speaks against it. On Windows it depends on how the user set Codex up, which openform cannot see, so there the user is asked.
- **The user may take any time to answer.** The 50 seconds for opening a session begin once the program runs. Stop and closing do not wait for the answer, and closing takes the question back. After a no there is no process and no session, and the user reads that they said no.
- **A tool that acts without asking ends the agent.** The proof is its output or its result, or that it says it works for 5 seconds without a question. The user is told what it did.
- **Only what the agent offers is offered,** and never a yes that its program keeps for good, such as Codex's "always allow commands like this".
- **Leaving Codex's sandbox is shown as wider access.** On some computers its sandbox cannot start, Ubuntu 24.04 among them unless it is set up for it. Codex then asks for each command a second time, to run it without. If that second question gets no yes and the command is done all the same, the agent is ended. A yes to the network never allows a command that nobody has said yes to, nor one whose question Codex closed itself.
- **Deleting a file fails where Codex's sandbox cannot start.** Codex 0.180.0 does not ask a second time when it deletes with its own editing tool. The user sees that it failed, and the file stays.
- **An approval is refused when nobody could check it:** it is unreadable, does not say what it is for, is too long to show whole, or offers two answers under one name. A change is shown with three lines around it, because agents send the whole file. What a long request repeats of it is left out only when it says the same as what is shown, line by line and in the same order. Codex's question says whether a file is created, edited, moved or deleted.
- **What the agent calls a tool proves nothing.** One with a command or a change in its input has to ask, whatever its kind. So has one of an unknown kind, or of none. Of the kind "other", only tools that openform knows by name are free: OpenCode's `todowrite` and `invalid`.
- **A yes is only for what was shown.** Any other value of what was shown counts, an empty one too, and so does another file. When the agent changes it while asking, the question is withdrawn and refused. When it changes it after the yes, the agent is ended. When it only adds something, other than a folder or its own words about it, it has to ask again. A change to a file is the same when it leads to the same text, or when its piece turns the old text shown into the new one.
- **The folder shown is the one that counts.** OpenCode asks with its own folder and names the command's folder just afterwards. The question is then shown again with the right folder, and the old one takes no answer. If the user has said yes by then, they are told where the command ran.
- **A project behind a link is opened under its real name,** except on Windows. The system tells a program that name, and OpenCode otherwise takes the project for a folder outside: it asked even to read a file in it. On a Mac, `/tmp` is such a link.
- **To delete or move a file is another action than to change it,** also for the same file, so a yes to one is none to the other.
- **A change that the agent leaves out is taken from the tool's input.** OpenCode 1.19.6 leaves it out of its question when all lines around the change are indented, as in most code, and sends it once it is made.
- **Two open questions under one number end the agent,** because a yes to one would be a yes to the other.
- **Stop is not believed.** Questions are withdrawn first. When a tool was at work, or the turn does not end in 10 seconds, the whole program is ended and its session opened again. No prompt is sent then.
- **Late messages change nothing.** Whatever belongs to another session, an earlier turn or a finished tool is noted and passed over, and a late question is refused.
- **Messages are read field by field.** Codex's published schema is strict, and one new word in a message could make a turn that never ends.
- **OpenCode's download of its plugin kit is switched off.** At its first start in a user account, version 1.19.6 fetches about 140 MB from npm and can hang for good while it unpacks them, at full load and in the middle of a turn. Only packages under `@opencode-ai` are affected, also for the commands that the agent runs.
- **OpenCode needs ripgrep supplied.** If no `rg` is on the PATH it is given, version 1.19.6 downloads one from GitHub during its first search and does not check it. In a test on Windows the first search had not finished after 30 seconds, most likely because of this. Whoever starts OpenCode puts a pinned ripgrep first on its PATH. The tests use the npm package `@vscode/ripgrep` 1.18.0 (MIT; ripgrep itself is MIT or Unlicense), which is only downloaded for them.
- **An unknown message is kept** as `provider.unknown`, without what looks like a key, a password or an email address. This goes by names and shapes, so it cannot find them all. The program's log is not kept at all.

## Files in a project that run programs or widen permissions

A project can come from anyone. What openform does, and what the permission gate must not let an agent write:

| Program | Files, in the project or any folder above it | What happens at start |
| --- | --- | --- |
| Codex 0.180.0, tested | `.codex/config.toml` (MCP servers, `notify`), `.codex/hooks.json`, `.codex/rules/` | Opening a project to write marks it as trusted **for good, in the user's own settings**. Its MCP servers then run at once, and its rules allow commands without asking. openform marks every folder as not trusted on the command line, and then none of this happens, even for a project that the user trusted before. |
| OpenCode 1.19.6, tested | `.opencode/plugin/`, `.opencode/plugins/`, `opencode.json`, `opencode.jsonc`, the same two in `.opencode/` | Plugins run at once, and no setting stops them. openform looks for them before the question about a start and again after the yes, also in the folders above the place that a link leads to, and does not start OpenCode if there are any. Other project settings are switched off. |
| Claude Code, from its [documentation](https://code.claude.com/docs/en/permissions.md) | `.claude/` (settings, hooks, skills, agents), `.mcp.json` | Without a screen it runs a project's hooks and MCP servers, also in a folder that nobody trusted. `--setting-sources user` leaves them out. |
| Grok Build, from its [documentation](https://github.com/xai-org/grok-build/blob/main/crates/codegen/xai-grok-pager/docs/user-guide/10-hooks.md) | `.grok/` (hooks, plugins, settings), `.mcp.json`, `.claude/settings.json`, `.claude/settings.local.json`, `.cursor/hooks.json` | They wait until the folder is trusted. Never pass `--trust`, which is kept for good. |

`.git/hooks/` and `.git/config` belong on the gate's list as well, because every program that uses Git runs what they name. The last two rows are not tested. That belongs to the packages that add those programs.

## Limits

- After "allow for this session", tools of the same kind that do not ask are accepted, because the program keeps the exact rule to itself.
- A user's own rules can still allow something: `~/.codex/rules` for Codex, and rules for their own MCP tools in OpenCode. A command that then runs unasked ends the agent.
- Codex's MCP tools and web searches that do not ask are shown, and do not end the agent. In ACP that holds for reading and searching.
- An ACP agent that calls something "read" and shows neither a command nor a change is believed. So is one that calls a tool "failed" without an exit code: the program's own refusal looks the same.
- A command can have begun in another folder before the user is told, when they said yes in the moment before the agent named it.
- A change that is taken from the input shows the new text of a file that is written anew, and not what it replaces.
- The question calls Codex "without a sandbox" also where it may have one that openform cannot confirm.
- A plugin that is put in the project between the last check and the start is not seen.
- OpenCode's helpers of its own are switched off, because openform would not see what they do. It probably does not read a project's `AGENTS.md` either, because the switch for project settings covers it.
- A tool that runs unasked is noticed, not prevented. Only the program's sandbox, or that of 0010, prevents it.

## Licences

Nothing of the programs is in the repository. In openform: `regex` (MIT or Apache-2.0), which Tauri brings in any case. For tests only: `agent-client-protocol-schema` (Apache-2.0) and `jsonschema` (MIT), which bring packages under MIT, Apache-2.0, MIT-0, Unlicense, Unicode-3.0 and Zlib.
