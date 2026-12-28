# 0027: The preview of a project's own pages

**Date:** 27 December 2026. **Status:** decided for the windows. The preview itself is being built (`docs/briefs/software-studio.md`).

A preview runs two things openform did not write: the project's dev server, and the page it serves.

## Decision

- **Only the window `main` may call openform's commands.** `build.rs` lists them, so each needs a permission, and only `main` is given any. The smoke test opens another window with openform's own page and one with a page from a local server, on every system it runs on, and both must be refused.
- **The preview gets a window of its own, not a frame.** Tauri's page IPC has a path that, on Linux, takes the sender's address from the top page, so a frame in openform's window would be held off by the invoke key alone.
- **A changed config runs only after a new yes.**

## Node's permission model: tried, not used

On Node 22.24, `--permission` with writing only in the project stops a config from writing elsewhere or starting a program. But Vite 8 is a native addon and uses workers, so both must be allowed, and either one walks past the model: a project's own addon can do anything. Node also says it is no defence against hostile code. It would stop accidents, and it would break plugins that start a program. It is not used.

## Known limits

- The dev server is the project's code, run with all of the user's rights. openform has no sandbox for it.
- While it runs, a file that a plugin runs, such as a PostCSS config, takes effect when it is changed. An agent that may only edit files can so get code run.
- The page can use the network, as in a browser.
- Other programs on this computer can open the server's port.
