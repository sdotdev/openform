import type { AccountStatus } from "@openform/contracts";
import type { Tone } from "@openform/ui";
import type { ConnectionState } from "./core";

export const states: Record<ConnectionState, [Tone, string]> = {
  unchecked: ["idle", "Not checked"],
  not_installed: ["idle", "Not installed"],
  signed_out: ["warn", "Signed out"],
  ready: ["ok", "Ready"],
  limited: ["warn", "Limit reached"],
  broken: ["clash", "Not working"],
};

export const accounts: Record<AccountStatus, string> = {
  signed_in: "Signed in.",
  signed_out: "Nobody is signed in.",
  not_needed: "It needs no sign-in.",
  not_reported: "The program does not say whether anybody is signed in.",
};

export const when = (at: string) =>
  new Date(at).toLocaleString(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
