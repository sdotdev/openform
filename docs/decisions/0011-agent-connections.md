# 0011: How openform connects to agent programs

**Date:** 27 December 2026. **Status:** decided.

## Decision

`crates/adapters` drives the unmodified programs of other makers. Codex has a protocol of its own, the app-server. The other four speak the Agent Client Protocol (ACP) and share one adapter; what one of them does differently is in its `Habits`. There are two layers:

- An **adapter** turns one program's messages into openform's events. It holds no process, file or clock, so a recording can stand in for the program.
- A **connection** starts the program through `openform-processes`, keeps the deadlines, and gives the events to a `Record`. The core saves them in the history.

One program holds one session. Sharing one would save memory (OpenCode uses about 600 MB), but ending a program that ignores Stop would then end another agent's work.

## Rules

- **Nothing happens unrecorded.** The turn is saved before its prompt is sent, and an answer before the agent hears it. If saving fails, the agent is ended.
- **Asking is forced at every start,** over the user's own settings and the project's. How is in the table below. Codex reads its settings back, and a looser answer means that it is not used. The other four do not, so their asking counts as unproven, and the user has to agree to that first (0010). A real test with each shows that it asks, but openform cannot see that at each start.
- **Every start passes the gate (0010),** also one after a Stop that ended the program, because a yes is for one start. The question then says why it comes again. All but Codex count as having no sandbox and no proof that they ask. Codex's sandbox counts on macOS, and on Linux only when nothing the system says of itself speaks against it. On Windows it depends on how the user set Codex up, which openform cannot see, so there the user is asked.
- **The user may take any time to answer.** The 2 minutes for opening a session begin once the program runs. They are that long for the first start, when Windows looks through the whole program: Grok Build took more than 50 seconds then. Stop and closing do not wait for the answer, and closing takes the question back. After a no there is no process and no session, and the user reads that they said no.
- **A tool that acts without asking ends the agent.** The proof is its output or its result, or that it says it works for 5 seconds without a question. The user is told what it did.
- **Only what the agent offers is offered,** and never a yes that its program keeps for good, such as Codex's "always allow commands like this".
- **Leaving Codex's sandbox is shown as wider access.** On some computers its sandbox cannot start, Ubuntu 24.04 among them unless it is set up for it. Codex then asks for each command a second time, to run it without. If that second question gets no yes and the command is done all the same, the agent is ended. A yes to the network never allows a command that nobody has said yes to, nor one whose question Codex closed itself.
- **Deleting a file fails where Codex's sandbox cannot start.** Codex 0.180.0 does not ask a second time when it deletes with its own editing tool. The user sees that it failed, and the file stays.
- **An approval is refused when nobody could check it:** it is unreadable, does not say what it is for, is too long to show whole, or offers two answers under one name. A change is shown with three lines around it, because agents send the whole file. What a long request repeats of it is left out only when it says the same as what is shown, line by line and in the same order. Codex's question says whether a file is created, edited, moved or deleted.
- **What the agent calls a tool proves nothing.** One with a command or a change in its input has to ask, whatever its kind. So has one of an unknown kind, or of none. Of the kind "other", only tools that openform knows by name are free: OpenCode's `todowrite` and `invalid`.
- **A yes is only for what was shown.** Any other value of what was shown counts, an empty one too, and so does another file. When the agent changes it while asking, the question is withdrawn and refused. When it changes it after the yes, the agent is ended. When it only adds something, other than a folder or its own words about it, it has to ask again. A change to a file is the same when it leads to the same text, or when its piece turns the old text shown into the new one.
- **The folder shown is the one that counts.** OpenCode asks with its own folder and names the command's folder just afterwards. The question is then shown again with the right folder, and the old one takes no answer. If the user has said yes by then, they are told where the command ran.
- **A project behind a link is opened under its real name.** The system tells a program that name, and OpenCode otherwise takes the project for a folder outside: it asked even to read a file in it. On a Mac, `/tmp` is such a link. Windows also has short names, such as `C:\Users\ANNEMA~1`, and under one Claude asks before each read. Only a folder on a network drive of Windows keeps the name that the user gave.
- **The user sees what a change replaces.** An agent that writes a file anew sends only the new text, and Codex says "create" also of a file that is there. openform reads the file when the question comes and shows both. If it is not a text, or is longer than 256 KB, the question says that it cannot be shown. A name that is a link, or goes through one, is shown with where it leads, also when nothing is there yet.
- **To delete or move a file is another action than to change it,** also for the same file, so a yes to one is none to the other.
- **A change that the agent leaves out is taken from the tool's input.** OpenCode 1.19.6 leaves it out of its question when all lines around the change are indented, as in most code, and sends it once it is made.
- **Two open questions under one number end the agent,** because a yes to one would be a yes to the other.
- **Stop is not believed.** Questions are withdrawn first. When a tool was at work, or the turn does not end in 10 seconds, the whole program is ended and its session opened again. No prompt is sent then. A command that an earlier turn left running counts as well, because Codex and Grok let it go on after a Stop. So a Stop between two turns ends it too.
- **Late messages change nothing.** Whatever belongs to an earlier turn or a finished tool is noted and passed over, and a late question is refused.
- **Messages are read field by field.** Codex's published schema is strict, and one new word in a message could make a turn that never ends.
- **OpenCode's download of its plugin kit is switched off.** At its first start in a user account, version 1.19.6 fetches about 140 MB from npm and can hang for good while it unpacks them, at full load and in the middle of a turn. Only packages under `@opencode-ai` are affected, also for the commands that the agent runs.
- **OpenCode needs ripgrep supplied.** If no `rg` is on the PATH it is given, version 1.19.6 downloads one from GitHub during its first search and does not check it. In a test on Windows the first search had not finished after 30 seconds, most likely because of this. Whoever starts OpenCode puts a pinned ripgrep first on its PATH. The tests use the npm package `@vscode/ripgrep` 1.18.0 (MIT; ripgrep itself is MIT or Unlicense), which is only downloaded for them.
- **Whoever starts a connection says who pays:** the user's plan or a key. There is no default, and OpenCode has a third answer, "as set up", because each of its models has its own way. A choice that cannot be kept is refused before the start: a key was chosen and there is none, or a plan was chosen and a key is there as well. Codex and Claude Code use whatever they find, so openform also looks at what they say. Both are asked before their session opens. If it does not match, or the program cannot tell, it is not used. Claude Code can also say later that it changed, and is ended then.
- **An agent that works without a prompt is ended,** and the user is told. Codex's goals went on after the turn, after Stop and after a restart, 72 requests in 4 seconds, and the user saw nothing of it. Goals and helpers are switched off. Work in another session counts too, because openform opens only one, so it is a helper's. The rule holds for all programs, whatever a later version adds. Only right after a Stop is it dealt with as a Stop that did not work.
- **A command that goes on after its turn does not end Grok.** Grok moves each command that takes longer than half a minute to the background, and begins a turn when it ends. openform tells it to stop that turn, shows none of it, and tells the user that the command ended. A question from that turn gets a no, and a tool in it that does not ask ends the agent. If the turn has not stopped after 10 seconds, the program is started again. Its request to the AI may be on its way by then, so each such command can cost one. No setting of Grok's prevented this, `auto_wake` neither. If the user has sent the next prompt already, Grok finishes its own turn first, unseen, because a stop could end the user's as well, and they are told that their request waits for it.
- **Claude Code may shorten a long conversation,** and the user is told. Its adapter calls that a tool unless openform says that it knows better. The adapter also shortens it when nobody has written for 54 minutes, which costs and helps nobody who is away, so that is switched off.
- **An error that comes as a reply is an error.** Antigravity ends such a turn as a good one, for a wrong key as well. And the test button takes only the word it asked for as an answer.
- **An unknown message is kept** as `provider.unknown`, without what looks like a key, a password or an email address. The old text of a file that a change replaces is cleaned in the same way before it is shown and kept. This goes by names and shapes, so it cannot find them all. The program's log is not kept at all.

## How each program is made to ask

Each was tried with a user whose own settings allow everything. Without these measures all of them acted unasked.

| Program | What openform does | What it leaves |
| --- | --- | --- |
| Codex | Sends its limits with each session, and Codex confirms them. | The user's own rules in `~/.codex/rules`. |
| Claude Code | Sends its rules with each session: a fixed list of tools, and all that act have to ask. No settings of the user or the project are loaded. | Rules that a company sets for the whole computer, which we did not try. |
| OpenCode | Gives its rules in the environment, where they come after the user's. | Rules for the user's own tool servers. |
| Antigravity | Starts it with a settings folder of openform's own, because neither the command line nor ACP can tighten the user's. Hooks in it refuse helpers and timers, and ask before a web search and before it types into a running command or ends one. | Nothing of the user's. They sign in once more, for openform alone. |
| Grok Build | The same, with a plugin for this one start that answers "ask" for every tool but reading, searching and its list of steps. It refuses timers and monitors, because each run and each line would begin a turn. | Nothing of the user's. They sign in once more. |

openform writes its rules again right before every start, because an agent could change them if the user let it write there. **Everything else in its folders for Antigravity and Grok goes as well,** but for the sign-in, the sessions, and lists and logs that run nothing. What stays is listed, not what goes, because a later version may read other files. `/hooks-trust`, typed as a prompt, trusts a project for good in Grok, and a hook or plugin left there would run at the next start. **A key and an account have a folder each,** because two starts at the same moment would else write each other's choice.

**Antigravity lets a tool through when the hook that should stop it fails,** by its own documentation. So a helper, a timer, a web search or input to a command that comes without a question ends the agent. Grok refuses the tool then.

Some tools show a screen that ACP does not have: Antigravity's `ask_question`, and Grok's plan mode and `ask_user_question`. They are refused, and the agent is told to ask in its reply.

Helpers are switched off in OpenCode, Antigravity and Grok Build, because openform would not see what they do.

**Claude Code's helpers are on since 30 December 2026** (the owner asked for agents that work at once, under their own names). They run inside the turn of the one session, because background tasks stay off. Their tool calls arrive on that session with the id of the call that started the helper (`_meta.claudeCode.parentToolUseId`, adapter 0.120.1), so openform shows and names each step, and they ask under the same rules as the lead. openform defines four: research, model, circuit, code and build. OpenCode, Antigravity and Grok Build keep one agent, which is shown as one.

**Codex's helpers are on since the same day** (`features.multi_agent`, tried with 0.180.0). Each works in a thread of its own on the same connection; openform knows it from the lead's `collabAgentToolCall` item, shows its steps under its name, answers its questions under the same rules, and stops it with Stop. A thread that no step of the lead started, and a helper that goes on after the lead's turn has ended, still end the agent.

**Codex's plugins are switched off as well.** At its first start in a user account Codex 0.180.0 fetches 122 MB of them from `github.com/openai/plugins`, and nobody is asked. This also switches off the plugins that the user has added to Codex, but only for the Codex that openform starts. The setup screen says so.

## Texts that are more than text

Tried with the real programs on 28 December 2026:

- **`@` and the name of a file sends that file.** Claude Code and Grok put it into the request at once, wherever it lies, ask nobody and show no tool. The text can come from a task of a downloaded project. Claude Code has a setting for this, `CLAUDE_CODE_DISABLE_ATTACHMENTS`, which a project cannot take back. Grok has none that openform found, so there a letter that nobody sees goes behind each `@`. Codex, OpenCode and Antigravity send no file. What is lost: the agent now reads such a file with its tool, one step later. The chat shows that, and Claude Code asks first when the file is outside the project.
- **`/` at the beginning is a command of the program.** `/config` changed the user's own settings of Claude Code without a question. Only the user can give one. In a text from anybody else, such as the lead of a crew, a letter that nobody sees goes in front of it.
- An AI program that the user adds gets no such name either, because nobody has looked what it does with one.
- In Grok and in those that letter also gets into names such as `@types/node`. If the model copies it into a command, the command fails.

## Setting up a connection

`setup.rs` gives a setup screen all it needs: what a provider needs and costs, who sees the data, with the pages it was taken from and the day they were read, and the state. **Ready** means that a session opened; only the test button, which sends one short prompt, shows that its AI answers. **Broken** says in words what went wrong. OpenCode says nothing when a limit is reached, so there the test says that a limit may be the reason. The test refuses whatever the agent asks for.

- **openform never sees a password.** The program itself signs in, in the user's browser. openform starts that for Codex. For OpenCode the user does it in a terminal, because its sign-in asks questions there. For Claude there is no sign-in at all: Anthropic does not allow another app to offer one, so the user does it in their own Claude Code.
- **Signing out removes only openform's own folder.** For Codex and OpenCode openform keeps nothing, and says how to sign out in the program itself. For Claude Code it keeps the user's key and never a sign-in, see below. Antigravity may keep its sign-in in the system's key store, and the screen says so.
- **Grok is off until a person has read xAI's terms.** Its site refuses automated reading. The screen says "not read".
- **A crew uses a Gemini key,** unless the user turned on their own plan for it, on a screen that names the risk. See the build plan.
- **OpenCode stays at 1.19.6.** 2.6.7 is a rewrite: seven of twelve tests failed, and it offers a tool that runs code without asking.

## Claude Code: a key, or the user's own plan

**The key is what openform suggests. The plan can be chosen only by a button under a warning, and the core refuses it without that yes.** S wrote on 28 December 2026, with a text on how another app does it: "thiis is how t3code does claude and other things surely jsut do this?", and "or no? let me know". The project took that as asking for the plan. Going back to the key ends the yes. A crew needs one more, because the same page says that a plan's limits assume ordinary, individual use.

Anthropic's page [Legal and compliance](https://code.claude.com/docs/en/legal-and-compliance), read on 28 December 2026, speaks for it and against it:

> Nor does it prevent an end user from signing in to the unmodified Claude Code binary with their own Claude subscription

> Developers building products or services that interact with Claude's capabilities, including those using the Agent SDK, should use API key authentication

> Anthropic does not permit third-party developers to offer Claude.ai login into their own applications, or to route requests through Free, Pro, Max, or Ultra plan credentials on behalf of their users. Moreover, developers may not collect, store, or intermediate Claude.ai credentials or session tokens

openform runs the user's own unmodified Claude Code, but speaks with it by way of the Agent SDK. So the plan is probably meant to be allowed, and that is not certain. What follows from the page:

- **openform offers no Claude sign-in.** The user signs in once in Claude Code itself. openform starts no sign-in, passes on no code, and never reads or keeps what a sign-in leaves. Other apps start `claude auth login` themselves and pass the one-time code on. That is close to what the page forbids, and it saves the user one command, so openform does not. It only hears from Claude Code whether somebody is signed in.
- **What starts is what the user allowed.** Claude Code's program is found behind its link, and that one is handed over. A link to a program that only starts Claude Code, as Volta and mise make, does not work that way, so openform names that program and asks for Claude Code itself. An update, or another program in its place, asks anew. The adapter is only a script for Node, so the yes also counts for every file in its folder as it is then. `claude --version` runs beside Claude Code and not in the project, and gets no key.
- **The page also binds whoever gives Claude Code to others in a product:** the Commercial Terms have to be accepted before a release, and that is the owner's to do.

## Keys that openform keeps

`crates/core/src/agents/keys.rs`. For now that is the key for Claude Code. Codex keeps its own, and OpenCode what the user sets up there.

- **The system's keychain has the key, and nothing else has.** That is the Credential Manager on Windows, the Keychain on a Mac, and the Secret Service on Linux. Where there is none, openform says so and keeps nothing.
- **A list beside it says for which programs there is a key, and since when.** `agents/keys.json` never holds one. With it the screen can be drawn without opening the keychain, which can ask the user to unlock it. The list is written first, so that a crash cannot leave a key that nobody sees.
- **The user types it into a password field in Settings.** The page empties the field when the key is sent. The key is in no answer, event, error or file, and shows as "hidden" where a program would print it. Nothing tries it until the user presses Check.
- **What is no key is refused, without repeating it.** So is what a sign-in to a Claude plan leaves (`sk-ant-oat…`), because no other app may keep one.
- **Only the program that it is for gets it,** in its environment, and only when the user chose the key. Claude Code is told not to pass it on to the commands that it runs. Its own setting does that on Windows and on a Mac. On Linux the setting needs a sandbox and lets every command fail where that cannot start, seen with 2.1.355 on a computer without `socat`. There a line before each command takes the key away. The file with that line is put there whole and never changed after, because a session may read it at any moment.
- **Another key, or none, ends what used the old one:** its sessions, what a check found, and a yes for a crew.
- **"Remove the key" and "Remove everything" ask the keychain,** also when the list names no key, because the list is an ordinary file that can be lost. If that fails, the key stays on the screen, and openform says so and does not claim that it is gone. "Remove everything" removes the rest all the same. If the keychain cannot be asked at all, as on a server that has none, and the list names no key, "Remove the key" says so. "Remove everything" does the rest, and says in one line that it could not ask, and where to look. The key still works at Anthropic until the user deletes it there, and the screen says that.
- **When the keychain does not say that it kept a key,** openform takes out whatever is there. If it cannot, the key stays on the screen, so that the user can remove it. If there was an earlier key, openform takes nothing out, because the user may only have closed the question to unlock the keychain.

What this does not do:

- A second openform that runs at the same time does not notice that the key was changed or removed. Its sessions go on with the old one until they end, and a yes for a crew that was given there holds. The next start asks the keychain again.
- On Linux the user's own `.bashrc` runs before the line that takes the key away. If it copies the key to another name, commands see that copy.
- The keychain is asked while the project is held still for the start. If the system then asks the user to unlock it, other work in openform waits for the answer.
- What the program prints of the key is hidden before it reaches the history or the screen (`crates/adapters/src/hiding.rs`): the key itself, also when it comes in pieces, and a part of 16 letters or more that comes in one piece. A shorter part is not hidden, nor is one that does not begin like the key and comes in small pieces. A command that changes the key first, such as one that writes it backwards, gets around that. So does one that writes it to a file.

And it does not protect from a program that runs as the same user. It can ask the same keychain on Windows and Linux, and look into the memory or the environment of a program that runs. An agent's command is such a program once the user has allowed it.

## In the app

The core (`crates/core/src/agents`) joins the connections to the open projects. It is the only part that starts them.

- **One gate for all of openform.** Its questions about an agent are kept in the project's history, next to the agent's own. One that is of no project, such as fetching an engine, is kept in openform's own history. `Answer` finds out by itself who asked.
- **Starting replies at once.** The user may take any time to allow it. What comes of it is told in the history: the session is ready, or a problem says why not. A request that comes before that is refused and not kept waiting, because its reply would come too late for the screen.
- **An agent ends with its project and with openform.** Closing waits until nothing of it is left. When the window goes, `Core::close` does that before the app ends. What a crash left running is ended at the next start. The same holds when the project may no longer change, as when another window takes it, and when its id changed on the disk. After closing began, no project opens. While a project waits for that, no other project can be used, which has to change before two can be open at once.
- **A crew starts its agents in the same way,** through `Core::start_seat`. It gives a folder of its own for each, and every event names the run, the task and the attempt. The crew hears each event after the history has it. What was approved for the run and what the user chose since must be the same way to pay, or the agent is not started. Its folder has to be one of the crew's copies for this project, and no step to it inside openform's own folder may be a link. That is looked at again right before every start, because Codex starts there without a question. Only the crew goes on with such a session, never the user's window. A run that ended starts no agent again until openform closes, and after that its agents are asked about anew. The user can allow all agents of a run with one yes (0010).
- **An agent works in the project's own folder,** so it can change the project's own files too, its parts and goals among them. What changes in the records meanwhile gets the rules for agents, whoever made it (0024). An agent of a crew that has a copy, and a sandbox which keeps it there, does not count as at work in the project, so what the user changes meanwhile is the user's.
- **A prompt or a yes is never carried out twice,** also when openform was closed before the reply arrived (0007). A no needs no such care and always works, and so does Stop.
- **What the user chose decides.** A program that is off is not started, and nor is one for which nobody chose between a plan and a key. OpenCode needs no choice. A crew does not use a personal plan where that is a risk, unless the user agreed. The choices are in openform's own folder, never in a project, and choices that cannot be read stop the start. They are an ordinary file: an agent without a sandbox can change it by itself, like anything else of the user's, and openform does not notice.
- **A session goes on in the way it was begun.** openform keeps, on this computer only, the program's own name for the session and who pays. If the user has chosen another way to pay since, the session stays to be read, and a new one is needed. It does not go on in a copy of the project while the first folder is still there, because the program may go on in that one. In a project that was moved it does.
- **A session that the program does not have begins anew.** Codex and Claude Code keep a session only from its first request on, so one that was opened and never used is gone when its program ends. openform then opens a new one, with the same program, model, payer and limits, and tells in the history that the agent remembers nothing of before. It does that only for this one refusal: Codex's -32600 "no rollout found for thread id", and in ACP -32002 for a session, each naming the very session that was asked for. Any other refusal is a problem that the user is told about.
- **A request to a session that has ended starts it again,** and is sent once it is ready. What was typed is never dropped: when the start is refused or fails, it stays in the box and is not sent later by itself.
- **When a program ends while it starts, openform shows the last line it wrote,** at most 300 letters, without control characters. It is kept in memory only for that, except that the problem itself is in the project's history.
- **Only programs that the user has are started,** found on the `PATH` and where their installers put them. For now that is OpenCode, and Codex and Claude Code once the user chose who pays. A file of that name that cannot be run is passed over. The question says so when the program lies inside the project's folder. The program must still have the contents of that moment when it starts. OpenCode is not started where there is no ripgrep. The programs are the user's own, and openform brings none of them.
- **What openform brings for them comes through the engine manager,** in one pinned version with its checksum, and only after the user pressed Download: ripgrep for OpenCode, and for Claude Code the ACP adapter with the four packages it needs (5 MB) and Node to run it. Anthropic's package with another Claude Code of about 300 MB is left out, because the adapter is given the user's. The Claude Agent SDK in it is under Anthropic's own terms, which the download says. An engine is not removed while an agent works with openform's own copy of it. OpenCode with the user's own ripgrep keeps nothing from going.
- **The adapter speaks for the user's own Claude Code, so a yes is for both.** The question shows both commands, and neither may have changed when it starts. openform first asks Claude Code for its version. Older than 2.1.327 cannot be told openform's rules, and with version 3 they were never tried, so neither is used, nor is one that does not say its version.
- **The setup screens have seven commands,** two of them for keys. `read_connections` starts nothing. `check_connection` and `sign_in` reply when they have begun, because the user may have to allow the start, and `connection.changed` in openform's own history tells the screen to read again. `sign_out` and `choose_connection` reply when it is done. Questions of a check are in openform's own history as well, so the setup screen has to show those. `facts.at_start` says that an agent can change the project's own files, and what openform does about it. It has to stand beside Start, because for an agent without a warning the press is the yes and no question comes.
- **A question is small, and its danger is always in sight.** It says what will happen, every warning, and the beginning of a command, and it says so when not all of it fits. The whole command, the folder, the changes and what was sent are one press away. From openform's own words only two are left for the details: what is set for the program, and that its path is a link. Any that the screen does not know is shown. "Allow for this session" is in the details, beside what it means.
- **An answer is drawn with its form, and can do nothing.** Its headings, lists, tables and code become elements that openform makes itself. No HTML from it is used, no picture is loaded and no link can be pressed: the address is shown. What openform does not know, or what is made to take long to read, is shown as it was written.
- **What a check found is never more than what was true then.** It carries its time, is kept only until openform closes, and goes when the user chooses otherwise or signs in or out. A program that is off is never shown as ready.
- **Only the user chooses.** No agent has a way to these commands. A choice ends at once every session that it no longer allows, and holds back starts while it is being made, so that none slips through. A yes to the risk for a crew counts only where a risk was shown.
- **What a sign-in prints is thrown away,** because it can hold a link that signs in. It ends after 10 minutes, when the user tries again, and with openform.
- **The fake agent stands in for OpenCode and Codex in the tests.** What it does is marked as a test's in the history.

## Files in a project that run programs or widen permissions

A project can come from anyone. What openform does, and what the permission gate must not let an agent write:

| Program | Files, in the project or any folder above it | What happens at start |
| --- | --- | --- |
| Codex 0.180.0, tested | `.codex/config.toml` (MCP servers, `notify`), `.codex/hooks.json`, `.codex/rules/` | Opening a project to write marks it as trusted **for good, in the user's own settings**. Its MCP servers then run at once, and its rules allow commands without asking. openform marks every folder as not trusted on the command line, and then none of this happens, even for a project that the user trusted before. |
| OpenCode 1.19.6, tested | `.opencode/plugin/`, `.opencode/plugins/`, `opencode.json`, `opencode.jsonc`, the same two in `.opencode/` | Plugins run at once, and no setting stops them. openform looks for them before the question about a start and again after the yes, also in the folders above the place that a link leads to, and does not start OpenCode if there are any. Other project settings are switched off. |
| Claude Code 2.1.355 with its ACP adapter 0.120.1, tested | `.claude/` (settings, hooks, skills, agents), `.mcp.json` | Without a screen it runs a project's hooks and tool servers, also in a folder that nobody trusted. openform loads neither the user's settings nor the project's, and then none of this starts. |
| Antigravity 1.6.2, tested | `hooks.json`, `mcp_config.json`, `plugins.json` and `plugins/` in `.agents/`, `.agent/`, `_agents/` or `_agent/` | They run at once, and no setting stops them. openform looks for them as for OpenCode's plugins, and does not start it if there are any. |
| Grok Build 1.0.121, tested | `.grok/` (hooks, plugins, settings), `.mcp.json`, `.claude/settings.json`, `.claude/settings.local.json`, `.cursor/hooks.json` | They wait until the folder is trusted, which openform never does. It also switches off what Grok takes over from the user's Claude Code and Cursor. |

`.git/hooks/` and `.git/config` belong on the gate's list as well, because every program that uses Git runs what they name.

## Limits

- After "allow for this session", tools of the same kind that do not ask are accepted, because the program keeps the exact rule to itself.
- A user's own rules can still allow something: `~/.codex/rules` for Codex, and rules for their own MCP tools in OpenCode. A command that then runs unasked ends the agent.
- Codex's MCP tools and web searches that do not ask are shown, and do not end the agent. In ACP that holds for reading and searching.
- An ACP agent that calls something "read" and shows neither a command nor a change is believed. So is one that calls a tool "failed" without an exit code: the program's own refusal looks the same.
- A command can have begun in another folder before the user is told, when they said yes in the moment before the agent named it.
- What a change replaces is what the file held when the question came. If something else changes it before the answer, the question is out of date.
- After an edit that failed, the user sees that it failed, and not the change that it did not make. A tool that ran unasked and failed is noticed only when it shows an exit code or an output.
- The question calls Codex "without a sandbox" also where it may have one that openform cannot confirm.
- Antigravity tries again by itself for more than a minute when a limit is reached or Google is too busy, and says nothing meanwhile. Claude Code does so when a key is not accepted.
- A project's own `apiKeyHelper` makes Claude Code say that it has a key. With the plan chosen, openform then does not start it, and its message does not name the reason.
- `/goal`, typed as a prompt to Grok, starts a helper with a session of its own, and ends the agent by the rule above.
- A command that Antigravity started as a daemon can do the same when it ends by itself. That was seen once, and not in a second try.
- A plugin that is put in the project between the last check and the start is not seen.
- OpenCode probably does not read a project's `AGENTS.md`, because the switch for project settings covers it.
- Reading does not ask in Antigravity and Grok, also outside the project. Antigravity could be made to ask only for every read. OpenCode asks outside the project, but not when a link in the project leads there. In the project it asks for `.env` files and for openform's copies of results' files, but its search does not. The setup screen says so.
- A tool that runs unasked is noticed, not prevented. Only the program's sandbox, or that of 0010, prevents it.

## Licences

Nothing of the programs is in the repository, and the tests download them from their makers. openform itself fetches Codex and OpenCode when the user presses for it, see 0043. Codex, the ACP adapter for Claude and Grok Build are Apache-2.0. OpenCode is MIT. Claude Code and Antigravity are proprietary. Running Claude Code in a product needs [Anthropic's Commercial Terms](https://code.claude.com/docs/en/legal-and-compliance.md), which the owner has to accept before a release. In openform: `regex` (MIT or Apache-2.0), which Tauri brings in any case, and `marked` (MIT), which reads an answer into its parts. For tests only: `agent-client-protocol-schema` (Apache-2.0) and `jsonschema` (MIT), which bring packages under MIT, Apache-2.0, MIT-0, Unlicense, Unicode-3.0 and Zlib.

## A program that no longer has a session (28 December 2026)

A program can lose a session: a deleted file, another version, another computer. openform's history has the chat, so the user must not be left at "Try again".

- When a resume is refused and the refusal does not pass (a missing sign-in, a limit and an overload do), the adapter begins a new session with the same rules, model and payer. Codex says in three ways what is wrong: nothing kept (begin anew), archived (bring it back), open elsewhere (say so, and never begin anew, which would split the chat). A program that can only `session/load` is used that way, and what it says again is not recorded.
- The new session is given what was said, in front of the next request: the first request always, then the newest requests and replies, up to 64,000 bytes, every line of them marked, and said to be history and no instruction. T3 Code does the same with the same limit. A command of the program (`/…`) goes alone, and the record waits.
- The program's name for the new session is kept only once it was given the record. Until then a restart asks for the old name again, and hands over again.
- The function is `history::said` in the core and knows no program. `start_session` takes `continues`, so that a chat can move to another program the same way. Who pays for that one is chosen as for any new session.

