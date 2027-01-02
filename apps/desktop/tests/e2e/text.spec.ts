// The rule these hold: text the user typed is on disk, or visibly unsaved with a
// way to copy it. It never disappears silently.
import { expect, type Page, test } from "@playwright/test";
import { fakeCore, sent, set } from "./fake-core";
import { notifications, tab } from "./panel";

async function start(page: Page, core: Parameters<typeof fakeCore>[1] = {}) {
  await fakeCore(page, core);
  await page.goto("/");
  await page.getByText("Name and folder").click();
  await page.getByLabel("Name").fill("Desk arm");
  await page.getByLabel("Folder for the new project", { exact: true }).fill("/work/desk-arm");
  await page.getByRole("button", { name: "Send message" }).press("Enter");
  await expect(page.getByRole("tab", { name: "Brief" })).toBeVisible();
  // The brief is read until Edit is pressed. A read-only one has no such key.
  if (!core?.readOnly) await page.locator("#panel-brief").getByRole("button", { name: "Edit" }).press("Enter");
}

const brief = (page: Page) => page.getByRole("textbox", { name: "What the product is, in your words" });
/** What the shell does when the window's close button is pressed. */
const closeWindow = (page: Page) => page.evaluate(() => dispatchEvent(new Event("openform:closing")));
const answers = async (page: Page) =>
  (await sent(page, "close_answer")).map((s) => (s.args as { close: boolean }).close);

test("a project that turns read-only keeps the typed text, to copy or discard", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await start(page);
  await set(page, { locked: true });
  await brief(page).fill("Typed before the lock");
  await page.getByRole("menuitem", { name: "File" }).click();
  await page.getByRole("menuitem", { name: "Reload from the folder" }).press("Enter");
  await expect(page.getByText("Read only", { exact: true }).first()).toBeVisible();
  await page.getByRole("button", { name: "Close project" }).press("Enter");
  await expect(brief(page)).toHaveValue("Typed before the lock");
  await expect(page.locator("#panel-brief").getByText("Not saved", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Copy the text" }).press("Enter");
  // The browser copies on its own time.
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe("Typed before the lock");
  await page.getByRole("button", { name: "Discard the unsaved text" }).press("Enter");
  await page.getByRole("button", { name: "Close project" }).press("Enter");
  await expect(page.getByRole("heading", { level: 1 })).toContainText("What do you want to make?");
});

test("the window closes once the text is saved, and waits for the save", async ({ page }) => {
  await start(page);
  await brief(page).fill("Saved on the way out");
  await closeWindow(page);
  await expect.poll(() => answers(page)).toEqual([true]);
  const all = await page.evaluate(() =>
    (window as unknown as { sent: { command: string }[] }).sent.map((s) => s.command),
  );
  expect(all.indexOf("change_project")).toBeGreaterThan(-1);
  expect(all.indexOf("change_project")).toBeLessThan(all.indexOf("close_answer"));
});

test("the window stays open while the text cannot be saved, until it is discarded", async ({ page }) => {
  await start(page, { diskFull: true });
  await brief(page).fill("Not yet on disk");
  await closeWindow(page);
  await expect(page.getByText("The window stayed open")).toBeVisible();
  expect(await answers(page)).toEqual([false]);
  // The keyboard moves to the Brief a frame later, and would take the key away from the button.
  await expect(page.locator("#panel-brief")).toBeFocused();
  await page.getByRole("button", { name: "Discard the unsaved text" }).press("Enter");
  await closeWindow(page);
  await expect.poll(() => answers(page)).toEqual([false, true]);
});

test("a save whose reply comes too late is not shown as someone else's change", async ({ page }) => {
  await page.clock.install();
  await start(page);
  await set(page, { loseReplies: true });
  await brief(page).fill("First version");
  await page.clock.runFor(1000);
  await expect.poll(() => sent(page, "change_project")).toHaveLength(1);
  await page.clock.runFor(20_000);
  await expect(page.getByText("did not answer")).toBeVisible();
  await set(page, { loseReplies: false });
  await brief(page).fill("First version, and more");
  await brief(page).blur();
  await expect(page.locator("#panel-brief").getByText("Saved", { exact: true })).toBeVisible();
  await expect(page.getByText("changed in the folder")).toHaveCount(0);
});

test("a reload that openform does by itself keeps the notices", async ({ page }) => {
  await start(page);
  await set(page, { outside: { notice: "kept_aside", file: "parts/lid.json", kept_at: "kept/lid.json" } });
  await brief(page).fill("Something else changed too");
  await brief(page).blur();
  await expect.poll(() => sent(page, "open_project")).toHaveLength(1);
  await notifications(page);
  await expect(page.getByRole("list", { name: "Notices" })).toContainText("kept/lid.json");
});

test("a refused close shows the Brief and why, though it was behind another tab", async ({ page }) => {
  await start(page, { diskFull: true });
  await brief(page).fill("Held back");
  await page.keyboard.press("Control+k");
  await page.getByRole("combobox").fill("Show Tasks");
  await page.keyboard.press("Enter");
  await expect(page.locator("#panel-tasks")).toBeFocused();
  await expect(brief(page)).toHaveCount(0);
  await page.getByRole("button", { name: "Close project" }).press("Enter");
  await expect(page.getByText("The project stayed open")).toBeVisible();
  await expect(brief(page)).toHaveValue("Held back");
});

test("a refused close shows a half typed requirement that was behind another tab", async ({ page }) => {
  await start(page);
  await tab(page, "Brief");
  await page.getByLabel("New requirement").fill("Folds fl");
  await tab(page, "Team");
  await page.getByRole("button", { name: "Close project" }).press("Enter");
  await expect(page.getByLabel("New requirement")).toHaveValue("Folds fl");
  await expect(page.locator("#panel-requirements")).toBeFocused();
});

/** What a crash, a forced quit or a shutdown leaves: the page gone, without a word. */
async function endAndOpenAgain(page: Page) {
  await page.reload();
  await page.getByRole("button", { name: /^Desk arm/ }).press("Enter");
  await expect(page.getByRole("tab", { name: "Brief" })).toBeVisible();
}

test("text that never reached the disk is offered again, and not applied unasked", async ({ page }) => {
  await start(page, { diskFull: true });
  await brief(page).fill("Only in the window");
  await endAndOpenAgain(page);
  await expect(page.getByText("was never saved")).toBeVisible();
  await expect(brief(page)).not.toHaveValue("Only in the window");
  await page.getByRole("button", { name: "Use this text" }).press("Enter");
  await expect(brief(page)).toHaveValue("Only in the window");
});

const toTasks = async (page: Page, command: string) => {
  await page.keyboard.press("Control+k");
  await page.getByRole("combobox").fill(command);
  await page.keyboard.press("Enter");
  await expect(page.getByRole("dialog")).toHaveCount(0);
};

test("a half typed requirement outlives its tab and a crash, and holds the window open", async ({ page }) => {
  await start(page);
  await tab(page, "Brief");
  await page.getByLabel("New requirement").fill("Folds fl");
  await toTasks(page, "Show Tasks");
  await expect(page.locator("#panel-tasks")).toBeFocused();
  await toTasks(page, "Show Requirements");
  await expect(page.getByLabel("New requirement")).toHaveValue("Folds fl");
  await closeWindow(page);
  await expect.poll(() => answers(page)).toEqual([false]);
  await endAndOpenAgain(page);
  await expect(page.getByLabel("New requirement")).toHaveValue("Folds fl");
});

test("a failed save says so while the Brief is behind another tab", async ({ page }) => {
  await start(page, { diskFull: true });
  await toTasks(page, "Show Tasks");
  await expect(page.locator("#panel-tasks")).toBeFocused();
  await toTasks(page, "Show Brief");
  await page.locator("#panel-brief").getByRole("button", { name: "Edit" }).press("Enter");
  await brief(page).fill("Full disk");
  await toTasks(page, "Show Tasks");
  await expect(page.getByText("The brief is not saved.")).toBeVisible();
  await page.getByRole("button", { name: "Show the Brief" }).press("Enter");
  await expect(brief(page)).toHaveValue("Full disk");
});
