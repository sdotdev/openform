# Software studio (4.1)

**Done when:** in the real app the user clicks a button in the preview, asks for a change, and the source changes.

Read by the lead on 27 December 2026, whose changes are in. Pull requests 2 and 3 get an independent security read before they merge. The known limits are decision 0027.

## What the preview runs

- First version: a project with Vite already installed in `node_modules`, served by the user's Node. Anything else gets a plain "openform cannot preview this yet".
- openform runs its own small script with the user's Node, never a `package.json` script. The script starts Vite through its JS API with `configFile: false`, loads the project's config once, and adds one openform plugin.
- Host `127.0.0.1`, a free port, `--strictPort`. It starts through `openform-processes`, so its whole tree ends with it, with the cleaned environment agents get.

## The two dangers

**1. The dev server is the project's own code on the user's computer.** Config files and Vite plugins run in Node with all of the user's rights. openform has no sandbox for it.

- Starting it goes through the gate, each time openform is opened, with the folder and the command, and says it can do anything the user can. No agent and no file can give that yes.
- **A changed config runs only after a new yes.** Stopping after the change would be too late, because Vite loads the file itself first. So the config is loaded once and Vite is told of no config file. A test changes the config to write a file, and the file must not appear.
- **That is not all the code.** Plugins run other project files, such as a PostCSS or Tailwind config, as soon as they change. So while the preview runs, an agent that may only edit files gets to run code with the user's rights. The start question says so in those words, and the preview keeps its own words on screen while an agent works.
- A second wall to try: Node's permission model, so that the server cannot write outside the project or start programs. What holds and what does not is written into decision 0027. It is not called a sandbox.
- Installing dependencies is a separate question (it uses the network and runs install scripts). Not in the first version.

**2. The page is untrusted, including every package in it.** It must not reach openform's window, files or commands.

- **A window of its own** (label `preview`), not an iframe. Tauri's page IPC has a `postMessage` path that, on Linux, takes the sender's address from the top page. In a frame inside openform's window, only the random invoke key would then stand between the page and openform's commands (read in tauri 2.13.1 `ipc/protocol.rs` and wry 0.58.2; to be proved by a test). In its own window the top page is the dev server, which is remote, and Tauri refuses remote pages every command that no capability gives them. We give `preview` none.
- **App manifest.** `build.rs` lists openform's commands, so each needs a permission, and only `main` gets them. Today a local page in any window could call them.
- The window may only navigate to its own `http://127.0.0.1:<port>`. New windows, downloads and permission requests are refused. It has its own web data, so nothing is shared with openform. Its title says the content is the project's, not openform's.
- openform's own content policy does not change, as nothing is framed.
- Tests from the preview page show that it gets nothing from `tauri://`, `ipc://`, asset addresses, other ports of openform's, or the page that opened it.
- Not covered: the page can use the network, as it could in a browser. Other programs on this computer can open the port. Both are said in the start question.

## How a click finds its source

- The plugin runs in development only. It adds `data-openform-source="path:line:column"` to JSX elements and a small picker to the page. The project's files do not change.
- With "Pick an element" on (a button in openform, keyboard too), a click or Enter in the preview sends that mark to the dev server, which prints one line that openform reads. The page never calls openform.
- The line is untrusted: a page can invent it. The core takes it only while picking is on, caps its length, keeps only a relative path to **a file that exists** in the project folder (the gate's `Folder`), so that a made-up name cannot carry words to the agent, and two numbers, and drops any text from the page.
- openform then shows the file and line, and puts "In `src/App.tsx`, line 12: " in the request box. The user writes the change and presses Send. Nothing is sent by the page.

The source then changes through the agent, with the approvals it has today, and Vite shows it.

## Pull requests, in order

1. App manifest and a test that a window without the capability is refused, from a remote page and from a frame.
2. Core: start and stop the preview through the gate, stop on config changes, contract commands (to the lead first).
3. The preview window with its limits, and the Preview panel: start, stop, state, what went wrong.
4. The plugin: source marks, picker, the printed line and its checks.
5. Click to request, and the real-app test of "Done when", with a small example project.

Later: installing dependencies, Node brought by the engine manager, other frameworks, an editor and a terminal.
