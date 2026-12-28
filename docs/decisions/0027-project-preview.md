# 0027: The preview of a project's own pages

**Date:** 27 December 2026. **Status:** decided for the windows. The preview itself is being built (`docs/briefs/software-studio.md`).

A preview runs two things openform did not write: the project's dev server, and the page it serves.

## Decision

- **Only the window `main` may call openform's commands.** `build.rs` lists them, so each needs a permission, and only `main` is given any. The smoke test opens another window with openform's own page and one with a page from a local server, on every system it runs on, and both must be refused.
- **The preview gets a window of its own, not a frame.** Tauri's page IPC has a path that, on Linux, takes the sender's address from the top page, so a frame in openform's window would be held off by the invoke key alone.
- **A changed config runs only after a new yes.** What Vite reads first (the configs, what they name by a path of their own, PostCSS and Tailwind configs, `package.json`, Vite's way in) is kept when openform asks, and compared after the yes. openform writes its script only then.
- **Served on this computer only.** openform sets the address, the update channel, the allowed hosts, CORS and the folder that is served, ends before anything listens when the settings say otherwise, and checks the real address. It asks for Vite 6.0.9 or newer.

## What the window may reach

- **May:** the preview's own address, `http://127.0.0.1:<port>`, taken from the core and never from a page. What its page loads from the network or this computer, as in a browser.
- **May not:** call any command of openform's or Tauri's, reach `tauri://`, `ipc://` or `asset://`, go to another address, open a window, download, be given a permission, or keep web data. It closes when the preview ends or openform's window goes. Nothing it says reaches openform. Part 4 adds one message, through the dev server.
- **Tried by the smoke test:** the commands, those three schemes, the opener, a new window and leaving. Downloads, permissions and web data are set and not tried.

## Node's permission model: tried, not used

On Node 22.24, `--permission` with writing only in the project stops a config from writing elsewhere or starting a program. But Vite 8 is a native addon and uses workers, so both must be allowed, and either one walks past the model: a project's own addon can do anything. Node also says it is no defence against hostile code. It would stop accidents, and it would break plugins that start a program. It is not used.

## Known limits

- The dev server is the project's code, run with all of the user's rights. openform has no sandbox for it.
- While it runs, a file that a plugin runs, such as a PostCSS config, takes effect when it is changed. An agent that may only edit files can so get code run.
- The page can use the network, as in a browser.
- Other programs on this computer can open the server's port.
- A plugin is the project's code: it can open a port of its own, to the whole network too.
- A link in the project that leads outside it is followed, so what it leads to is served. In a workspace, files of the parent folder are not, so such a project may not work yet.
- What Vite loads from `node_modules`, and what a config names by a computed path, is not compared before the start.
- The word that marks openform's lines keeps the project's lines from being taken by accident. It is no defence against code that means to imitate them.
