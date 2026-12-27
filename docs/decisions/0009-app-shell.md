# 0009. The app shell: panels, palette and what stays on this computer

**Decided, 2026-12-27.** The look from trial 0.6 lives in `packages/ui`. The app in `apps/desktop` is built from it.

- **Panels** are Dockview. A tab has no close button, so a panel cannot be lost. A panel that is hidden leaves the page. Dockview's own keyboard module is separate, so the command palette shows, moves, stacks and resets panels.
- **Layout, theme and recently opened folders** are preferences of this computer, kept in the window's local storage, not in the project. A saved layout that does not hold the expected panels is dropped.
- **Loading.** The first screen loads no panel system. The agent map and its graph library load when the Agents panel is first shown.
- **Only what exists is shown.** The Agents panel appears only when the core answers `read_events`. There is no 3D view or code editor yet, because no command reads a result's files.
- **Focus from the palette.** The palette focuses the panel itself. The dialog is not asked to, because it would focus the panel's first control.
- **Narrow panels** get the agent list, not the map, until the user picks. A crew fitted into a narrow panel is too small to read.
- **No graphics device.** On Linux with no `/dev/dri/renderD*`, openform starts itself again with `WEBKIT_DISABLE_DMABUF_RENDERER=1`. A value the user has set is left alone.
- **Text is never dropped.** Text typed and not saved is on disk or visibly unsaved, with a way to copy it. The shell holds the window while the page saves (`close.rs`), and closes it anyway after 45 seconds without an answer. On a Mac, openform has its own Quit item, so Cmd+Q passes through this too. Quit from the Dock menu and shutting down do not, because the window library gives no way to hold them.
- **Drafts.** Some ways of ending openform ask nothing: Quit from the Dock menu, logging out, shutting down, `SIGTERM`, a crash. So unsaved text is also kept in local storage as it is typed, with the revision it was typed over, until the core confirms it. On opening it is offered, never applied.
- **Folder chooser.** It is opened from Rust (`pick_folder`), so the page needs no dialog permission.

## Added dependencies

`dockview-react` (MIT), `tauri-plugin-dialog` (MIT or Apache-2.0), `@base-ui/react`, `cmdk`, `class-variance-authority`, `cn`, `tw-animate-css`, Tailwind (all MIT, except `class-variance-authority` Apache-2.0), `lucide-react` (ISC), Geist and Geist Mono (OFL-1.1). The state variants in `variants.css` are copied from shadcn (MIT).

## Not settled

Memory when idle was measured on Linux with no graphics device only: 207 MB with the switch above, 377 MB without it. It needs measuring on each system with a graphics card.
