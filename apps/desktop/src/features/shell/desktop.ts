// What a desktop app is expected to do that only the shell can (src-tauri/src/desktop.rs):
// the size of what it shows, full screen, and openform's own places outside it.
// In a plain browser there is no shell, and each of these does nothing.
import { invoke, isTauri } from "@tauri-apps/api/core";
import { useSyncExternalStore } from "react";
import { keep, read } from "../../own";

export const app = isTauri();
const run = (command: string, args?: Record<string, unknown>) =>
  app ? invoke<void>(command, args).catch((error) => console.error(command, error)) : Promise.resolve();

export const showFolder = (path: string) => run("show_folder", { path });
export const openWeb = (page: "problem" | "whats_new") => run("open_web", { page });
export const toggleFullScreen = () => run("toggle_full_screen");

const ZOOM = "openform.zoom";
const SIZES = [0.8, 0.9, 1, 1.1, 1.25, 1.5];
const sizes = new Set<() => void>();
const zoom = () => Number(read(ZOOM)) || 1;

/** One size larger or smaller, or back to the usual one. */
export function resize(by: -1 | 0 | 1) {
  const at = SIZES.indexOf(zoom());
  const next = by === 0 ? 1 : (SIZES[Math.max(0, Math.min(SIZES.length - 1, (at < 0 ? 2 : at) + by))] ?? 1);
  keep(ZOOM, next === 1 ? "" : String(next));
  void run("set_zoom", { factor: next });
  for (const heard of sizes) heard();
}

export const useZoom = () =>
  useSyncExternalStore((heard) => {
    sizes.add(heard);
    return () => void sizes.delete(heard);
  }, zoom);

/** Once, as the window opens. */
export function startDesktop() {
  if (!app) return;
  if (zoom() !== 1) void run("set_zoom", { factor: zoom() });
  // The web view's own menu (Back, Reload) is no part of an app. Where there is
  // text to copy or a box to paste into, it stays.
  addEventListener("contextmenu", (e) => {
    const at = e.target instanceof Element ? e.target : null;
    if (at?.closest("input, textarea, [contenteditable='true']") || getSelection()?.toString()) return;
    e.preventDefault();
  });
}
