// The one question before agents share a first request. The core is a stand-in,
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

test("one yes makes the tasks and starts them, and nothing starts before it", async ({ page }) => {
  await open(page);
  const card = page.getByRole("region", { name: "Split this between agents?" });
  await expect(card).toContainText("ChatGPT (Sol, its usual model), on your plan.");
  expect(await sent(page, "start_run")).toEqual([]);
  expect(await sent(page, "start_session")).toEqual([]);
  const { violations } = await new AxeBuilder({ page: page as never }).include("#panel-session").analyze();
  expect(violations.map((v) => v.id)).toEqual([]);
  await page.screenshot({ path: test.info().outputPath("ask.png") });

  await card.getByRole("button", { name: "Split between agents" }).press("Enter");
  const agents = page.getByRole("region", { name: "Agents on your request" });
  await expect(agents).toContainText("Brief and parts");
  await expect(agents).toContainText("waiting");
  await expect(page.getByRole("textbox", { name: "Request" })).toHaveValue("");
  const [run] = await sent(page, "start_run");
  expect(JSON.stringify(run)).toContain('"at_once":2');
  expect(await sent(page, "start_session")).toEqual([]);
  await page.screenshot({ path: test.info().outputPath("going.png") });
  await agents.getByRole("button", { name: "Open Team" }).press("Enter");
  await expect(page.getByRole("tab", { name: "Team" })).toHaveAttribute("aria-selected", "true");
});

test("just this chat starts a chat, and asks nothing again", async ({ page }) => {
  await open(page);
  await page.getByRole("button", { name: "Just this chat" }).press("Enter");
  await expect.poll(async () => (await sent(page, "start_session")).length).toBe(1);
  expect(await sent(page, "start_run")).toEqual([]);
});
