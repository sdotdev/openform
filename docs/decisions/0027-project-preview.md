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
- **May not:** call any command of openform's or Tauri's, reach `tauri://`, `ipc://` or `asset://`, go to another address, open a window, download, print (Linux), go fullscreen (Linux, Windows), be given a permission, or keep web data. It closes when the preview ends or openform's window goes. Nothing it says reaches openform, apart from picking (below), which goes through the dev server.
- **The window goes to the page only once it is guarded.** It starts empty. Tauri has no hook for printing or fullscreen, and lets through an address that Rust's `url` cannot read, so those are asked of the system's web view itself (`preview_guards.rs`). WebView2 sends a navigation's request without waiting for the refusal ([WebView2Feedback 4765](https://github.com/MicrosoftEdge/WebView2Feedback/issues/4765)), so on Windows a document from elsewhere is answered inside openform and never sent.
- **One window at a time.** Opening what is open brings it to the front.
- **Tried by the smoke test:** the commands, those three schemes, a new window, a download, printing (Linux), leaving (also to an address `url` cannot read, and in frames), web data, and opening twice. Fullscreen was tried by hand on Linux: the window keeps its size and title. Permissions are set and not tried.

## Picking: a click becomes a request

The user presses "Point at what to change" in openform, then clicks in the preview. openform writes "In `src/App.tsx`, line 12: " in the chat's box. The user says what to change and sends it, or does not.

- **The source mark** is added in development by openform's plugin, which stands in for `react/jsx-dev-runtime` in the project's own files. The files do not change. Only elements that React draws in the browser get one; for anything else openform says that it cannot tell the file.
- **The page is not trusted.** It can name any file and line at any time. openform takes one, only while picking is on, and only a file that is really in the project (not through a link that leads out, not in `node_modules`) with a name that hides nothing. No text of the page is taken.
- **Nothing is sent by itself.** What goes to the agent is what the user sees in the box.
- **Left:** a hostile page can name another file of the project than the one clicked. The user reads it before sending. A project that turns off Vite's connection (`server.ws: false`) cannot be picked in.

## Node's permission model: tried, not used

On Node 22.24, `--permission` with writing only in the project stops a config from writing elsewhere or starting a program. But Vite 8 is a native addon and uses workers, so both must be allowed, and either one walks past the model: a project's own addon can do anything. Node also says it is no defence against hostile code. It would stop accidents, and it would break plugins that start a program. It is not used.

## Known limits

- On Mac, printing and fullscreen are not refused and were not tried. A page in fullscreen hides the title that says it is not openform.
- On Windows a page's own print preview is not refused, and fullscreen is left just after it is entered, not refused. There `print()` waits inside the page's window.
- On Linux an empty frame filled by the page (`srcdoc`, `data:`) stays empty. On Windows `srcdoc` works.
- A click in the page can open the system's file picker, as in a browser, and the page gets what you pick.
- A page that closes itself (`window.close()`) leaves an empty window, which you can close.
- An old WebView2 ignores the request for web data that is not kept.

- The dev server is the project's code, run with all of the user's rights. openform has no sandbox for it.
- While it runs, a file that a plugin runs, such as a PostCSS config, takes effect when it is changed. An agent that may only edit files can so get code run.
- The page can use the network, as in a browser.
- Other programs on this computer can open the server's port.
- A plugin is the project's code: it can open a port of its own, to the whole network too.
- A link in the project that leads outside it is followed, so what it leads to is served. In a workspace, files of the parent folder are not, so such a project may not work yet.
- What Vite loads from `node_modules`, and what a config names by a computed path, is not compared before the start.
- The word that marks openform's lines keeps the project's lines from being taken by accident. It is no defence against code that means to imitate them.

## Plain pages, without Vite

A project with no Vite and an `app/index.html` is served by openform's own script (`serve.mjs`, told `plain`), so that a first demo needs nothing installed. None of the project's code runs outside the preview's window, and the question says so. The server listens on 127.0.0.1, serves only files inside `app/` and never hidden ones, answers only to its own address as `Host`, and takes messages only from its own `Origin`. The same serial port and picking scripts are added to each page. Picking cannot name a source line there.
