// "Auto": which program a new chat starts with. It only chooses among programs
// that can be started as they are, so it never turns one on, accepts a risk or
// says who pays.

import type { ConnectionSetup } from "@openform/contracts";
import { whyNot } from "../connections/words";

export const AUTO = "auto";

/** A plan that could be used: now, after a check, or when its limit ends. */
const connectedPlan = (c: ConnectionSetup) =>
  c.choice.pays === "plan" && ["ready", "not_checked", "limited"].includes(c.state) && !whyNot(c);

/** The lower, the sooner it is picked. */
const rank = (c: ConnectionSetup) => {
  if (c.state === "ready") return 0;
  if (c.state === "not_checked") return c.choice.pays ? 1 : c.provider === "opencode" ? 2 : 3;
  return c.state === "limited" ? 5 : 4;
};

/**
 * With a plan connected, only plans are used: a limit on a plan never moves work
 * to a paid key by itself, and what a program whose models each have their own
 * way to pay would cost is not known. Without one, any program that can be
 * started.
 */
export function autoPick(list: readonly ConnectionSetup[]): ConnectionSetup | undefined {
  const startable = list.filter((c) => !whyNot(c));
  const plans = startable.filter(connectedPlan);
  return (plans.length ? plans : startable).toSorted((a, b) => rank(a) - rank(b))[0];
}

/** What Auto chose, in a few words: the program, and who pays where that is known. */
export function autoName(chosen: ConnectionSetup | undefined, program: string): string {
  if (!chosen) return "Auto";
  const pays = chosen.choice.pays === "plan" ? ", your plan" : chosen.choice.pays === "key" ? ", your key" : "";
  return `Auto (${program}${pays})`;
}
