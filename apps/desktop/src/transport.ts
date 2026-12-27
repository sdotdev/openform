// The only file on the screen's side that knows about the desktop shell. Its
// other half is src-tauri/src/transport.rs. Every command passes through here,
// and every batch of events will, so that the shell can be replaced.
import { type Send, sendWith } from "@openform/contracts";
import { invoke } from "@tauri-apps/api/core";

const overTauri: Send = (request) => invoke("request", { request });

/** Every command has a time limit, from the contracts. */
export const send = sendWith(overTauri);

/** The system's own folder chooser. Gives nothing back when the user cancels it. */
export const pickFolder = () => invoke<string | null>("pick_folder");

/**
 * Asks `mayClose` when the user closes the window, and keeps it open on a no.
 * The shell holds the window meanwhile (close.rs).
 */
export function onWindowClosing(mayClose: () => Promise<boolean>) {
  const answer = (close: boolean) => void invoke("close_answer", { close });
  addEventListener("openform:closing", () => void mayClose().then(answer, () => answer(false)));
  return invoke("page_listens");
}
