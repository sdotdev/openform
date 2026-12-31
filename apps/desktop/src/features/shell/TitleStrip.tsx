// A title bar with nothing but the window in it, for when the app's own bar is not
// drawn: the window can still be moved, minimized and closed.

import { WindowControls } from "./WindowControls";
import { frame } from "./window-link";

export function TitleStrip() {
  // A Mac keeps its three buttons over it.
  if (!frame.buttons && !frame.lights) return null;
  return (
    <header data-tauri-drag-region="deep" className="flex h-12 shrink-0 select-none justify-end border-b">
      <WindowControls />
    </header>
  );
}
