// A view in a window of its own: it opens from the views, and the window shows
// the view alone. That the shell lets it change nothing is tested in Rust
// (src-tauri/src/view_window.rs).
import { AxeBuilder } from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { fakeCore, sent } from "./fake-core";
import { tab } from "./panel";

/** Makes the page a view's window, as the label that only the shell gives does. */
const asViewWindow = (page: Page, view: string) =>
  page.addInitScript((label) => {
    const inside = (window as unknown as { __TAURI_INTERNALS__: Record<string, unknown> }).__TAURI_INTERNALS__;
    inside.metadata = { currentWindow: { label } };
  }, `view:${view}:1`);

test("a view opens in a window of its own", async ({ page }) => {
  await fakeCore(page);
  await page.goto("/");
  await page.getByText("Name and folder").click();
  await page.getByLabel("Name").fill("Desk arm");
  await page.getByLabel("Folder for the new project", { exact: true }).fill("/work/desk-arm");
  await page.getByRole("button", { name: "Send message" }).press("Enter");
  await tab(page, "Wiring");
  await page.getByRole("button", { name: "Open in a new window" }).press("Enter");
  await expect.poll(async () => (await sent(page, "open_view")).at(-1)?.args).toMatchObject({ view: "wiring" });
});

test("the window shows the view alone, and asks only what reads", async ({ page }) => {
  await fakeCore(page);
  // After the fake core, which puts the shell's stand-in there.
  await asViewWindow(page, "brief");
  await page.goto("/");
  await expect(page.getByText("View only.")).toBeVisible();
  await expect(page.getByRole("region", { name: "Brief" })).toBeVisible();
  await expect(page.getByRole("banner")).toHaveCount(0);
  await expect(page.getByRole("region", { name: "Chat" })).toHaveCount(0);
  const { violations } = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"])
    .analyze();
  expect(violations.map((v) => v.id)).toEqual([]);
});

test("the window of the build guide shows the steps, with nothing to press that would be refused", async ({ page }) => {
  await fakeCore(page, { example: true });
  await asViewWindow(page, "guide");
  await page.addInitScript(() => {
    const step = { title: "Set down the base", instruction: "Put the base flat on the table." };
    const shown = { id: "a", step, revision: "a", cautions: [], done: true, changed: false, note: "Mind the lid." };
    Object.assign(window, { openformSteps: { steps: [shown], gaps: [] } });
  });
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Set down the base" })).toBeVisible();
  await page.getByRole("button", { name: "In words" }).click();
  await expect(page.getByText("Mind the lid.")).toBeVisible();
  await expect(page.getByRole("button", { name: /Done|Mark as done|photo/ })).toHaveCount(0);
  await expect(page.getByRole("textbox")).toHaveCount(0);
});
