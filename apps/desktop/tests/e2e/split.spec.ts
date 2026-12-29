// Agents share a first big request, with no question before. The core is a stand-in,
// so no agent runs here.
import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import type { ConnectionSetup } from "../../../../crates/contracts/ts/generated";
import { fakeCore, sent } from "./fake-core";

const setup: ConnectionSetup = {
  provider: "codex",
  title: "ChatGPT",
  state: "ready",
  gets: [],
  choice: { on: true, pays: "plan", accepts_plan_risk: false, crew_on_plan: false },
  models: [{ id: "gpt-6.2-sol", name: "Sol", on: true }],
  facts: {
    needs: "",
    costs: "",
    data: "",
    links: [],
    at_start: "It can change files.",
    asks_who_pays: true,
    takes_key: true,
    keeps_key: false,
    can_sign_in: true,
    sign_in: "",
    can_sign_out: true,
    sign_out: "",
  },
};

const ASK = "Design me a desk lamp that waves";

async function open(page: Page) {
  await fakeCore(page, {
    events: "live",
    empty: true,
    replies: {
      read_connections: [{ answer: "connections", value: [setup] }],
      read_run: [
        {
          answer: "run",
          value: {
            run_id: "r",
            state: "going",
            budget: {},
            used: { money: [], tokens: 0, prompts: 0, cost_unknown: 0 },
          },
        },
      ],
      stop_run: [
        {
          answer: "run",
          value: {
            run_id: "r",
            state: "going",
            budget: {},
            used: { money: [], tokens: 0, prompts: 0, cost_unknown: 0 },
          },
        },
      ],
      start_run: [
        {
          answer: "run",
          value: {
            run_id: "r",
            state: "going",
            budget: {},
            used: { money: [], tokens: 0, prompts: 0, cost_unknown: 0 },
          },
        },
      ],
    },
  });
  await page.addInitScript(() => Object.assign(window, { openformAgent: {} }));
  await page.goto("/");
  await expect(page.locator("#status")).toContainText("is ready.");
  await page.getByText("Name and folder").click();
  await page.getByLabel("Name").fill("Lamp");
  await page.getByLabel("Folder for the new project", { exact: true }).fill("/work/lamp");
  await page.getByRole("button", { name: "Send message" }).press("Enter");
  const box = page.getByRole("textbox", { name: "Request" });
  await box.fill(ASK);
  await page.getByRole("button", { name: "Send message" }).press("Enter");
}

/** The first task's agent joins the run, begins and writes. */
async function tell(page: Page) {
  await page.evaluate(() => {
    const w = window as unknown as {
      fake: { tell: (batch: unknown) => void };
      head?: number;
      sent: { command: string; args?: Record<string, never> }[];
    };
    const args = (name: string) => w.sent.find((s) => s.command === name && s.args)?.args as unknown;
    const project = w.sent
      .map((s) => (s.args as { stream?: { project_id?: string } } | undefined)?.stream?.project_id)
      .find(Boolean);
    const task = (args("change_project") as { edits: { record: { value: { id: string } } }[] }).edits[0]?.record.value
      .id;
    const at = { run_id: "r", agent_id: "ann", session_id: "s", turn_id: "t", task_id: task, attempt_id: "a1" };
    const told: [string, object][] = [
      ["run.started", { name: "Build", started_by: { who: "user" } }],
      [
        "agent.joined",
        { name: "Ann", discipline: "lead", tier: "discipline", provider: "codex", model: "gpt-6.2-sol" },
      ],
      ["attempt.started", { title: "Brief and parts", from: { who: "user" } }],
      ["turn.started", { prompt: "Go", asked_by: { who: "openform" } }],
      ["reply.text", { block: "b", first_piece: 0, last_piece: 0, text: "I added the lamp head." }],
      ["turn.ended", { outcome: "completed", interrupted: false }],
    ];
    const events = told.map(([kind, payload], i) => ({
      event_id: `split-${i}`,
      sequence: (w.head ?? 0) + i + 1,
      timestamp: "2026-12-29T09:00:00Z",
      source: "test",
      schema_version: 1,
      project_id: project,
      kind,
      payload,
      ...at,
    }));
    w.fake.tell({
      stream: { stream: "project", project_id: project },
      events,
      previews: [],
      head: (w.head ?? 0) + events.length,
    });
  });
}

test("a big first request goes to agents with no question, and can be stopped", async ({ page }) => {
  await open(page);
  const agents = page.getByRole("region", { name: "Agents on your request" });
  await expect(agents).toContainText("Brief and parts");
  await expect(agents).toContainText("waiting");
  // The chat alone says what was asked, and then who does what and what it said.
  await expect(agents).toContainText(ASK);
  await expect(agents).toContainText("0 of 4 done");
  await expect.poll(async () => (await sent(page, "change_project")).length).toBeGreaterThan(0);
  await tell(page);
  await expect(agents).toContainText("Codex, gpt-6.2-sol");
  await expect(agents.locator(".crew-character")).toHaveCount(4);
  await expect(agents).toContainText("I added the lamp head.");
  // An agent of the run is not taken for a chat of the user's own.
  await expect(page.locator("#panel-session")).not.toContainText("This session has ended");
  await expect(page.getByRole("textbox", { name: "Request" })).toHaveValue("");
  const [run] = await sent(page, "start_run");
  expect(JSON.stringify(run)).toContain('"at_once":2');
  expect(JSON.stringify(run)).toContain('"prompts":8');
  expect(await sent(page, "start_session")).toEqual([]);
  await page.screenshot({ path: test.info().outputPath("going.png") });
  const { violations } = await new AxeBuilder({ page: page as never }).include("#panel-session").analyze();
  expect(violations.map((v) => v.id)).toEqual([]);
  await agents.getByRole("button", { name: "Stop all agents" }).press("Enter");
  await expect.poll(async () => (await sent(page, "stop_run")).length).toBe(1);
  await agents.getByRole("button", { name: "Open Team" }).press("Enter");
  await expect(page.getByRole("tab", { name: "Team" })).toHaveAttribute("aria-selected", "true");
});

test("turned off, the request goes to the chat", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("openform.split", "off"));
  await open(page);
  await expect.poll(async () => (await sent(page, "start_session")).length).toBe(1);
  expect(await sent(page, "start_run")).toEqual([]);
});
