// The AI programs that the fake core knows, as openform ships them: nothing is
// chosen for the user. A test changes them as `window.openformConnections`.
import type { ConnectionSetup } from "../../../../crates/contracts/ts/generated";

export const atStart =
  "It works in the project's own folder, so it can also change the project's files. openform puts your goals back and shows you what was changed, also when you change them by hand meanwhile.";

type Some = Partial<Omit<ConnectionSetup, "choice" | "facts">> & {
  choice?: Partial<ConnectionSetup["choice"]>;
  facts?: Partial<ConnectionSetup["facts"]>;
};

export const connection = ({ choice, facts, ...some }: Some = {}): ConnectionSetup => ({
  provider: "codex",
  title: "Codex",
  state: choice?.on === false ? "off" : "not_checked",
  connected: true,
  gets: [],
  ...some,
  choice: { on: true, accepts_plan_risk: false, crew_on_plan: false, ...choice },
  facts: {
    needs: "A plan or a key.",
    costs: "It counts towards your plan.",
    data: "Its maker gets your prompts.",
    links: ["https://example.org/terms"],
    at_start: atStart,
    asks_who_pays: true,
    takes_key: true,
    keeps_key: false,
    can_sign_in: true,
    sign_in: "Sign in within the program.",
    can_sign_out: true,
    sign_out: "Signing out removes what openform keeps.",
    ...facts,
  },
});

const own = { takes_key: false, can_sign_in: false, can_sign_out: false };

export const usual = [
  connection(),
  connection({ provider: "claude", title: "Claude Code", facts: own }),
  connection({ provider: "opencode", title: "OpenCode", facts: { ...own, asks_who_pays: false } }),
  connection({
    provider: "gemini",
    title: "Gemini (Antigravity)",
    choice: { on: false },
    facts: { ...own, crew_warning: "The risk is to your account." },
  }),
  connection({
    provider: "grok",
    title: "Grok Build",
    choice: { on: false },
    says: "Its terms were not read.",
    facts: own,
  }),
];
