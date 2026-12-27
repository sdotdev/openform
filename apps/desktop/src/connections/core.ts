// What the screen asks about the AI connections. The core has no commands for it
// yet, so the section is not offered. The browser tests put a stand-in here.
//
// The shapes follow the four commands proposed with the connections (read, check,
// sign in or out, choose) and give way to the contract's types once it has them.

import type { AccountStatus } from "@openform/contracts";

export type ConnectionState = "unchecked" | "not_installed" | "signed_out" | "ready" | "limited" | "broken";
export type Access = "account" | "key";

export interface Connection {
  provider: string;
  title: string;
  state: ConnectionState;
  /** When the state was found out. It is not taken as true for longer. */
  checkedAt?: string;
  version?: string;
  tested: boolean;
  account: AccountStatus;
  /** What went wrong, in the program's words or openform's. */
  says?: string;
  /** What its AI answered to the test. */
  reply?: string;
  needs: string;
  costs: string;
  data: string;
  links: string[];
  termsRead?: string;
  signOut: string;
  /** False where only the program itself can sign in. */
  canSignIn: boolean;
  on: boolean;
  /** Why it is off unless the user turns it on. */
  offWhy?: string;
  access: Access;
  /** Set where a crew may use the user's own plan only after a yes. */
  crew?: { plan: boolean; why: string };
}

export interface Choice {
  on: boolean;
  access: Access;
  crewPlan: boolean;
}

/** Each call throws with words for the user. */
export interface ConnectionsLink {
  runs: boolean;
  read(): Promise<Connection[]>;
  /** Starts the program. With `test`, also sends its AI one short request. */
  check(provider: string, test: boolean): Promise<Connection>;
  signIn(provider: string): Promise<Connection>;
  signOut(provider: string): Promise<Connection>;
  choose(provider: string, choice: Choice): Promise<Connection>;
}

const none = () => Promise.reject(new Error("This version of openform cannot set up AI connections yet."));

export const link: ConnectionsLink = {
  runs: false,
  read: none,
  check: none,
  signIn: none,
  signOut: none,
  choose: none,
};
