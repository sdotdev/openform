import type { AccountStatus, ConnectionSetup, ConnectionState, ConnectionWork } from "@openform/contracts";
import type { Tone } from "@openform/ui";

export const states: Record<ConnectionState, [Tone, string]> = {
  not_supported: ["idle", "Not in this version"],
  not_installed: ["idle", "Not installed"],
  off: ["idle", "Off"],
  not_checked: ["idle", "Not checked"],
  signed_out: ["warn", "Signed out"],
  ready: ["ok", "Ready"],
  limited: ["warn", "Limit reached"],
  broken: ["clash", "Not working"],
};

/**
 * The word for a program's state. One that has listed its own models has been run
 * on this computer, and "Not checked" would read as if it had never worked.
 */
export function stateWords(c: Pick<ConnectionSetup, "state" | "models">): [Tone, string] {
  const ran = c.state === "not_checked" && (c.models ?? []).some((m) => !m.id.startsWith("local-"));
  return ran ? ["idle", "Used before"] : states[c.state];
}

export const works: Record<ConnectionWork, string> = {
  checking: "Checking…",
  signing_in: "Signing in…",
};

export const accounts: Record<AccountStatus, string> = {
  signed_in: "Signed in.",
  signed_out: "Nobody is signed in.",
  not_needed: "It needs no sign-in.",
  not_reported: "The program does not say whether anybody is signed in.",
};

export const when = (at: string) =>
  new Date(at).toLocaleString(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

/** True until the user said who pays, where the program asks. The core starts none before that. */
export const unpaid = (c: ConnectionSetup) => c.facts.asks_who_pays && !c.choice.pays;

/** A key is to pay, and openform, which would keep it, has none. */
export const keyless = (c: ConnectionSetup) => c.facts.keeps_key && c.choice.pays === "key" && !c.key_since;

/** Why a session cannot be started with it now, in a few words. Undefined when it can. */
export function whyNot(c: ConnectionSetup): string | undefined {
  if (c.state === "not_supported") return "not yet";
  if (c.state === "not_installed") return "not installed";
  if (!c.choice.on) return "off";
  if (unpaid(c)) return "choose who pays";
  if (keyless(c)) return "add your key";
  return undefined;
}

/** What to press next, for a program that openform has just fetched. */
export function next(c: ConnectionSetup): string {
  if (c.state === "ready") return `${c.title} works. Close Settings, and start a session with it in your project.`;
  if (unpaid(c)) return `${c.title} is here. Choose how it is paid for.`;
  if (keyless(c)) return `${c.title} is here. Add your key.`;
  const signIn = c.facts.can_sign_in && c.choice.pays === "plan" && c.check?.account !== "signed_in";
  return `${c.title} is here. Press ${signIn ? "Sign in" : "Connect"}.`;
}

export const testCost = (c: ConnectionSetup) =>
  !c.facts.asks_who_pays
    ? "A test sends one short request, which costs whatever its model costs."
    : c.choice.pays === "key"
      ? "A test sends one short request, which is charged to your key."
      : c.choice.pays === "plan"
        ? "A test sends one short request, which uses your plan."
        : "A test sends one short request, which uses your plan or your key.";
