// Stands in for a core that sets up AI connections, for a test that asks for one.
import type { Connection, ConnectionsLink } from "../../src/connections/core";

declare global {
  interface Window {
    openformConnections?: {
      list: Partial<Connection>[];
      /** The call that fails. */
      refuse?: string;
      done: unknown[][];
    };
  }
}

const given = () => window.openformConnections ?? { list: [], done: [] };

const whole = (some: Partial<Connection>): Connection => ({
  provider: "codex",
  title: "Codex",
  state: "unchecked",
  tested: true,
  account: "not_reported",
  needs: "A plan or a key.",
  costs: "It counts towards your plan.",
  data: "Its maker gets your prompts.",
  links: ["https://example.org/terms"],
  signOut: "Sign out in the program.",
  canSignIn: true,
  on: true,
  access: "account",
  ...some,
});

const find = (provider: string) => {
  const found = given().list.find((c) => c.provider === provider);
  if (!found) throw new Error(`No ${provider}.`);
  return found;
};

async function act(call: string, provider: string, change: Partial<Connection>, ...more: unknown[]) {
  const state = given();
  state.done.push([call, provider, ...more]);
  if (state.refuse === call) throw new Error("The program did not start. Try again.");
  return whole(Object.assign(find(provider), change));
}

export const link: ConnectionsLink = {
  get runs() {
    return window.openformConnections !== undefined;
  },
  read: async () => given().list.map(whole),
  check: (provider, test) =>
    act(
      "check",
      provider,
      { state: "ready", checkedAt: "2026-12-27T14:00:00Z", account: "signed_in", ...(test && { reply: "ready" }) },
      test,
    ),
  signIn: (provider) => act("signIn", provider, { account: "signed_in" }),
  signOut: (provider) => act("signOut", provider, { account: "signed_out", state: "signed_out" }),
  choose: (provider, choice) => {
    const { crew } = find(provider);
    return act(
      "choose",
      provider,
      { on: choice.on, access: choice.access, ...(crew && { crew: { ...crew, plan: choice.crewPlan } }) },
      choice,
    );
  },
};
