// The run and the decisions about work in the tab Team. The core is a stand-in
// that says what each test has it say. The real one is tried in crates/crew.
import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { example } from "../../../../crates/contracts/ts/example";
import type {
  Answer,
  CommandError,
  ConnectionSetup,
  Event,
  OpenWork,
  Project,
  RunNow,
  Work,
} from "../../../../crates/contracts/ts/generated";
import { choose } from "./choose";
import { fakeCore, type Replies, sent, set } from "./fake-core";
import { tab } from "./panel";

const task = example.tasks[0];
if (!task) throw new Error("the example has no task");
const event = (sequence: number, kind: string, payload: object, more: object = {}) =>
  ({
    event_id: `e${sequence}`,
    sequence,
    timestamp: "2026-12-27T09:00:00Z",
    source: "live",
    schema_version: 1,
    run_id: "r",
    agent_id: "ann",
    session_id: "s",
    turn_id: "t",
    kind,
    payload,
    ...more,
  }) as unknown as Partial<Event>;
const about = { task_id: task.id, attempt_id: "try-1" };
const ended = (state: string, reason?: string) =>
  event(
    4,
    "attempt.ended",
    { state, ...(reason && { reason }), cost: { state: "included" }, tokens: { input: 5 } },
    about,
  );
const story = (...rest: Partial<Event>[]) => [
  event(1, "run.started", { name: "Build the arm", started_by: { who: "user" } }),
  event(2, "agent.joined", { name: "Ann", discipline: "mechanical", tier: "discipline", provider: "Written" }),
  event(3, "attempt.started", { title: task.title, from: { who: "user" } }, about),
  ...rest,
];

const run = (state: RunNow["state"], more: Partial<RunNow> = {}): Answer => ({
  answer: "run",
  value: {
    run_id: "r",
    state,
    budget: { prompts: 20 },
    used: { money: [], tokens: 1500, prompts: 4, cost_unknown: 1 },
    ...more,
  },
});
const noRun: Answer = { answer: "run", value: null };
const refused: CommandError = { code: "invalid", message: "It changed since.", next_step: "Look again." };

const setup = (provider: string, title: string, more: Partial<ConnectionSetup> = {}): ConnectionSetup => ({
  provider,
  title,
  state: "ready",
  connected: true,
  gets: [],
  choice: { on: true, pays: "plan", accepts_plan_risk: false, crew_on_plan: false },
  facts: {
    needs: "",
    costs: "",
    data: "",
    links: [],
    at_start: "It can change every file in its copy.",
    asks_who_pays: true,
    takes_key: true,
    keeps_key: false,
    can_sign_in: true,
    sign_in: "",
    can_sign_out: true,
    sign_out: "",
  },
  ...more,
});
const connections = (...value: ConnectionSetup[]): Answer => ({ answer: "connections", value });

const work = (open: Partial<OpenWork> | undefined, state: Work["attempt"]["state"] = "submitted"): Answer => ({
  answer: "work",
  value: {
    attempt: {
      id: "try-1",
      run_id: "r",
      task_id: task.id,
      agent_id: "ann",
      state,
      prompt_sent: true,
      started_at: "2026-12-27T09:00:00Z",
    },
    changes: [{ path: "notes.txt", diff: "+one line" }],
    ...(open && {
      open: {
        seen: "mark-1",
        conflicts: [],
        conditions: [],
        obeyed: [],
        steers: [],
        left_out: [],
        proposed: [],
        changed_nothing: false,
        ...open,
      },
    }),
  },
});

async function open(
  page: Page,
  replies: Replies,
  events: Partial<Event>[] = [],
  state = "queued",
  change?: (project: Project) => Project,
) {
  const problems: string[] = [];
  page.on("console", (m) => m.type() === "error" && problems.push(m.text()));
  page.on("pageerror", (e) => problems.push(e.message));
  const before = example.tasks.map((t) => t.state);
  for (const t of example.tasks) Object.assign(t, { state });
  await fakeCore(page, { example: true, events, replies, ...(change && { change }) });
  example.tasks.forEach((t, at) => {
    Object.assign(t, { state: before[at] });
  });
  await page.goto("/");
  await expect(page.locator("#status")).toContainText("is ready.");
  await page.getByText("Name and folder").click();
  await page.getByLabel("Name").fill("Desk arm");
  await page.getByLabel("Folder for the new project", { exact: true }).fill("/work/desk-arm");
  await page.getByRole("button", { name: "Send message" }).press("Enter");
  await tab(page, "Team");
  return problems;
}
/** Until dialogs and colours have faded. What turns for ever, such as a spinner, is left out. */
const still = (page: Page) =>
  page.waitForFunction(() =>
    document
      .getAnimations()
      .every((a) => a.playState !== "running" || a.effect?.getComputedTiming().endTime === Number.POSITIVE_INFINITY),
  );
/** In both themes, because a colour can be fine in one alone. */
const clean = async (page: Page, where: string) => {
  const flip = () => page.evaluate(() => document.documentElement.classList.toggle("dark"));
  // The buttons of a window are off for a moment after its content changed.
  await page.waitForTimeout(1_000);
  for (const _ of ["this theme", "the other"]) {
    await still(page);
    const { violations } = await new AxeBuilder({ page: page as never }).include(where).analyze();
    expect(violations.map((v) => `${v.id} ${v.nodes.map((n) => n.target)}`)).toEqual([]);
    await flip();
  }
};
const press = (page: Page, name: string | RegExp) => page.getByRole("button", { name }).press("Enter");

test("work starts with what the user chose, and with nothing that they did not", async ({ page }) => {
  const problems = await open(page, {
    read_run: [noRun],
    read_connections: [
      connections(setup("codex", "ChatGPT"), setup("grok", "Grok", { state: "signed_out" }), setup("claude", "Claude")),
    ],
    start_run: [run("going")],
  });
  await press(page, "Start work");
  const window = page.getByRole("dialog", { name: "Start work" });
  await expect(window).toContainText("Grok needs you to sign in.");
  await expect(window.getByRole("heading", { name: "Start work" })).toBeFocused();
  // openform picks unless the user does, and says from what before anything starts.
  await expect(window.getByRole("combobox", { name: "Agent" })).toHaveText("Auto");
  await expect(window).toContainText("openform picks for each task from ChatGPT, Claude (sonnet, opus).");
  expect(await sent(page, "start_run")).toEqual([]);

  await choose(window.getByRole("combobox", { name: "Agent" }), "codex");
  const unnamed = "No model is named, so it uses the one that is set up in ChatGPT.";
  await expect(window).toContainText(`Paid by your plan. ${unnamed} It can change every file in its copy.`);
  // Little is asked, and what is folded is said all the same.
  await expect(window.getByLabel("Agents at once")).toBeHidden();
  const more = window.getByRole("button", { name: /^(More|Fewer) choices$/ });
  await expect(window).toContainText("Up to 3 agents at once, no limit on minutes or prompts.");
  await more.press("Enter");
  await window.getByLabel("Model (optional)").fill("small");
  await expect(window).not.toContainText(unnamed);
  await expect(window).toContainText("It uses the model small.");
  await window.getByLabel("Model (optional)").fill("");
  await expect(window.getByLabel("For the whole run (USD)")).toHaveCount(0);
  await window.getByLabel("Prompts (none if empty)").fill("x");
  await more.press("Enter");
  await expect(window.getByLabel("Prompts (none if empty)")).toBeHidden();
  await window.getByRole("button", { name: "Start", exact: true }).press("Enter");
  await expect(window.getByRole("alert")).toContainText("The limit on prompts must be");
  // What is wrong is in sight again.
  await window.getByLabel("Prompts (none if empty)").fill("20");
  await expect(window).toContainText("Up to 3 agents at once, at most 20 prompts, no limit on minutes.");
  await clean(page, '[role="dialog"]');
  await window.getByRole("button", { name: "Start", exact: true }).press("Enter");
  await expect(window).toHaveCount(0);
  await expect(page.getByRole("region", { name: "Run", exact: true })).toContainText("Going");
  const [start] = await sent(page, "start_run");
  expect(start?.args).toMatchObject({
    run: { models: [{ models: [{ provider: "codex", paid: "plan" }] }], budget: { prompts: 20 }, without_cap: false },
  });
  expect(problems).toEqual([]);
});

test("an empty team offers one next step when nobody described the product", async ({ page }) => {
  await open(page, { read_run: [noRun] }, [], "queued", (p) => ({ ...p, tasks: [], brief: "", requirements: [] }));
  await expect(page.getByText("No agent works now. Let one plan the work.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Plan the work" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Go to the Brief" })).toHaveCount(0);
});

test("an empty team whose product is described has the work planned", async ({ page }) => {
  await open(page, { read_run: [noRun] }, [], "queued", (p) => ({ ...p, tasks: [] }));
  await expect(page.getByText("Let one plan the work, or add a task yourself.")).toBeVisible();
  await expect(page.getByText("No agent has worked on this project yet.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Go to the Brief" })).toHaveCount(0);
});

test("a paid key asks for limits, and what was typed stays when the core refuses", async ({ page }) => {
  await open(page, {
    read_run: [noRun],
    read_connections: [
      connections(
        setup("claude", "Claude", { choice: { on: true, pays: "key", accepts_plan_risk: false, crew_on_plan: false } }),
      ),
    ],
    start_run: [refused, run("going")],
  });
  await press(page, "Start work");
  const window = page.getByRole("dialog");
  // With no plan connected, Auto runs on the key and says so.
  await expect(window).toContainText("Every prompt with a key costs money.");
  const start = window.getByRole("button", { name: "Start", exact: true });
  await start.press("Enter");
  await expect(window.getByRole("alert")).toContainText("The limit on money must be an amount");
  await window.getByLabel("For the whole run (USD)").fill("5");
  await window.getByLabel("At most per prompt (USD)").fill("0.5");
  await start.press("Enter");
  await expect(window.getByRole("alert").filter({ hasText: "It changed since." })).toBeVisible();
  await expect(window.getByLabel("For the whole run (USD)")).toHaveValue("5");
  await start.press("Enter");
  await expect(window).toHaveCount(0);
  const starts = await sent(page, "start_run");
  expect(starts[1]?.args).toMatchObject({
    run: {
      budget: { money: { millionths: 5_000_000, currency: "USD" } },
      models: [
        {
          auto: true,
          models: [
            { model: "sonnet", paid: "key", most_per_prompt: { millionths: 500_000 } },
            { model: "opus", paid: "key", most_per_prompt: { millionths: 500_000 } },
          ],
        },
      ],
    },
  });
});

test("a run is paused, goes on and is stopped, and says what it used", async ({ page }) => {
  await open(
    page,
    {
      read_run: [run("going")],
      pause_run: [run("paused")],
      resume_run: [run("going")],
      stop_run: [run("stopping")],
    },
    story(),
    "running",
  );
  const bar = page.getByRole("region", { name: "Run", exact: true });
  await expect(bar).toContainText("Build the arm");
  await expect(bar).toContainText("4 of 20 prompts sent · 1,500 tokens · 1 prompt at a cost nobody reported");
  await press(page, "Pause");
  await expect(bar.getByRole("status")).toHaveText("Paused");
  // The button is gone, and the keyboard is still here.
  await expect(bar).toBeFocused();
  await press(page, "Go on");
  await expect(bar.getByRole("status")).toHaveText("Going");
  await press(page, "Stop all agents");
  await expect(bar.getByRole("status")).toHaveText("Stopping");
  await expect(bar.getByRole("button")).toHaveCount(0);
  expect((await sent(page, "stop_run"))[0]?.args).toMatchObject({ run_id: "r" });
  await clean(page, "#panel-agents");
});

test("what the run did meanwhile does not hide the answer to a press", async ({ page }) => {
  await open(page, { read_run: [run("going")] }, story(), "running");
  const bar = page.getByRole("region", { name: "Run", exact: true });
  await expect(bar.getByRole("status")).toHaveText("Going");
  // A core that takes its time: until the pause is answered, the run still goes.
  await page.evaluate(
    ([going, paused]) => {
      // biome-ignore lint/suspicious/noExplicitAny: the stand-in of fake-core.ts.
      const inside = (window as any).__TAURI_INTERNALS__;
      const { invoke } = inside;
      let now = going;
      let pauses = false;
      // biome-ignore lint/suspicious/noExplicitAny: whatever the app sends.
      inside.invoke = async (name: string, args: any) => {
        const { command, command_id } = args?.request ?? {};
        if (command === "pause_run") {
          pauses = true;
          await new Promise((resolve) => setTimeout(resolve, 2_500));
          pauses = false;
          now = paused;
        } else if (command !== "read_run") return invoke(name, args);
        // biome-ignore lint/suspicious/noExplicitAny: the test looks at it.
        else (window as any).readDuring ||= pauses;
        return { command_id, result: "done", answer: now };
      };
    },
    [run("going"), run("paused")] as const,
  );
  await press(page, "Pause");
  await page.evaluate(
    ([e, project_id]) => {
      const events = [{ ...e, project_id }];
      // biome-ignore lint/suspicious/noExplicitAny: the stand-in of fake-core.ts.
      (window as any).fake.tell({ stream: { stream: "project", project_id }, events, previews: [], head: 4 });
    },
    [ended("submitted"), example.manifest.id] as const,
  );
  await page.waitForTimeout(3_200);
  await expect(bar.getByRole("status")).toHaveText("Paused");
  // biome-ignore lint/suspicious/noExplicitAny: set above.
  expect(await page.evaluate(() => (window as any).readDuring)).toBe(false);
});

const judged = { text: "It looks right", checked_by: { by: "user" } } as const;
test("finished work is judged by the user, and the yes names what was seen", async ({ page }) => {
  const make = { by: "command" as const, program: "make", arguments: [] };
  const built = { condition: { text: "The firmware builds", checked_by: make }, met: false };
  const problems = await open(
    page,
    {
      read_run: [noRun],
      read_work: [
        work({ conditions: [{ condition: judged, met: false }, built] }),
        work({ conditions: [{ condition: judged, met: false }, built] }),
        work(undefined, "merged"),
      ],
      decide_work: [{ answer: "done" }],
    },
    story(ended("submitted")),
    "submitted",
  );
  const tasks = page.getByRole("region", { name: "Tasks" });
  await expect(tasks).toContainText("Needs you");
  await expect(tasks).toContainText("For you: 1 condition to judge.");
  await press(page, /^Decide: /);
  const window = page.getByRole("dialog", { name: task.title });
  await expect(window).toContainText("It is not in the project yet.");
  // Nothing that says yes has the focus.
  await expect(window.getByRole("heading", { name: task.title })).toBeFocused();
  await clean(page, '[role="dialog"]');
  // Nobody can say that a command passed.
  await expect(window).toContainText("The firmware builds");
  await expect(window.getByRole("button", { name: /^It is met: / })).toHaveCount(1);
  await window.getByLabel("What did you see?").fill("Turned it by hand");
  await window.getByRole("button", { name: "It is met: It looks right" }).click();
  await expect(window).toContainText("This work is in the project.");
  await expect(window.getByRole("status")).toHaveText("Noted that this condition is met.");
  const decisions = await sent(page, "decide_work");
  expect(decisions.map((d) => d.args)).toMatchObject([
    {
      attempt_id: "try-1",
      decision: { decide: "confirm", condition: judged, seen: "mark-1", note: "Turned it by hand" },
    },
  ]);
  expect(problems).toEqual([]);
});

test("a yes that was refused is told, and the work is read again", async ({ page }) => {
  const agree = work({
    obeyed: [{ path: "AGENT.sh", why: "A shell runs it.", change: { path: "AGENT.sh", diff: "+rm x" } }],
    left_out: [
      { path: "key.txt", why: "It looks like a password or a key.", can_take: true },
      { path: "out/", why: "Git ignores it.", can_take: false },
    ],
    steers: ["AGENTS.md"],
  });
  await open(
    page,
    { read_run: [noRun], read_work: [agree], decide_work: [refused, { answer: "done" }] },
    story(ended("submitted")),
    "submitted",
  );
  await press(page, /^Decide: /);
  const window = page.getByRole("dialog");
  await expect(window).toContainText("changes what later agents are told: AGENTS.md");
  await expect(window.getByRole("button", { name: "Take it: out/" })).toHaveCount(0);
  const reads = (await sent(page, "read_work")).length;
  await window.getByRole("button", { name: "Agree to this change: AGENT.sh" }).click();
  await expect(window.getByRole("alert")).toContainText("It changed since. Look again.");
  expect((await sent(page, "read_work")).length).toBeGreaterThan(reads);
  await window.getByRole("button", { name: "Leave it out: key.txt" }).click();
  await expect(window.getByRole("status")).toHaveText("key.txt stays out.");
  expect((await sent(page, "decide_work")).map((d) => (d.args as { decision: object }).decision)).toEqual([
    { decide: "agree", path: "AGENT.sh", seen: "mark-1" },
    { decide: "left_out", path: "key.txt", take: false },
  ]);
  await clean(page, '[role="dialog"]');
});

test("conditions that were changed during the work are shown beside the old ones, and need the user", async ({
  page,
}) => {
  const before = [
    { text: "The firmware builds", checked_by: { by: "command" as const, program: "make", arguments: ["check"] } },
  ];
  const changed = work({ conditions: [{ condition: judged, met: false }], conditions_before: before });
  const problems = await open(
    page,
    { read_run: [noRun], read_work: [changed], decide_work: [{ answer: "done" }] },
    story(ended("submitted")),
    "submitted",
  );
  await expect(page.getByRole("region", { name: "Tasks" })).toContainText("For you: what it has to meet was changed.");
  await press(page, /^Decide: /);
  const window = page.getByRole("dialog");
  await expect(window.getByRole("list", { name: "When the agent began" })).toHaveText("The firmware buildsmake check");
  await expect(window.getByRole("list", { name: "Now" })).toHaveText("It looks rightYou judge this.");
  // Nothing else can be said about it before that.
  await expect(window.getByRole("button", { name: /It is met|Put it into the project|Check again/ })).toHaveCount(0);
  await clean(page, '[role="dialog"]');
  await window.getByRole("button", { name: "Agree to the new ones" }).click();
  await expect(window.getByRole("status")).toHaveText("The new conditions count for this work.");
  expect((await sent(page, "decide_work")).map((d) => (d.args as { decision: object }).decision)).toEqual([
    { decide: "new_conditions", seen: "mark-1" },
  ]);
  await window.getByRole("button", { name: "Put the old ones back" }).click();
  await expect(window.getByRole("status")).toHaveText("The task has its old conditions again.");
  const edits = (await sent(page, "change_project")).at(-1)?.args as { edits: object[] };
  expect(edits.edits).toMatchObject([
    { edit: "write", record: { record: "task", value: { id: task.id, title: task.title, done_when: before } } },
  ]);
  expect(problems).toEqual([]);
});

test("a clash shows both sides, and takes the user's own text", async ({ page }) => {
  const clash = work({
    conflicts: [
      {
        id: "c1",
        attempt_id: "try-1",
        at: { at: "text", path: "notes.txt", first_line: 2, last_line: 2 },
        base: { side: "text", text: "old" },
        project: { side: "text", text: "mine" },
        attempt: { side: "text", text: "theirs" },
      },
    ],
  });
  await open(
    page,
    { read_run: [noRun], read_work: [clash], decide_work: [{ answer: "done" }] },
    story(ended("submitted")),
    "submitted",
  );
  await expect(page.getByRole("region", { name: "Tasks" })).toContainText("For you: 1 clash.");
  await press(page, /^Decide: /);
  const window = page.getByRole("dialog");
  await expect(window.getByLabel("In the project now: notes.txt, line 2")).toHaveText("mine");
  await expect(window.getByLabel("From the agent: notes.txt, line 2")).toHaveText("theirs");
  await expect(window.getByRole("button", { name: /Keep both wires/ })).toHaveCount(0);
  await window.getByRole("button", { name: /^Write it yourself/ }).click();
  await window.getByLabel("What stands there instead").fill("both");
  await clean(page, '[role="dialog"]');
  await window.getByRole("button", { name: /^Use this text/ }).click();
  await expect(window.getByRole("status")).toContainText("Your text stays");
  expect((await sent(page, "decide_work"))[0]?.args).toMatchObject({
    decision: { decide: "settle", conflict_id: "c1", answer: { take: "text", value: "both" } },
  });
});

test("work goes back only with a reason", async ({ page }) => {
  await open(
    page,
    {
      read_run: [noRun],
      read_work: [work({}), work({}), work(undefined, "rejected")],
      decide_work: [{ answer: "done" }],
    },
    story(ended("submitted")),
    "submitted",
  );
  await press(page, /^Look at the work: /);
  const window = page.getByRole("dialog");
  const back = window.getByRole("button", { name: "Send it back to be done again" });
  const why = window.getByLabel("What is wrong with it");
  await why.fill("The lid is too thin");
  await expect(back).toBeEnabled();
  await why.fill("  ");
  await expect(back).toBeDisabled();
  await why.fill("The lid is too thin");
  await back.click();
  await expect(window).toContainText("This work is not in the project. It is kept.");
  expect((await sent(page, "decide_work"))[0]?.args).toMatchObject({
    decision: { decide: "send_back", why: "The lid is too thin", again: true },
  });
});

test("work that was cut short waits for the user's choice", async ({ page }) => {
  await open(
    page,
    { read_run: [noRun], decide_task: [refused, { answer: "done" }] },
    story(ended("interrupted", "openform was closed.")),
    "interrupted",
  );
  const tasks = page.getByRole("region", { name: "Tasks" });
  await expect(tasks).toContainText("openform was closed.");
  await press(page, /^Go on from it: /);
  await expect(tasks.getByRole("alert")).toContainText("It changed since. Look again.");
  await press(page, /^Drop it: /);
  await expect.poll(async () => (await sent(page, "decide_task")).length).toBe(2);
  expect((await sent(page, "decide_task")).map((d) => (d.args as { choice: string }).choice)).toEqual([
    "continue",
    "drop",
  ]);
  await clean(page, "#panel-agents");
});

test("a task is added with its conditions, and without one nothing can start", async ({ page }) => {
  const changed: Answer = { answer: "changed", value: { changes: [], outside: [], notices: [] } };
  await open(page, { read_run: [noRun], change_project: [refused, changed] }, [], "accepted");
  await expect(page.getByRole("button", { name: "Start work" })).toBeDisabled();
  await press(page, "Add a task");
  const window = page.getByRole("dialog", { name: "Add a task" });
  await expect(window.getByLabel("What is to be done")).toBeFocused();
  await window.getByLabel("What is to be done").fill("Print the lid");
  await window.getByLabel(/^It is done when/).fill("It fits\n\n It fits \nNo gap");
  // It was off until now, and fades in.
  await expect(window.getByRole("button", { name: "Add the task" })).toHaveCSS("opacity", "1");
  await clean(page, '[role="dialog"]');
  await window.getByRole("button", { name: "Add the task" }).press("Enter");
  // What was typed stays, and the next try is the same task.
  await expect(window.getByRole("alert")).toContainText("It changed since. Look again.");
  await expect(window.getByLabel("What is to be done")).toHaveValue("Print the lid");
  await window.getByRole("button", { name: "Add the task" }).press("Enter");
  await expect(window).toHaveCount(0);
  const [first, change] = await sent(page, "change_project");
  expect(change?.args).toEqual(first?.args);
  expect(change?.args).toMatchObject({
    edits: [
      {
        edit: "write",
        record: {
          record: "task",
          value: {
            title: "Print the lid",
            state: "queued",
            done_when: [
              { text: "It fits", checked_by: { by: "user" } },
              { text: "No gap", checked_by: { by: "user" } },
            ],
          },
        },
      },
    ],
  });
});

test("the screen follows what agents change, and not its own changes", async ({ page }) => {
  await open(page, { read_run: [noRun] }, story(), "running");
  const reads = async () => (await sent(page, "open_project")).length;
  const before = await reads();
  const tell = (by: object, sequence: number) =>
    page.evaluate(
      ([by, sequence, project_id]) => {
        const e = {
          event_id: `x${sequence}`,
          sequence,
          timestamp: "2026-12-27T09:00:00Z",
          source: "live",
          schema_version: 1,
          project_id,
          kind: "project.changed",
          payload: { by, changes: [] },
        };
        const stream = { stream: "project", project_id };
        // biome-ignore lint/suspicious/noExplicitAny: the stand-in of fake-core.ts.
        (window as any).fake.tell({ stream, events: [e], previews: [], head: sequence });
      },
      [by, sequence, example.manifest.id] as const,
    );
  await tell({ who: "user" }, 4);
  await page.waitForTimeout(800);
  expect(await reads()).toBe(before);
  await tell({ who: "agent", agent_id: "ann" }, 5);
  await tell({ who: "openform" }, 6);
  await expect.poll(reads).toBe(before + 1);
  await page.waitForTimeout(800);
  expect(await reads()).toBe(before + 1);
});

const written = (page: Page) =>
  sent(page, "change_project").then((all) =>
    all.flatMap((c) => (c.args as { edits: { edit: string; record?: { value: object }; target?: object }[] }).edits),
  );

test("an agent plans the work in a run of its own, and nothing stays behind when it is refused", async ({ page }) => {
  const problems = await open(
    page,
    {
      read_run: [noRun],
      read_connections: [connections(setup("codex", "ChatGPT"), setup("claude", "Claude"))],
      start_run: [refused, run("going")],
    },
    [],
    "accepted",
  );
  // There is nothing to do yet, and planning needs nothing.
  await expect(page.getByRole("button", { name: "Start work" })).toBeDisabled();
  await press(page, "Plan the work");
  const window = page.getByRole("dialog", { name: "Plan the work" });
  await expect(window).toContainText("no task is added before you say which ones you want");
  // One agent, and openform picks it unless the user does.
  await expect(window.getByRole("button", { name: "Add an agent" })).toHaveCount(0);
  const start = window.getByRole("button", { name: "Start planning" });
  await expect(window.getByRole("combobox", { name: "Agent" })).toHaveText("Auto");
  expect(await written(page)).toEqual([]);
  await choose(window.getByRole("combobox", { name: "Agent" }), "claude");
  await expect(window).toContainText("Paid by your plan.");
  await window.getByLabel("What it should think of (optional)").fill("I have no soldering iron");
  await clean(page, '[role="dialog"]');

  await start.press("Enter");
  await expect(window.getByRole("alert").filter({ hasText: "It changed since." })).toBeVisible();
  const [made, gone] = await written(page);
  expect(made?.record?.value).toMatchObject({ discipline: "lead", detail: "I have no soldering iron" });
  const idOf = (edit: typeof made) => (edit?.record?.value as { id: string } | undefined)?.id;
  expect(gone).toMatchObject({ edit: "remove", target: { record: "task", id: idOf(made) } });

  await start.press("Enter");
  await expect(window).toHaveCount(0);
  const second = idOf((await written(page)).at(-1));
  const runs = await sent(page, "start_run");
  expect(runs.at(-1)?.args).toMatchObject({
    run: { only: [second], at_once: 1, models: [{ models: [{ provider: "claude", paid: "plan" }] }] },
  });
  expect(problems).toEqual([]);
});

test("planning takes up only a task of its own, and shows what that one was told", async ({ page }) => {
  const lead = { ...task, state: "queued" as const, discipline: "lead" as const, detail: "Written by hand" };
  const asks = {
    read_run: [noRun],
    read_connections: [connections(setup("codex", "ChatGPT"))],
    start_run: [run("going")],
  };
  const box = page.getByLabel("What it should think of (optional)");
  const plan = async () => {
    await press(page, "Plan the work");
    await expect(page.getByRole("combobox", { name: "Agent" })).toHaveText("Auto");
  };
  // One that the user made by hand is not touched.
  await open(page, asks, [], "queued", (p) => ({ ...p, tasks: [{ ...lead, id: "by-hand" }] }));
  await plan();
  await expect(box).toHaveValue("");
  await press(page, "Start planning");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  const [made] = await written(page);
  expect(made?.record?.value).toMatchObject({ id: expect.stringMatching(/^plan-/) });
});

test("a planning that did not start is taken up again, with its text in sight", async ({ page }) => {
  const old = { ...task, id: "plan-1", state: "queued" as const, discipline: "lead" as const, detail: "No soldering" };
  const waits = { ...old, waits_for: ["gone"] };
  const asks = {
    read_run: [noRun],
    read_connections: [connections(setup("codex", "ChatGPT"))],
    start_run: [run("going")],
  };
  await open(page, asks, [], "queued", (p) => ({ ...p, tasks: [waits] }));
  await press(page, "Plan the work");
  await expect(page.getByLabel("What it should think of (optional)")).toHaveValue("No soldering");
  await page.getByLabel("What it should think of (optional)").fill("");
  await expect(page.getByRole("combobox", { name: "Agent" })).toHaveText("Auto");
  await press(page, "Start planning");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  const [made] = await written(page);
  expect(made?.record?.value).toMatchObject({ id: "plan-1", detail: "", waits_for: [], done_when: [] });
});

test("the user takes exactly the proposed tasks that are on screen, as they changed them", async ({ page }) => {
  const [requirement] = example.requirements;
  if (!requirement) throw new Error("the example has no requirement");
  const cheap = { ...requirement, id: "cheap", text: "Costs less than 30 €" };
  const proposal = (id: string, title: string, waits_for: string[], requirements = [requirement.id]) => ({
    id,
    title,
    detail: `About ${title}`,
    state: "queued" as const,
    waits_for,
    requirements,
    discipline: "mechanical" as const,
    done_when: [
      { text: "It is thick enough", checked_by: { by: "command" as const, program: "make", arguments: ["check"] } },
      judged,
    ],
  });
  const proposed = [proposal("p1", "Draw the lid", [], [cheap.id]), proposal("p2", "Print the lid", ["p1"])];
  const problems = await open(
    page,
    {
      read_run: [noRun],
      read_work: [work({ proposed, changed_nothing: true })],
      decide_work: [refused, { answer: "done" }],
    },
    story(ended("submitted")),
    "submitted",
    (p) => ({ ...p, requirements: [requirement, cheap] }),
  );
  await expect(page.getByRole("region", { name: "Tasks" })).toContainText("For you: 2 proposed tasks to decide about.");
  await press(page, /^Decide: /);
  const window = page.getByRole("dialog");
  await expect(window).toContainText("None of them is in the project yet.");
  await expect(window.getByRole("button", { name: "Accept it as done" })).toHaveCount(0);
  const second = window.getByRole("group", { name: "Print the lid" });
  await expect(second).toContainText("make check");
  await expect(second).toContainText("You judge this.");
  await expect(second).toContainText("It waits for: Draw the lid.");
  await expect(second).toContainText(`It is for: ${requirement.text}.`);
  await clean(page, '[role="dialog"]');

  // A requirement that no task is for shows as soon as its only task is left out.
  await expect(window).not.toContainText("No task is for");
  await window.getByRole("checkbox", { name: "Draw the lid" }).click();
  await expect(window).toContainText("No task is for this requirement:");
  await expect(window.getByRole("list").getByText(cheap.text, { exact: true })).toBeVisible();
  await expect(second).toContainText("Draw the lid (left out, so not any more)");
  await second.getByText("Change the words").click();
  await second.getByRole("textbox", { name: "Title" }).fill("");
  await expect(window.getByRole("button", { name: "Add this task" })).toBeDisabled();
  await second.getByRole("textbox", { name: "Title" }).fill("Print the lid in PETG");
  await second.getByRole("checkbox", { name: "I judge this, not the command: It is thick enough" }).click();
  await window.getByRole("button", { name: "Add this task" }).click();
  await expect(window.getByRole("alert")).toContainText("It changed since.");
  // Nothing that the user changed is lost by that, nor by closing the window.
  await window.getByRole("button", { name: "Close" }).last().click();
  await press(page, /^Decide: /);
  await expect(second.getByRole("checkbox", { name: "Print the lid in PETG" })).toBeChecked();
  await window.getByRole("button", { name: "Add this task" }).click();
  await expect(window.getByRole("status")).toHaveText("The task is in the project.");
  const last = (await sent(page, "decide_work")).at(-1);
  expect((last?.args as { decision?: object } | undefined)?.decision).toEqual({
    decide: "take_tasks",
    seen: "mark-1",
    tasks: [
      {
        ...proposed[1],
        title: "Print the lid in PETG",
        waits_for: [],
        done_when: [{ text: "It is thick enough", checked_by: { by: "user" } }, judged],
      },
    ],
  });
  expect(problems).toEqual([]);
});

test("a core that cannot run agents shows no controls for it", async ({ page }) => {
  await open(page, {}, story(ended("submitted")), "submitted");
  await expect(page.getByRole("region", { name: "Tasks" })).toContainText(task.title);
  await expect(page.getByRole("button", { name: /Start work|^Decide|^Look at the work/ })).toHaveCount(0);
  await set(page, {});
});
