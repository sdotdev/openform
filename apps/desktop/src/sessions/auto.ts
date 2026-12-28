// "Auto": which program a new chat starts with. It only chooses among programs
// that can be started as they are, so it never turns one on, accepts a risk or
// says who pays.

import type { ConnectionSetup } from "@openform/contracts";
import { whyNot } from "../connections/words";
import type { AgentSession } from "./store";

export const AUTO = "auto";

/** As long as openform waits before it tries a limit with no named end again (0016). */
export const LIMIT_MS = 60 * 60 * 1000;

/**
 * The list with what the chats themselves were told: a program that reported a
 * usage limit counts as limited, until a turn of it completes or an hour passes.
 * The list alone only knows what its last check in Settings found.
 */
export function withLimits(
  list: readonly ConnectionSetup[],
  sessions: readonly Pick<AgentSession, "provider" | "limitedAt" | "answeredAt">[],
  now: number,
): ConnectionSetup[] {
  return list.map((reported) => {
    const c = reported.usage
      ? { ...reported, usage: { ...reported.usage, windows: windows(reported, now) } }
      : reported;
    const own = sessions.filter((s) => s.provider === c.provider);
    const limited = Math.max(0, ...own.map((s) => s.limitedAt));
    const answered = Math.max(0, ...own.map((s) => s.answeredAt));
    const holds = (limited > answered && now - limited < LIMIT_MS) || used(c) >= 100;
    return holds && (c.state === "ready" || c.state === "not_checked") ? { ...c, state: "limited" } : c;
  });
}

/** A plan that could be used: now, after a check, or when its limit ends. */
const connectedPlan = (c: ConnectionSetup) =>
  c.choice.pays === "plan" && ["ready", "not_checked", "limited"].includes(c.state) && !whyNot(c);

/** The lower, the sooner it is picked. */
const rank = (c: ConnectionSetup) => {
  if (c.state === "ready") return 0;
  if (c.state === "not_checked") return c.choice.pays ? 1 : c.provider === "opencode" ? 2 : 3;
  return c.state === "limited" ? 5 : 4;
};

/** The windows of its plan that still say something: after a reset, an old number is wrong. */
const windows = (c: ConnectionSetup, now: number) =>
  (c.usage?.windows ?? []).filter((w) => !w.resets || Date.parse(w.resets) > now);

/** How full its fullest window is. Half, where the program does not say: nothing is guessed either way. */
const used = (c: ConnectionSetup) => {
  const known = (c.usage?.windows ?? []).flatMap((w) => w.used_percent ?? []);
  return known.length ? Math.max(...known) : 50;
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
  // Among equals, the one whose plan has the most left.
  return (plans.length ? plans : startable).toSorted((a, b) => rank(a) - rank(b) || used(a) - used(b))[0];
}

/** What Auto chose, in a few words: the program, and who pays where that is known. */
export function autoName(chosen: ConnectionSetup | undefined, program: string): string {
  if (!chosen) return "Auto";
  const pays = chosen.choice.pays === "plan" ? ", your plan" : chosen.choice.pays === "key" ? ", your key" : "";
  return `Auto (${program}${pays})`;
}
