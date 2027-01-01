import type { ConnectionSetup } from "@openform/contracts";
import { describe, expect, it } from "vitest";
import { autoModels, canWork, limitsText, millionths, type Plan, paidOf, plan, toRun } from "./start";

const setup = (provider: string, more: Partial<ConnectionSetup> = {}, facts = {}, choice = {}): ConnectionSetup => ({
  provider,
  title: provider.toUpperCase(),
  state: "ready",
  connected: true,
  gets: [],
  choice: { on: true, accepts_plan_risk: false, crew_on_plan: false, ...choice },
  facts: {
    needs: "",
    costs: "",
    data: "",
    links: [],
    at_start: "It changes files.",
    asks_who_pays: true,
    takes_key: true,
    keeps_key: false,
    can_sign_in: true,
    sign_in: "",
    can_sign_out: true,
    sign_out: "",
    ...facts,
  },
  ...more,
});
const onPlan = setup("codex", {}, {}, { pays: "plan" });
const onKey = setup("claude", {}, {}, { pays: "key" });
const unknown = setup("opencode", {}, { asks_who_pays: false });
const all = [onPlan, onKey, unknown];
const form = (provider: string, more: Partial<Plan> = {}, most = "") => {
  const made = { ...plan("Arm", provider), ...more };
  return { ...made, workers: made.workers.map((w) => ({ ...w, most: w.most || most })) };
};
const problems = (p: Plan, setups = all) => {
  const made = toRun(p, setups);
  return "problems" in made ? made.problems.join(" ") : "";
};

it("asks for a run on a plan, with no word about money", () => {
  expect(toRun(form("codex", { minutes: " 30", atOnce: "2" }), all)).toEqual({
    run: {
      name: "Arm",
      models: [{ models: [{ provider: "codex", paid: "plan" }] }],
      budget: { minutes: 30 },
      without_cap: false,
      at_once: 2,
    },
  });
});

describe("a paid key", () => {
  it("needs a limit for the run and one for each prompt", () => {
    expect(problems(form("claude"))).toMatch(/limit on money must.*prompt may cost must/);
    expect(problems(form("claude", { money: "0" }, "0"))).toMatch(/limit on money must.*prompt may cost must/);
    expect(toRun(form("claude", { money: "2,50" }, "0.1"), all)).toMatchObject({
      run: {
        models: [{ models: [{ paid: "key", most_per_prompt: { millionths: 100_000, currency: "USD" } }] }],
        budget: { money: { millionths: 2_500_000, currency: "USD" } },
        without_cap: false,
      },
    });
  });
  it("goes without a limit only when the user says so, and then sends none", () => {
    const made = toRun(form("claude", { withoutCap: true, money: "5" }, "1"), all);
    expect(made).toMatchObject({ run: { without_cap: true, budget: {} } });
    expect(JSON.stringify(made)).not.toContain("millionths");
  });
  it("is what a program counts as that does not say who pays", () => {
    expect(paidOf(unknown)).toBe("key");
    expect(problems(form("opencode"))).toContain("limit on money");
  });
  it("does not carry its limit over to a run on plans", () => {
    expect(toRun(form("codex", { withoutCap: true, money: "5" }), all)).toMatchObject({
      run: { without_cap: false, budget: {} },
    });
  });
});

it("never guesses who pays, and never uses a plan that the user did not allow", () => {
  expect(problems(form("codex"), [setup("codex")])).toContain("Choose in Settings");
  const risky = (crew_on_plan: boolean) => [
    setup("claude", {}, { crew_warning: "Not allowed." }, { pays: "plan", crew_on_plan }),
  ];
  expect(problems(form("claude"), risky(false))).toContain("Allow in Settings");
  expect(problems(form("claude"), risky(true))).toBe("");
  const warned = (accepts_plan_risk: boolean) => [
    setup("claude", {}, { plan_warning: "It can cost you your account." }, { pays: "plan", accepts_plan_risk }),
  ];
  expect(problems(form("claude"), warned(false))).toContain("a risk there that you did not accept");
  expect(problems(form("claude"), warned(true))).toBe("");
});

it("keeps the order of the agents, and joins those for the same work", () => {
  const worker = (key: number, provider: string, work: Plan["workers"][number]["work"]) => ({
    ...(form("codex").workers[0] as Plan["workers"][number]),
    key,
    provider,
    work,
    model: ` m${key} `,
  });
  const made = toRun(
    form("codex", {
      withoutCap: true,
      workers: [worker(1, "codex", "all"), worker(2, "claude", "brand"), worker(3, "claude", "all")],
    }),
    all,
  );
  expect(made).toMatchObject({
    run: {
      models: [
        { models: [{ model: "m1" }, { model: "m3" }] },
        { discipline: "brand", models: [{ provider: "claude", model: "m2" }] },
      ],
    },
  });
});

it("says every problem once, and takes no half of a number", () => {
  const bad = form("", { name: " ", minutes: "1.5", prompts: "0", atOnce: "21" });
  expect(problems(bad)).toBe(
    "Give the run a name. The limit on minutes must be a whole number above zero. Leave it empty for no limit. The limit on prompts must be a whole number above zero. Leave it empty for no limit. From 1 to 20 agents can work at once. Choose an agent.",
  );
  expect(problems(form("claude", { money: "1", currency: "$" }, "1"))).toBe(
    "The currency must be three capital letters, such as USD.",
  );
});

it("counts money in whole millionths", () => {
  expect(["0.1", "0,000001", "12", "1.0000001", "-1", "1e3", "", ".5"].map(millionths)).toEqual([
    100_000,
    1,
    12_000_000,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
  ]);
});

it("offers what can work, and what was not checked yet", () => {
  const states = ["ready", "not_checked", "limited", "off", "signed_out", "broken", "not_installed"] as const;
  expect(states.filter((state) => canWork(setup("x", { state })))).toEqual(["ready", "not_checked", "limited"]);
});

it("says what is folded away, and unfolds it when it is wrong", () => {
  expect(limitsText(form("codex"), false)).toBe("Up to 3 agents at once, no limit on minutes or prompts.");
  expect(limitsText(form("codex", { minutes: "30", atOnce: "1" }), true)).toBe(
    "At most 30 minutes, no limit on prompts.",
  );
  expect(toRun(form("codex", { prompts: "0" }), all)).toMatchObject({ folded: true });
  expect(toRun(form("claude", { currency: "x", money: "1" }, "1"), all)).toMatchObject({ folded: true });
  // The money is always in sight.
  expect(toRun(form("claude"), all)).toMatchObject({ folded: false });
});

describe("Auto", () => {
  it("lists every plan that a crew may use, with the two names that Claude Code takes, and no key", () => {
    const claude = setup("claude", {}, {}, { pays: "plan" });
    const warned = setup("gemini", {}, { crew_warning: "A risk." }, { pays: "plan" });
    expect(toRun(form("auto"), [onPlan, claude, warned, unknown])).toMatchObject({
      run: {
        models: [
          {
            auto: true,
            models: [
              { provider: "codex", paid: "plan" },
              { provider: "claude", paid: "plan", model: "sonnet" },
              { provider: "claude", paid: "plan", model: "opus" },
            ],
          },
        ],
      },
    });
  });

  it("uses a key only when there is no plan, and then asks for the limits", () => {
    expect(problems(form("auto"), [onKey])).toMatch(/limit on money must.*prompt may cost must/);
  });

  it("says so when no agent may work", () => {
    expect(problems(form("auto"), [setup("codex")])).toMatch(/Auto finds no agent/);
  });

  it("leaves out what the user switched off", () => {
    const off = (id: string) => ({ id, name: id, on: false });
    const claude = setup(
      "claude",
      { models: [off("opus"), { id: "sonnet", name: "Sonnet", on: true }] },
      {},
      { pays: "plan" },
    );
    const codex = setup("codex", { models: [off("gpt")] }, {}, { pays: "plan" });
    expect(autoModels([claude, codex]).map((a) => a.model)).toEqual(["sonnet"]);
  });
});
