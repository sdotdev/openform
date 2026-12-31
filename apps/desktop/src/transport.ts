// The only file on the screen's side that knows about the desktop shell. Its
// other half is src-tauri/src/transport.rs. Every command and every batch of
// events passes through here, so that the shell can be replaced.

import { type Batch, type Send, sendWith } from "@openform/contracts";
import { Channel, invoke } from "@tauri-apps/api/core";
import type { Asked, Desk, Stopped } from "./checks/serve";
import { draftsLast } from "./files/drafts";
import { viewWindow } from "./view-window";

// A view's window has a command of its own, which only reads.
const overTauri: Send = (request) => invoke(viewWindow ? "view_request" : "request", { request });

/** Every command has a time limit, from the contracts. */
export const send = sendWith(overTauri);

const takers = new Set<(batch: Batch) => void>();
let listening: Promise<void> | undefined;

/**
 * Hears of every batch of events, for the app and for each open project, until
 * the function that it gives back is called. The core sends to one place in the
 * page, so all who listen share it.
 */
export function onBatch(take: (batch: Batch) => void): () => void {
  takers.add(take);
  void listen();
  return () => void takers.delete(take);
}

/** Done once the core sends batches. Wait for it before the first `read_events`, or something is missed in between. */
export function listen(): Promise<void> {
  if (!listening) {
    const batches = new Channel<Batch>();
    batches.onmessage = (batch) => {
      for (const take of takers) {
        // A fault in one must not keep the batch from the others.
        try {
          take(batch);
        } catch (error) {
          reportError(error);
        }
      }
    };
    listening = invoke("listen", { batches });
  }
  return listening;
}

/** The questions that agents' tools put to this window (checks/serve.ts). */
export const desk: Desk = {
  next: () => invoke<Asked | Stopped | null>("next_question"),
  answer: (id, reply) => invoke("answer_question", { id, reply }),
};

/** The system's own folder chooser. Gives nothing back when the user cancels it. */
export const pickFolder = () => invoke<string | null>("pick_folder");

/** Where a new project goes unless the user says otherwise. */
export const projectsFolder = () => invoke<string>("projects_folder");

/**
 * Opens an offer's link in the user's own browser. The shell reads the address
 * from the project's list itself, and opens it only if it is the one `shown`.
 */
export const openOffer = (projectId: string, offer: string, shown: string) =>
  viewWindow
    ? Promise.reject("Open the link from openform's main window.")
    : invoke<null>("open_offer", { projectId, offer, shown });

/** Opens a source of a requirement. The shell checks that the requirement holds it. */
export const openSource = (projectId: string, requirement: string, shown: string) =>
  viewWindow
    ? Promise.reject("Open the link from openform's main window.")
    : invoke<null>("open_source", { projectId, requirement, shown });

/** Programs on this computer that openform can open a file in, each with its own icon where the system gives one. */
export const programsHere = () => invoke<["bambu" | "arduino" | "fusion", icon: string | null][]>("programs_here");

/** Opens the download page of a program that is not here. */
export const getProgram = (program: string) => invoke<null>("get_program", { program });

/** Asks the user, then opens a result of the project in that program. */
export const openIn = (projectId: string, program: string, artifact: string) =>
  invoke<string>("open_in", { projectId, program, artifact });

/** Opens a view of a project in a window of its own, or brings the one that is there to the front. */
export const openView = (projectId: string, view: string) => invoke<null>("open_view", { projectId, view });

/** Opens the window of a preview that is on. The shell takes its address from the core. */
export const openPreview = (projectId: string) => invoke<null>("open_preview", { projectId });

let saveFirst: { mayClose: () => Promise<boolean>; stays: () => void } | undefined;

/** Null in a build with no updates, else this version and a downloaded newer one, if there is one.
    Unasked, a newer one shows only once its staged rollout has reached this installation. */
export const updateCheck = (asked: boolean) =>
  invoke<{ current: string; next: string | null; notes?: string | null } | null>("update_check", { asked });

/** Fired with true while an update is being installed, for the screen that covers the app. */
export const UPDATING = "openform:updating";

/** Saves what is typed, then installs the downloaded update. openform restarts. */
export async function updateInstall() {
  if (!draftsLast()) throw "A file too large to keep has changes. Save it first.";
  dispatchEvent(new CustomEvent(UPDATING, { detail: true }));
  // Long enough to be read: where installing takes no time, the screen would only flash.
  await new Promise((read) => setTimeout(read, 1500));
  try {
    await install();
  } catch (failed) {
    dispatchEvent(new CustomEvent(UPDATING, { detail: false }));
    throw failed;
  }
}

async function install() {
  if (saveFirst && !(await saveFirst.mayClose())) throw "Not all of what you typed is saved yet.";
  try {
    await invoke("update_install");
  } catch (failed) {
    saveFirst?.stays();
    throw failed;
  }
}

/**
 * Asks `mayClose` when the user closes the window, and keeps it open on a no.
 * The shell holds the window meanwhile (close.rs).
 */
export function onWindowClosing(mayClose: () => Promise<boolean>, stays: () => void) {
  saveFirst = { mayClose, stays };
  const answer = (close: boolean) => void invoke("close_answer", { close });
  addEventListener("openform:closing", () => void mayClose().then(answer, () => answer(false)));
  return invoke("page_listens");
}

/** What the microphone's words are so far (crates/speech). */
export interface Heard {
  done: string;
  live: string;
  quiet_ms: number;
  reading: boolean;
}

/** Speech to text on this computer. Samples are mono, at 16 kHz. */
export const speech = {
  start: () => invoke<void>("speech_start"),
  feed: (samples: Float32Array) => invoke<Heard>("speech_feed", new Uint8Array(samples.buffer)),
  stop: () => invoke<string>("speech_stop"),
};
