// The only file on the screen's side that knows about the desktop shell. Its
// other half is src-tauri/src/transport.rs. Every command passes through here,
// and every batch of events will, so that the shell can be replaced.
import { type Send, sendWith } from "@openform/contracts";
import { invoke } from "@tauri-apps/api/core";

const overTauri: Send = (request) => invoke("request", { request });

export const send = sendWith(overTauri);
