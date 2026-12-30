// General and CAD mode, and what the user says they are. Starts from nothing, as a first start does.
import { expect, type Page, test } from "@playwright/test";
import { example } from "../../../../crates/contracts/ts/example";
import { start as startSession } from "./chat";
import { fakeCore, sent } from "./fake-core";
import { tab } from "./panel";

test.use({
  storageState: { cookies: [], origins: [] },
  ...(process.env.FILM ? { video: { mode: "on" as const, size: { width: 1280, height: 800 } } } : {}),
});
// The real CAD engine works here.
test.setTimeout(120_000);

const pause = (page: Page) => (process.env.FILM ? page.waitForTimeout(1200) : Promise.resolve());

async function open(page: Page) {
  const problems: string[] = [];
  page.on("console", (m) => {
    if (m.type() === "error") problems.push(m.text());
  });
  page.on("pageerror", (e) => problems.push(e.message));
  await fakeCore(page, { empty: true, events: "live" });
  await page.addInitScript(() => Object.assign(window, { openformAgent: {} }));
  await page.goto("/");
  return problems;
}

async function project(page: Page) {
  await page.getByText("Name and folder").click();
  await page.getByLabel("Name").fill("Desk arm");
  await page.getByLabel("Folder for the new project", { exact: true }).fill("/work/desk-arm");
  await page.getByRole("button", { name: "Send message" }).press("Enter");
  await expect(page.getByRole("tab", { name: "Brief" })).toBeVisible();
}

test("general asks the AI from a box beside the piece, and CAD shapes it by hand", async ({ page }) => {
  const problems = await open(page);
  const card = page.getByRole("complementary", { name: "What applies to you?" });
  await expect(card).toBeVisible();
  await pause(page);
  await card.getByRole("switch", { name: "Designer" }).click();
  await pause(page);
  await card.getByRole("switch", { name: "Designer" }).click();
  await pause(page);
  await card.getByRole("button", { name: "Done" }).click();
  await expect(card).toHaveCount(0);

  await project(page);
  await startSession(page);
  await page.evaluate((project_id) => {
    const w = window as unknown as { fake: { tell: (batch: unknown) => void } };
    const payload = { provider: "opencode", resumed: false };
    const base = { event_id: "e1", sequence: 1, timestamp: "2026-01-01T00:00:00Z", source: "test", schema_version: 1 };
    const events = [{ ...base, project_id, kind: "session.ready", session_id: "ses-1", payload }];
    w.fake.tell({ stream: { stream: "project", project_id }, events, previews: [], head: 1 });
  }, example.manifest.id);
  await tab(page, "3D model");
  const view = page.locator("#panel-view3d");
  await expect(view.getByRole("button", { name: "General" })).toHaveAttribute("aria-pressed", "true");
  const canvas = view.locator("canvas");
  await pause(page);

  // CAD: a new box, a hole through it, round edges, and the last step back.
  await view.getByRole("button", { name: "CAD" }).click();
  const bar = view.getByRole("toolbar", { name: "CAD tools" });
  const browser = view.getByRole("navigation", { name: "Browser" });
  await bar.getByRole("button", { name: "Box" }).click();
  await browser.getByRole("button", { name: /^Box/ }).click();
  const step = async (tool: string, title: string, fill?: () => Promise<unknown>) => {
    await bar.getByRole("button", { name: tool }).click();
    const dialog = view.getByRole("form", { name: title });
    await fill?.();
    await pause(page);
    await dialog.getByRole("button", { name: "OK" }).click();
    await expect(dialog.getByRole("button", { name: "OK" })).toBeEnabled({ timeout: 30_000 });
    await pause(page);
  };
  await expect(view).toContainText("20 mm wide");
  await step("Hole", "Hole or cut");
  await step("Fillet", "Fillet (round edges)", () => view.getByLabel("By, mm").fill("2"));
  const steps = browser.getByRole("list", { name: "Steps of Box" });
  await expect(steps.getByRole("listitem")).toHaveCount(2, { timeout: 30_000 });
  await step("Scale", "Scale");
  await expect(view).toContainText("40 mm wide", { timeout: 30_000 });
  await pause(page);
  await view.getByRole("button", { name: "Cancel" }).click();
  await steps.getByRole("button", { name: "Undo last step" }).click();
  await expect(view).toContainText("20 mm wide", { timeout: 30_000 });
  await expect(steps.getByRole("listitem")).toHaveCount(2);
  if (process.env.FILM) await page.screenshot({ path: "test-results/cad-browser.png" });
  await bar.getByRole("button", { name: "Hole" }).click();
  await page.waitForTimeout(500);
  if (process.env.FILM) await page.screenshot({ path: "test-results/cad-dialog.png" });
  await view.getByRole("button", { name: "Cancel" }).click();
  await bar.getByRole("button", { name: "Move" }).click();
  await pause(page);
  await bar.getByRole("button", { name: "Turn" }).click();
  await pause(page);
  await expect(view.getByRole("alert").filter({ hasText: /\w/ })).toHaveCount(0);

  await view.getByRole("button", { name: "General" }).click();
  await view.getByRole("button", { name: "Show all" }).click();
  // General: a press on a piece asks what to change.
  const box = (await canvas.boundingBox()) as { width: number; height: number };
  const ask = view.getByRole("form", { name: /^Change / });
  for (const [x, y] of [
    [0.5, 0.5],
    [0.5, 0.65],
    [0.45, 0.6],
    [0.55, 0.4],
    [0.4, 0.7],
  ] as const) {
    await canvas.click({ position: { x: box.width * x, y: box.height * y } });
    if (await ask.count()) break;
  }
  await expect(ask).toBeVisible();
  await pause(page);
  await ask.getByLabel("What do you want to change?").pressSequentially("Make it 10 mm taller", { delay: 40 });
  await pause(page);
  await ask.getByRole("button", { name: "Ask the AI" }).click();
  await expect(ask).toHaveCount(0);
  await expect.poll(async () => (await sent(page, "prompt")).length).toBe(1);
  expect(JSON.stringify(await sent(page, "prompt"))).toContain("What I want: Make it 10 mm taller");
  await pause(page);

  // In the chat, "/" offers the fields. The AI is told, and the field can be turned off again.
  const request = page.getByRole("textbox", { name: "Request" });
  await request.pressSequentially("/el", { delay: 40 });
  await pause(page);
  await page.getByRole("button", { name: /Expert mode for electronics/ }).click();
  const off = page.getByRole("button", { name: "Turn off expert mode for electronics" });
  await expect(off).toBeVisible();
  await request.pressSequentially("/cad which fit for the lid?", { delay: 20 });
  await pause(page);
  await request.press("Enter");
  await expect(page.getByRole("button", { name: "Turn off expert mode for CAD" })).toBeVisible();
  await pause(page);
  await off.click();
  await expect(off).toHaveCount(0);

  // Somebody who did not say they program has to say so before typing into code.
  await tab(page, "Parts");
  const part = page.getByRole("list", { name: "Parts" }).locator("> li").filter({ hasText: "Box" });
  await part.getByText("Its code").click();
  const code = part.getByLabel("Code of Box");
  await expect(code).toHaveAttribute("readonly", "");
  await pause(page);
  await part.getByRole("button", { name: "Edit it myself" }).click();
  await expect(code).not.toHaveAttribute("readonly", "");
  await pause(page);
  expect(problems).toEqual([]);
});
