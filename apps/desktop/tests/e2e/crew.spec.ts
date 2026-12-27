// The crew in the app, on written events. The core and the agents are stand-ins.
import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import type { Event } from "../../../../crates/contracts/ts/generated";
import { fakeCore, sent } from "./fake-core";
import { tab } from "./panel";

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
const story = [
  event(1, "agent.joined", { name: "Ann", discipline: "mechanical", tier: "lead", provider: "Written" }),
  event(2, "turn.started", {}),
  event(3, "tool.started", { call: "a", tool: "edit", label: "Turning the arm", part_id: "arm" }),
];
const later = [
  event(4, "tool.ended", {
    call: "a",
    outcome: "completed",
    interrupted: false,
    files: [{ path: "a.txt", diff: "+1" }],
  }),
  event(5, "tool.started", { call: "b", tool: "command", label: "Thinking" }),
];

async function open(page: Page, events: Partial<Event>[], panel: string) {
  const problems: string[] = [];
  page.on("console", (m) => m.type() === "error" && problems.push(m.text()));
  page.on("pageerror", (e) => problems.push(e.message));
  await fakeCore(page, { example: true, events });
  const arm = [{ solid: "box", half_mm: [60, 6, 8], at_mm: [60, 0, 0] }];
  await page.addInitScript((shapes) => Object.assign(window, { openformSupply: { shapes } }), { arm });
  await page.goto("/");
  await expect(page.locator("#status")).toContainText("is ready.");
  await page.getByText("Name and folder").click();
  await page.getByLabel("Name").fill("Desk arm");
  await page.getByLabel("Folder for the new project", { exact: true }).fill("/work/desk-arm");
  await page.getByRole("button", { name: "Start making" }).press("Enter");
  await tab(page, panel);
  return problems;
}

test("an agent is stopped from its details, with its own session", async ({ page }) => {
  const problems = await open(page, story, "Agents");
  await page.getByRole("button", { name: /Ann/ }).first().click();
  await page.getByRole("button", { name: "Stop Ann" }).press("Enter");
  await expect(page.getByRole("button", { name: "Stopping Ann" })).toBeVisible();
  const [stop] = await sent(page, "stop");
  expect(stop?.args).toMatchObject({ session_id: "s", project_id: expect.any(String) });
  expect(problems).toEqual([]);
});

test("a change is read from the core, and the timeline can show one agent", async ({ page }) => {
  await open(page, [...story, ...later], "Agents");
  await page.getByRole("button", { name: /Ann/ }).first().click();
  await page.locator("summary", { hasText: "Changes" }).click();
  await page.locator("summary", { hasText: "a.txt" }).click();
  await expect(page.locator("pre")).toHaveText("+1");
  await page.getByRole("button", { name: "Timeline" }).press("Enter");
  await page.getByRole("combobox", { name: "Show the events of" }).selectOption({ label: "Ann" });
  await expect(page.getByRole("list", { name: "Events, newest first" })).toContainText("Ann: Turning the arm");
  const { violations } = await new AxeBuilder({ page: page as never }).include("#panel-agents").analyze();
  expect(violations.map((v) => `${v.id} ${v.nodes.map((n) => n.target)}`)).toEqual([]);
});

test("a named cursor is on the part that an event names, and gone with the next action", async ({ page }) => {
  const problems = await open(page, story, "Model");
  const cursor = page.locator('[data-cursor="ann"]');
  await expect(cursor).toContainText("Ann");
  await expect(cursor).toContainText("Turning the arm");
  // The view under it still turns, and the cursor goes along.
  const head = page.locator(".crew-cursor-head");
  const before = await head.getAttribute("transform");
  await page.getByRole("button", { name: "Tip up" }).press("Enter");
  await expect.poll(() => head.getAttribute("transform")).not.toBe(before);
  expect(problems).toEqual([]);
});

test("a cursor from a replay says that it is one", async ({ page }) => {
  await open(
    page,
    story.map((e) => ({ ...e, source: "replay" }) as Partial<Event>),
    "Model",
  );
  await expect(page.locator('[data-cursor="ann"]')).toBeVisible();
  await expect(page.getByRole("tabpanel").getByText("Replay of recorded events")).toBeVisible();
});

test("an agent whose action names no part has no cursor", async ({ page }) => {
  await open(page, [...story, ...later], "Model");
  await expect(page.locator("canvas")).toHaveAttribute("data-drawn", /[1-9]/);
  await expect(page.locator("[data-cursor]")).toHaveCount(0);
});
