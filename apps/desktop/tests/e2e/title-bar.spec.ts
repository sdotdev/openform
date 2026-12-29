import { expect, type Page, test } from "@playwright/test";
import { type Core, fakeCore } from "./fake-core";

async function start(page: Page, core: Core = {}) {
  await fakeCore(page, core);
  await page.goto("/");
  await expect(page.locator("#status")).toContainText("is ready.");
}

async function create(page: Page) {
  await page.getByText("Name and folder").click();
  await page.getByLabel("Name").fill("Desk arm");
  await page.getByLabel("Folder for the new project", { exact: true }).fill("/work/desk-arm");
  await page.getByRole("button", { name: "Send message" }).press("Enter");
  await expect(page.getByRole("heading", { level: 1, name: "Desk arm" })).toBeFocused();
}

const menu = async (page: Page, name: string, item: string) => {
  await page.getByRole("menuitem", { name, exact: true }).click();
  await page.getByRole("menuitem", { name: item }).click();
};

test("the menus close a project, and open it again from the command menu", async ({ page }) => {
  await start(page);
  await create(page);
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/project.png` });
  await page.getByRole("menuitem", { name: "View", exact: true }).click();
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/view-menu.png` });
  await page.getByRole("menuitem", { name: "Team" }).click();
  await expect(page.getByRole("tab", { name: "Team" })).toHaveAttribute("aria-selected", "true");
  await menu(page, "File", "Close project");
  await expect(page.getByRole("heading", { level: 1, name: "Desk arm" })).toHaveCount(0);
  await page.keyboard.press("Control+k");
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/commands-home.png` });
  await page.getByRole("option", { name: "Open Desk arm" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Desk arm" })).toBeVisible();
});

test("a project of software alone shows no hardware", async ({ page }) => {
  await start(page, { empty: true });
  await create(page);
  await page.getByRole("tab", { name: "Circuit" }).click();
  await page.getByRole("menuitem", { name: "View", exact: true }).click();
  await page.getByRole("menuitemcheckbox", { name: "Software only" }).click();
  await expect(page.getByRole("menu")).toHaveCount(0);
  for (const name of ["3D model", "Circuit", "Build"]) await expect(page.getByRole("tab", { name })).toHaveCount(0);
  await expect(page.getByRole("tab", { name: "Brief" })).toHaveAttribute("aria-selected", "true");
  await page.getByRole("menuitem", { name: "View", exact: true }).click();
  await expect(page.getByRole("menuitem", { name: "Parts", exact: true })).toHaveCount(0);
  await page.getByRole("menuitemcheckbox", { name: "Software only" }).click();
  await expect(page.getByRole("tab", { name: "3D model" })).toBeVisible();
});

test("the bar fits the smallest window", async ({ page }) => {
  await page.setViewportSize({ width: 720, height: 480 });
  await start(page);
  await create(page);
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/small.png` });
  const bar = page.getByRole("banner");
  expect(await bar.evaluate((e) => e.scrollWidth <= e.clientWidth)).toBe(true);
  await expect(page.getByRole("button", { name: "Settings" })).toBeInViewport();
});

/** Switches the window's own buttons on, and gives back what they were asked. */
const windowButtons = (page: Page) => page.addInitScript(() => Object.assign(window, { openformWindow: [] }));
const asked = (page: Page) => page.evaluate(() => (window as { openformWindow?: string[] }).openformWindow);

test("with a dialog open the window can still be minimized and closed", async ({ page }) => {
  await windowButtons(page);
  await start(page);
  for (const name of ["Minimize", "Close"]) {
    await page.keyboard.press("Control+k");
    await expect(page.getByRole("dialog")).toBeVisible();
    // A press, not a forced one: it fails if the backdrop lies over the bar.
    await page.getByRole("button", { name, exact: true, includeHidden: true }).click();
    await page.keyboard.press("Escape");
  }
  expect(await asked(page)).toEqual(["minimize", "close"]);
});

test("when a screen cannot be drawn, the window keeps its buttons", async ({ page }) => {
  await windowButtons(page);
  // A project with nothing in it is one that no screen can draw.
  const project = { manifest: { id: "x", name: "Desk arm" }, brief: "", requirements: [] };
  const value = { folder: "/work/desk-arm", access: { mode: "edit" }, notices: [], revisions: [], project };
  await start(page, { replies: { create_project: [{ answer: "project", value: value as never }] } });
  await page.getByText("Name and folder").click();
  await page.getByLabel("Name").fill("Desk arm");
  await page.getByLabel("Folder for the new project", { exact: true }).fill("/work/desk-arm");
  await page.getByRole("button", { name: "Send message" }).press("Enter");
  await expect(page.getByRole("heading", { name: "openform could not draw this screen" })).toBeVisible();
  await page.getByRole("button", { name: "Close", exact: true }).click();
  expect(await asked(page)).toEqual(["close"]);
  await expect(page.getByRole("banner")).toHaveAttribute("data-tauri-drag-region", "deep");
});
