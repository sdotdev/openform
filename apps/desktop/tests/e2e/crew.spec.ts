// The crew in the app, on written events. The core and the agents are stand-ins.
import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import type { Event } from "../../../../crates/contracts/ts/generated";
import { choose } from "./choose";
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
  await page.getByRole("button", { name: "Send message" }).press("Enter");
  await tab(page, panel);
  return problems;
}

test("an agent is stopped from its details, with its own session", async ({ page }) => {
  const problems = await open(page, story, "Team");
  await page.getByRole("button", { name: /Ann/ }).first().click();
  await page.getByRole("button", { name: "Stop Ann" }).press("Enter");
  await expect(page.getByRole("button", { name: "Stopping Ann" })).toBeVisible();
  const [stop] = await sent(page, "stop");
  expect(stop?.args).toMatchObject({ session_id: "s", project_id: expect.any(String) });
  expect(problems).toEqual([]);
});

test("a change is read from the core, and the timeline can show one agent", async ({ page }) => {
  await open(page, [...story, ...later], "Team");
  await page.getByRole("button", { name: /Ann/ }).first().click();
  await page.locator("summary", { hasText: "Changes" }).click();
  await page.locator("summary", { hasText: "a.txt" }).click();
  await expect(page.locator("pre")).toHaveText("+1");
  await page.getByRole("button", { name: "Timeline" }).press("Enter");
  await choose(page.getByRole("combobox", { name: "Show the events of" }), { label: "Ann" });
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
  await page.getByRole("button", { name: "Turn and zoom" }).press("Enter");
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

// What a chat really sends: a session, and neither a run nor an agent.
const talk = (sequence: number, kind: string, payload: object) =>
  event(sequence, kind, payload, { run_id: undefined, agent_id: undefined, session_id: "talk", turn_id: "one" });
const chat = [
  talk(1, "session.ready", { provider: "codex", resumed: false, model: "a-model" }),
  talk(2, "turn.started", { prompt: "Make the arm longer", asked_by: { who: "user" } }),
  talk(3, "tool.started", { call: "a", tool: "edit", label: "Editing the arm", part_id: "arm" }),
];

test("a chat that works on the project is in the Team tab, with what it was asked and what it changed", async ({
  page,
}) => {
  const ended = talk(4, "tool.ended", {
    call: "a",
    outcome: "completed",
    interrupted: false,
    files: [{ path: "arm.txt", diff: "+longer" }],
  });
  const problems = await open(page, [...chat, ended], "Team");
  const team = page.locator("#panel-agents");
  await expect(team).not.toContainText("No agent has worked");
  await page
    .getByRole("button", { name: /Chat 1/ })
    .first()
    .click();
  const details = page.getByRole("region", { name: "Chat 1 details" });
  await expect(details).toContainText("Codex · a-model");
  await expect(details).toContainText("Make the arm longer");
  await page.locator("summary", { hasText: "Changes" }).click();
  await page.locator("summary", { hasText: "arm.txt" }).click();
  await expect(page.locator("pre")).toHaveText("+longer");
  await page.getByRole("button", { name: "Stop Chat 1" }).press("Enter");
  const [stop] = await sent(page, "stop");
  expect(stop?.args).toMatchObject({ session_id: "talk" });
  const { violations } = await new AxeBuilder({ page: page as never }).include("#panel-agents").analyze();
  expect(violations.map((v) => `${v.id} ${v.nodes.map((n) => n.target)}`)).toEqual([]);
  expect(problems).toEqual([]);
});

test("the crew and the chats stand apart, and one button shows who works in the other", async ({ page }) => {
  const after = story.map((e, at) => ({ ...e, event_id: `r${at}`, sequence: at + 4 }) as Partial<Event>);
  await open(page, [...chat, ...after], "Team");
  await expect(page.getByRole("button", { name: /^Ann/ }).first()).toBeVisible();
  await expect(page.getByRole("button", { name: /^Chat 1/ })).toHaveCount(0);
  await page.getByRole("button", { name: "Your chats (1 at work)" }).press("Enter");
  await expect(page.getByRole("button", { name: /^Chat 1/ }).first()).toBeVisible();
  await expect(page.getByRole("button", { name: /^Ann/ })).toHaveCount(0);
});

test("a chat has its cursor on the part that it works on", async ({ page }) => {
  await open(page, chat, "Model");
  await expect(page.locator('[data-cursor="talk"]')).toContainText("Editing the arm");
});

test("the little agent on the Team tab moves only while one of its kind works", async ({ page }) => {
  await open(page, story, "Team");
  const face = (kind: string) => page.getByRole("tab", { name: "Team" }).locator(`[data-face="${kind}"]`);
  await expect(face("mechanical")).toHaveClass("at-work");
  await expect(face("mechanical")).toHaveCSS("animation-name", "at-work");
  await expect(face("electronics")).not.toHaveClass("at-work");
  await expect(face("firmware")).not.toHaveClass("at-work");
});

test("with nobody at work, the agents on the Team tab stand still", async ({ page }) => {
  await open(page, [...story, event(4, "turn.ended", { outcome: "completed", interrupted: false })], "Team");
  await expect(page.getByRole("tab", { name: "Team" }).locator(".at-work")).toHaveCount(0);
});

test("a project's card on the start screen shows its model, as it was drawn", async ({ page }) => {
  const problems = await open(page, story, "Model");
  await expect.poll(() => page.evaluate(() => Object.keys(localStorage).join())).toContain("openform.picture:");
  await page.getByRole("button", { name: "Close project" }).click();
  const card = page.getByTitle("/work/desk-arm", { exact: true });
  await expect(card.locator("img")).toHaveAttribute("src", /^data:image\/png/);
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/home.png` });
  expect(problems).toEqual([]);
});

test("the Team tab lists each job that a chat did, and opens its view", async ({ page }) => {
  const done = (sequence: number, call: string, label: string, files: string[] = []) => [
    talk(sequence, "tool.started", { call, tool: "other", label }),
    talk(sequence + 1, "tool.ended", {
      call,
      outcome: "completed",
      interrupted: false,
      ...(files.length && { files: files.map((path) => ({ path, diff: "+1" })) }),
    }),
  ];
  const problems = await open(
    page,
    [
      ...chat.slice(0, 2),
      ...done(3, "a", "Write head.json", ["instances/head.json"]),
      ...done(5, "b", "openform_app: fit"),
      ...done(7, "c", "Write lamp.ino", ["artifacts/files/lamp/lamp.ino"]),
      talk(9, "turn.ended", { outcome: "completed", interrupted: false }),
    ],
    "Team",
  );
  const jobs = page.getByRole("list", { name: "Jobs" });
  await expect(jobs.getByRole("heading")).toHaveText(["3D model", "Program", "Checks"]);
  await expect(jobs).toContainText("checked the fit");
  await expect(jobs).toContainText("Chat 1, Codex, a-model");
  await expect(page.locator("#panel-agents")).not.toContainText("No tasks yet");
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/jobs.png` });
  const { violations } = await new AxeBuilder({ page: page as never }).include("#panel-agents").analyze();
  expect(violations.map((v) => `${v.id} ${v.nodes.map((n) => n.target)}`)).toEqual([]);
  await jobs.getByRole("button", { name: "Open Program" }).click();
  await expect(page.getByRole("tab", { name: "Code and files" })).toHaveAttribute("aria-selected", "true");
  expect(problems).toEqual([]);
});
