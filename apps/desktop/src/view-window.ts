// Whether this page is the window of one view, which only looks at a project
// (src-tauri/src/view_window.rs). The window's label says so, and only the shell
// gives it one.

const label = (globalThis as { __TAURI_INTERNALS__?: { metadata?: { currentWindow?: { label?: string } } } })
  .__TAURI_INTERNALS__?.metadata?.currentWindow?.label;

/** The view that this window shows, or nothing in openform's own window. */
export const viewWindow: string | undefined = label?.match(/^view:([a-z0-9]+):/)?.[1];
