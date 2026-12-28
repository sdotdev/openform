import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { connection } from "./fake-connections";
import { fakeCore } from "./fake-core";

const own = { asks_who_pays: false };

async function open(page: Page, list: ReturnType<typeof connection>[]) {
  await page.addInitScript((list) => Object.assign(window, { openformConnections: { list, app: [] } }), list);
  await fakeCore(page, { firstRun: true });
  await page.goto("/");
}

test("the first start asks who helps, once, and a session starts with that one", async ({ page }) => {
  await open(page, [connection({ facts: own }), connection({ provider: "opencode", title: "OpenCode", facts: own })]);
  await expect(page.getByRole("heading", { name: "Pick who helps you make things" })).toBeFocused();
  await page.getByRole("button", { name: /^OpenCode/ }).click();
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/connect-ai.png` });
  await page.getByRole("button", { name: "Continue with OpenCode" }).click();
  await expect(page.getByRole("heading", { name: "What do you want to make?" })).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem("openform.provider"))).toBe("opencode");
});

test("who pays is never chosen for the user, and the screen can be passed", async ({ page }) => {
  await open(page, [connection()]);
  await page.getByRole("button", { name: "Set up Codex" }).click();
  await expect(page.getByRole("dialog")).toContainText("AI connections");
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Look around first, without an AI" }).click();
  await expect(page.getByRole("heading", { name: "What do you want to make?" })).toBeVisible();
});

test("with no program on the computer, the start screen comes at once", async ({ page }) => {
  await open(page, [connection({ state: "not_installed" })]);
  await expect(page.getByRole("heading", { name: "What do you want to make?" })).toBeVisible();
});
