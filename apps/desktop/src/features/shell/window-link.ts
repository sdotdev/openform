// openform's own window, for the title bar. The system draws no bar of its own on
// Windows and Linux (src-tauri/src/main.rs), and on a Mac only its three buttons.
import { isTauri } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";

const app = isTauri();
const mac = navigator.platform.startsWith("Mac");

export const frame = {
  /** Whether the bar holds the buttons that minimize, maximize and close. */
  buttons: app && !mac,
  /** Whether the Mac's three buttons lie over the start of the bar. */
  lights: app && mac,
  minimize: () => void getCurrentWindow().minimize(),
  toggleMaximize: () => void getCurrentWindow().toggleMaximize(),
  close: () => void getCurrentWindow().close(),
  isMaximized: () => getCurrentWindow().isMaximized(),
};
