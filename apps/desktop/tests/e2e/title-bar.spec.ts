import { expect, type Page, test } from "@playwright/test";
import { fakeCore } from "./fake-core";

async function start(page: Page) {
  await fakeCore(page, {});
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

test("the bar fits the smallest window", async ({ page }) => {
  await page.setViewportSize({ width: 720, height: 480 });
  await start(page);
  await create(page);
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/small.png` });
  const bar = page.locator("header");
  expect(await bar.evaluate((e) => e.scrollWidth <= e.clientWidth)).toBe(true);
  await expect(page.getByRole("button", { name: "Settings" })).toBeInViewport();
});
