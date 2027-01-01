// What the user fills in before agents begin, and what the core is asked for.
// Nothing here is guessed: what they did not choose is said, and not sent.

import type { ConnectionSetup, Discipline, ModelsFor, Money, NewRun, Paid, WorkModel } from "@openform/contracts";

/** One agent that may work. Several for the same work take over from each other, in this order. */
export interface Worker {
  key: number;
  work: Discipline | "all";
  provider: string;
  model: string;
  /** With a paid key: the most that one prompt may cost. */
  most: string;
}

export interface Plan {
  name: string;
  workers: Worker[];
  minutes: string;
  prompts: string;
  money: string;
  currency: string;
  withoutCap: boolean;
  atOnce: string;
}

export const plan = (name: string, provider: string): Plan => ({
  name,
  workers: [{ key: 1, work: "all", provider, model: "", most: "" }],
  minutes: "",
  prompts: "",
  money: "",
  currency: "USD",
  withoutCap: false,
  atOnce: "3",
});

/** Agents that can be asked to work now, or whose check is still to come. */
export const canWork = ({ state, connected }: ConnectionSetup) =>
  connected && ["ready", "not_checked", "limited"].includes(state);

/** openform picks, for each task, from the programs that may work (0047). */
export const AUTO = "auto";

/** Whether a crew may use it as the user's settings stand. */
const allowed = (setup: ConnectionSetup) => {
  const { facts, choice } = setup;
  const paid = paidOf(setup);
  if (paid !== "plan") return paid === "key";
  return !(facts.plan_warning && !choice.accepts_plan_risk) && !(facts.crew_warning && !choice.crew_on_plan);
};

/**
 * What "Auto" may use. With a plan, only plans: a limit never moves work to a paid
 * key. Each entry is shown to the user before the start, and nothing else is used.
 */
export function autoModels(setups: readonly ConnectionSetup[]): { setup: ConnectionSetup; model: string }[] {
  const able = setups.filter((s) => canWork(s) && s.choice.on && allowed(s));
  const plans = able.filter((s) => paidOf(s) === "plan");
  return (plans.length ? plans : able).flatMap((setup) => usable(setup).map((model) => ({ setup, model })));
}

/**
 * The names to give a program's agents, without those the user switched off.
 * Claude Code takes these two names as they stand. Codex lists its models, newest
 * first, and its "sol" one is for everyday work, beside its usual one. Others use
 * their usual model, and the core keeps a switched-off one out of that.
 */
function usable({ provider, models }: ConnectionSetup): string[] {
  if (models?.length && !models.some((m) => m.on)) return [];
  const everyday = provider === "codex" ? models?.find((m) => m.on && m.id.endsWith("-sol"))?.id : undefined;
  if (everyday) return [everyday, ""];
  if (provider !== "claude") return [""];
  const off = (id: string) => models?.some((m) => m.id === id && !m.on);
  const usual = ["sonnet", "opus"].filter((id) => !off(id));
  return usual.length ? usual : (models?.filter((m) => m.on).map((m) => m.id) ?? []).slice(0, 1);
}

/**
 * How its work is paid for. Undefined when the user has yet to choose. A program
 * whose models each have their own way to pay counts as a key, because openform
 * cannot tell.
 */
export const paidOf = ({ facts, choice }: ConnectionSetup): Paid | undefined =>
  facts.asks_who_pays ? choice.pays : "key";

/** Millionths, without the rounding of a decimal fraction. */
export function millionths(typed: string): number | undefined {
  const [, whole, part = ""] = /^(\d{1,8})(?:[.,](\d{1,6}))?$/.exec(typed.trim()) ?? [];
  return whole === undefined ? undefined : Number(whole) * 1_000_000 + Number(part.padEnd(6, "0"));
}

/** What stands under "More choices", said while it is folded too: the yes covers it. */
export function limitsText({ minutes, prompts, atOnce }: Plan, planning: boolean): string {
  const most = (typed: string, what: string) => typed.trim() && `at most ${typed.trim()} ${what}`;
  const none = [!minutes.trim() && "minutes", !prompts.trim() && "prompts"].filter(Boolean);
  const text = [
    !planning && `up to ${atOnce.trim() || "?"} agents at once`,
    most(minutes, "minutes"),
    most(prompts, "prompts"),
    none.length > 0 && `no limit on ${none.join(" or ")}`,
  ]
    .filter(Boolean)
    .join(", ");
  return `${text.charAt(0).toUpperCase()}${text.slice(1)}.`;
}

const wholeNumber = (typed: string) => (/^\d{1,6}$/.test(typed.trim()) ? Number(typed) : undefined);

export function toRun(
  plan: Plan,
  setups: readonly ConnectionSetup[],
): { run: NewRun } | { problems: string[]; folded: boolean } {
  const problems: string[] = [];
  const say = (problem: string) => void (problems.includes(problem) || problems.push(problem));
  /** Whether something is wrong with a field under "More choices", which can be folded. */
  let folded = false;
  const sayFolded = (problem: string) => {
    folded = true;
    say(problem);
  };
  const money = (typed: string, what: string): Money | undefined => {
    const amount = millionths(typed);
    if (!amount) say(`${what} must be an amount above zero, such as 5 or 0.25.`);
    if (!/^[A-Z]{3}$/.test(plan.currency.trim())) sayFolded("The currency must be three capital letters, such as USD.");
    return amount ? { millionths: amount, currency: plan.currency.trim() } : undefined;
  };
  const limit = (typed: string, what: string) => {
    if (!typed.trim()) return undefined;
    const number = wholeNumber(typed);
    if (!number) sayFolded(`${what} must be a whole number above zero. Leave it empty for no limit.`);
    return number;
  };

  if (!plan.name.trim()) sayFolded("Give the run a name.");
  const minutes = limit(plan.minutes, "The limit on minutes");
  const prompts = limit(plan.prompts, "The limit on prompts");
  const at_once = wholeNumber(plan.atOnce);
  if (!at_once || at_once > 20) sayFolded("From 1 to 20 agents can work at once.");

  const auto = autoModels(setups);
  const keys = plan.workers.some((w) => {
    if (w.provider === AUTO) return auto.some(({ setup }) => paidOf(setup) === "key");
    const setup = setups.find((s) => s.provider === w.provider);
    return setup && paidOf(setup) === "key";
  });
  // Without a key no prompt has a price, so a limit on money would mean nothing.
  const capped = keys && !plan.withoutCap;
  const cap = capped ? money(plan.money, "The limit on money") : undefined;

  if (!plan.workers.length) say("Choose at least one agent.");
  const models: ModelsFor[] = [];
  for (const worker of plan.workers) {
    const discipline = worker.work === "all" ? undefined : worker.work;
    const isAuto = worker.provider === AUTO;
    const add = (model: WorkModel) => {
      if (model.paid === "key" && capped) {
        const most = money(worker.most, "The most that a prompt may cost");
        if (most) model.most_per_prompt = most;
      }
      const same = models.find((m) => m.discipline === discipline);
      if (!same) models.push({ ...(discipline && { discipline }), models: [model], ...(isAuto && { auto: true }) });
      else {
        same.models.push(model);
        // Beside one that the user put in order, the order is theirs.
        if (!isAuto) delete same.auto;
      }
    };
    if (isAuto) {
      if (!auto.length) say("Auto finds no agent that may work. Allow one in Settings, under AI connections.");
      for (const { setup, model } of auto) {
        const paid = paidOf(setup) as Paid;
        add({ provider: setup.provider, paid, ...(model && { model }) });
      }
      continue;
    }
    const setup = setups.find((s) => s.provider === worker.provider);
    if (!setup) {
      say(plan.workers.length > 1 ? "Choose an agent in every row." : "Choose an agent.");
      continue;
    }
    const paid = paidOf(setup);
    if (!paid) {
      say(`Choose in Settings whether ${setup.title} uses your plan or a paid key.`);
      continue;
    }
    if (paid === "plan" && setup.facts.plan_warning && !setup.choice.accepts_plan_risk) {
      say(`Say in Settings how ${setup.title} is paid for. Your plan has a risk there that you did not accept yet.`);
      continue;
    }
    if (paid === "plan" && setup.facts.crew_warning && !setup.choice.crew_on_plan) {
      say(`Allow in Settings that a crew uses your ${setup.title} plan, or take another agent.`);
      continue;
    }
    add({ provider: worker.provider, paid, ...(worker.model.trim() && { model: worker.model.trim() }) });
  }
  if (problems.length) return { problems, folded };
  return {
    run: {
      name: plan.name.trim(),
      models,
      budget: { ...(minutes && { minutes }), ...(prompts && { prompts }), ...(cap && { money: cap }) },
      without_cap: keys && plan.withoutCap,
      at_once: at_once as number,
    },
  };
}
