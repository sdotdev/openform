// General and CAD mode, and what the user says they are. Starts from nothing, as a first start does.
import { expect, type Page, test } from "@playwright/test";
import { example } from "../../../../crates/contracts/ts/example";
import { start as startSession } from "./chat";
import { fakeCore, sent } from "./fake-core";
import { openPieces, tab } from "./panel";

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
  await card.getByRole("button", { name: "Designer" }).click();
  await card.getByRole("button", { name: "Designer" }).click();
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
  await view.getByRole("button", { name: "New box" }).click();
  await openPieces(page);
  await view.getByRole("list", { name: "Pieces" }).getByRole("button", { name: /^Box/ }).click();
  const shape = view.getByRole("form", { name: "Shape" });
  await expect(view).toContainText("20 × 20 × 20 mm", { timeout: 30_000 });
  await pause(page);
  await shape.getByRole("button", { name: "Apply" }).click();
  await expect(shape.getByRole("button", { name: "Apply" })).toBeEnabled({ timeout: 30_000 });
  await pause(page);
  await shape.getByLabel("Shape").selectOption("round");
  await shape.getByLabel("By, mm").fill("2");
  await shape.getByRole("button", { name: "Apply" }).click();
  await pause(page);
  await expect(shape.getByRole("button", { name: "Apply" })).toBeEnabled({ timeout: 30_000 });
  await shape.getByLabel("Shape").selectOption("scale");
  await shape.getByRole("button", { name: "Apply" }).click();
  await expect(view).toContainText("40 × 40 × 40 mm", { timeout: 30_000 });
  await pause(page);
  await shape.getByRole("button", { name: "Undo last step" }).click();
  await expect(view).toContainText("20 × 20 × 20 mm", { timeout: 30_000 });
  await view.getByRole("button", { name: "Move" }).click();
  await page.waitForTimeout(500);
  // Its handle for up is dragged, and the piece is saved higher up.
  const underside = view.getByLabel("Its underside, upwards (y)");
  await view.getByText("Place and turn it").click();
  await expect(underside).toHaveValue("0");
  await view.getByText("Place and turn it").click();
  await pause(page);
  await page.mouse.move(686, 500);
  await page.mouse.down();
  await page.mouse.move(686, 440, { steps: 20 });
  await page.mouse.up();
  await view.getByText("Place and turn it").click();
  await expect(underside).not.toHaveValue("0");
  await pause(page);
  await view.getByRole("button", { name: "Turn", exact: true }).first().click();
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
