// "@" on the first screen: a recent project, with words that its chat sends.
import { expect, test } from "@playwright/test";
import { type Core, fakeCore, sent } from "./fake-core";

const recent = () =>
  localStorage.setItem("openform.recent", JSON.stringify([{ folder: "/work/desk-arm", name: "Desk arm" }]));

test("@ and a recent project opens it, and one press sends the rest of the words", async ({ page }) => {
  await fakeCore(page, { events: "live" });
  // A core that starts agents, so that there is a box to type in.
  await page.addInitScript(() => Object.assign(window, { openformAgent: {} }));
  await page.addInitScript(recent);
  await page.goto("/");
  const box = page.locator("#idea");
  await box.fill("@Desk");
  // The menu of what "@" can name.
  await box.press("Enter");
  await expect(box).toHaveValue("@Desk arm ");
  await box.pressSequentially("make the lid higher");
  await expect(page.getByText("Opens Desk arm")).toBeVisible();
  await box.press("Enter");
  await expect.poll(async () => (await sent(page, "start_session")).length).toBe(1);
  // The program is ready a moment later, and the words go by themselves.
  await page.evaluate(() => {
    const w = window as unknown as {
      fake: { tell: (batch: unknown) => void };
      sent: { command: string; args?: { stream?: { project_id: string } } }[];
    };
    const project = w.sent.find((s) => s.command === "read_events" && s.args?.stream?.project_id)?.args?.stream
      ?.project_id;
    const ready = {
      event_id: "ev-1",
      sequence: 1,
      timestamp: "2026-01-01T00:00:00Z",
      source: "test",
      schema_version: 1,
      project_id: project,
      session_id: "ses-1",
      kind: "session.ready",
      payload: { provider: "opencode", resumed: false },
    };
    w.fake.tell({ stream: { stream: "project", project_id: project }, events: [ready], previews: [], head: 1 });
  });
  await expect.poll(async () => (await sent(page, "prompt")).length).toBe(1);
  expect(JSON.stringify(await sent(page, "prompt"))).toContain("make the lid higher");
  await expect(page.locator("#prompt")).toHaveValue("");
  expect(await sent(page, "create_project")).toHaveLength(0);
});

/** A chat that the project has, with one request that has ended. */
const chat = [
  ["session.ready", { provider: "opencode", resumed: false }],
  ["turn.started", { prompt: "Make a lamp", asked_by: { who: "user" } }, "turn-0"],
  ["turn.ended", { outcome: "completed", interrupted: false }, "turn-0"],
].map(([kind, payload, turn], at) => ({
  event_id: `ev-${at + 1}`,
  sequence: at + 1,
  timestamp: "2026-01-01T00:00:00Z",
  source: "test",
  schema_version: 1,
  project_id: "set-by-the-fake",
  session_id: "ses-1",
  ...(turn !== undefined && { turn_id: turn }),
  kind,
  payload,
})) as unknown as NonNullable<Exclude<Core["events"], boolean | "live">>;

test("in a project with a chat, one press sends the words to that chat", async ({ page }) => {
  await fakeCore(page, { events: chat });
  await page.addInitScript(() => Object.assign(window, { openformAgent: {} }));
  await page.addInitScript(recent);
  await page.goto("/");
  const box = page.locator("#idea");
  await box.fill("@Desk");
  await box.press("Enter");
  await box.pressSequentially("round its corners");
  await box.press("Enter");
  await expect.poll(async () => (await sent(page, "prompt")).length).toBe(1);
  expect(JSON.stringify(await sent(page, "prompt"))).toContain("round its corners");
  await expect(page.locator("#prompt")).toHaveValue("");
  expect(await sent(page, "start_session")).toHaveLength(0);
});

test("words left unsent in that chat stay, and both wait for a press", async ({ page }) => {
  await fakeCore(page, { events: chat });
  await page.addInitScript(() => Object.assign(window, { openformAgent: {} }));
  await page.addInitScript(recent);
  await page.goto("/");
  const idea = page.locator("#idea");
  await idea.fill("@Desk");
  await idea.press("Enter");
  await idea.press("Enter");
  const box = page.locator("#prompt");
  await box.fill("make the base wider");
  await page.getByRole("button", { name: "Home", exact: true }).click();
  await idea.fill("@Desk");
  await idea.press("Enter");
  await idea.pressSequentially("round its corners");
  await idea.press("Enter");
  await expect(box).toHaveValue("make the base wider\n\nround its corners");
  expect(await sent(page, "prompt")).toEqual([]);
});

test("a recent project is deleted only after the question is answered", async ({ page }) => {
  await fakeCore(page);
  await page.addInitScript(recent);
  await page.goto("/");
  const remove = page.getByRole("button", { name: "Delete Desk arm" });
  await remove.press("Enter");
  const asks = page.getByRole("dialog", { name: "Delete Desk arm?" });
  await expect(asks).toContainText("/work/desk-arm");
  await asks.getByRole("button", { name: "Keep it" }).press("Enter");
  await expect(remove).toBeAttached();
  await remove.press("Enter");
  await asks.getByRole("button", { name: "Delete", exact: true }).press("Enter");
  await expect(asks).toBeHidden();
  await expect(remove).toHaveCount(0);
});
