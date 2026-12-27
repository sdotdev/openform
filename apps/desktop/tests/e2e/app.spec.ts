import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { type Core, fakeCore, sent } from "./fake-core";

async function start(page: Page, core: Core = {}) {
  await fakeCore(page, core);
  await page.goto("/");
  await expect(page.locator("#status")).toContainText("is ready.");
}

async function create(page: Page) {
  await page.getByLabel("Name").fill("Desk arm");
  await page.getByLabel("Folder for the new project", { exact: true }).fill("/work/desk-arm");
  await page.getByRole("button", { name: "Create", exact: true }).press("Enter");
  await expect(page.getByRole("heading", { level: 1, name: "Desk arm" })).toBeFocused();
  await expect(page.getByRole("tab", { name: "Brief" })).toBeVisible();
}

const loaded = (page: Page, part: string) =>
  page.evaluate((part) => performance.getEntriesByType("resource").some((e) => e.name.includes(part)), part);

/** Runs a palette command with the keyboard only. */
async function command(page: Page, name: string) {
  await page.keyboard.press("Control+k");
  await page.getByRole("combobox", { name: "Search commands" }).fill(name);
  await expect(page.getByRole("option", { selected: true })).toContainText(name);
  await page.keyboard.press("Enter");
  await expect(page.getByRole("dialog")).toHaveCount(0);
}

async function accessible(page: Page) {
  const { violations } = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"])
    .analyze();
  expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join(", ")}`)).toEqual([]);
}

test("the first screen does not load the panels or the map", async ({ page }) => {
  await start(page);
  await expect(page.getByRole("heading", { level: 1 })).toContainText("before it exists");
  expect(await loaded(page, "Workspace-")).toBe(false);
  expect(await loaded(page, "AgentsPanel-")).toBe(false);
  // They are files of their own, so that the check above means something.
  await create(page);
  expect(await loaded(page, "Workspace-")).toBe(true);
});

test("a project is created by keyboard, and the brief saves itself", async ({ page }) => {
  await start(page);
  await create(page);
  const brief = page.getByRole("textbox", { name: "What the product is, in your words" });
  await brief.fill("A flag that lifts");
  await expect(page.getByText("Saved", { exact: true })).toBeVisible();
  const [change] = await sent(page, "change_project");
  expect((change?.args as { edits: { record: unknown }[] } | undefined)?.edits[0]?.record).toEqual({
    record: "brief",
    value: "A flag that lifts",
  });
});

test("a core that keeps no events shows nothing about agents", async ({ page }) => {
  await start(page);
  await create(page);
  await expect(page.getByRole("tab", { name: "Agents" })).toHaveCount(0);
  await page.keyboard.press("Control+k");
  await expect(page.getByRole("option", { name: "Show Tasks" })).toBeVisible();
  await expect(page.getByRole("option", { name: "Show Agents" })).toHaveCount(0);
});

test("the agent map loads when first shown, and leaves the page when hidden", async ({ page }) => {
  await start(page, { events: true });
  await create(page);
  await expect(page.getByRole("tab", { name: "Agents" })).toBeVisible();
  expect(await loaded(page, "AgentsPanel-")).toBe(false);
  await command(page, "Show Agents");
  await expect(page.locator("#panel-agents")).toBeFocused();
  await page.getByRole("button", { name: "Map" }).press("Enter");
  await expect(page.locator(".react-flow")).toBeVisible();
  expect(await loaded(page, "AgentsPanel-")).toBe(true);
  await command(page, "Show Tasks");
  await expect(page.locator(".react-flow")).toHaveCount(0);
});

test("the palette moves focus to the panel it shows, and hands it back when dismissed", async ({ page }) => {
  await start(page);
  await create(page);
  await command(page, "Show Requirements");
  await expect(page.locator("#panel-requirements")).toBeFocused();
  // The panel itself, not the first control in it.
  await command(page, "Show Brief");
  // The dialog hands focus on a moment after it has gone, so look once it has settled.
  await page.waitForTimeout(600);
  await expect(page.locator("#panel-brief")).toBeFocused();
  await command(page, "Show Materials");
  await expect(page.locator("#panel-materials")).toBeFocused();

  const commands = page.getByRole("button", { name: /Commands/ });
  await commands.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(commands).toBeFocused();
});

test("panels move by keyboard, and stay moved after a restart", async ({ page }) => {
  await start(page);
  await create(page);
  const left = async (id: string) => (await page.locator(`#panel-${id}`).boundingBox())?.x ?? Number.NaN;
  await command(page, "Show Requirements");
  await command(page, "Move this panel right");
  await expect.poll(() => left("requirements")).toBeGreaterThan(await left("brief"));
  const at = await left("requirements");

  await page.reload();
  await page.getByRole("button", { name: /Desk arm/ }).press("Enter");
  await expect(page.getByRole("tab", { name: "Brief" })).toBeVisible();
  await command(page, "Show Requirements");
  await expect.poll(() => left("requirements")).toBeCloseTo(at, 0);

  await command(page, "Reset the layout");
  await command(page, "Show Requirements");
  await expect.poll(() => left("requirements")).toBeLessThan(at);
});

test("a read-only project says why, and cannot be typed in", async ({ page }) => {
  await start(page, { readOnly: { reason: "unfinished", file: "parts.toml", why: "a save stopped half way" } });
  await create(page);
  await expect(page.getByText("Read only").first()).toBeVisible();
  await expect(page.getByText("parts.toml")).toBeVisible();
  await expect(page.getByRole("textbox", { name: "What the product is, in your words" })).not.toBeEditable();
  expect(await sent(page, "change_project")).toEqual([]);
});

for (const theme of ["dark", "light"] as const) {
  test(`every screen passes the automated WCAG 2.2 AA rules in the ${theme} theme`, async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await start(page, { events: true });
    await command(page, `Use ${theme} theme`);
    await expect(page.locator("html")).toHaveClass(theme === "dark" ? /dark/ : /^((?!dark).)*$/);
    await accessible(page);
    await create(page);
    await accessible(page);
    await command(page, "Show Agents");
    await page.getByRole("button", { name: "Map" }).press("Enter");
    await expect(page.locator(".react-flow")).toBeVisible();
    await accessible(page);
    await page.getByRole("button", { name: "List" }).press("Enter");
    await accessible(page);
    await page.keyboard.press("Control+k");
    await expect(page.getByRole("dialog")).toBeVisible();
    await accessible(page);
  });
}

test("the settings window passes the automated rules", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await start(page);
  await page.getByRole("button", { name: "Settings" }).press("Enter");
  await expect(page.getByRole("dialog")).toBeVisible();
  await accessible(page);
});

test("a narrow panel gets the list of agents, and the map is one press away", async ({ page }) => {
  await start(page, { events: true });
  await create(page);
  await command(page, "Show Agents");
  await expect(page.getByRole("region", { name: "Agent list" })).toBeVisible();
  await expect(page.locator(".react-flow")).toHaveCount(0);
  await page.getByRole("button", { name: "Map" }).press("Enter");
  await expect(page.locator(".react-flow")).toBeVisible();
});

test("a requirement is added by keyboard", async ({ page }) => {
  await start(page);
  await create(page);
  await command(page, "Show Requirements");
  await page.getByLabel("New requirement").fill("Folds flat");
  await page.getByLabel("New requirement").press("Enter");
  await expect(page.getByLabel("New requirement")).toHaveValue("");
  const [change] = await sent(page, "change_project");
  expect((change?.args as { edits: { record: unknown }[] } | undefined)?.edits[0]?.record).toMatchObject({
    record: "requirement",
    value: { text: "Folds flat", priority: "must" },
  });
});
