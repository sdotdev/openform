import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { fakeCore, sent } from "./fake-core";

async function open(page: Page, given: object = {}) {
  await fakeCore(page, {});
  await page.addInitScript((given) => Object.assign(window, given), given);
  await page.goto("/");
  await expect(page.locator("#status")).toContainText("is ready.");
}

async function settings(page: Page) {
  await page.getByText("Name and folder").click();
  await page.getByLabel("Name").fill("Desk arm");
  await page.getByLabel("Folder for the new project", { exact: true }).fill("/work/desk-arm");
  await page.getByRole("button", { name: "Send message" }).press("Enter");
  await expect(page.getByRole("tab", { name: "Brief" })).toBeVisible();
  return history(page);
}

/** Opens the settings at the project's history. */
async function history(page: Page) {
  await page.getByRole("button", { name: "Settings" }).press("Enter");
  await page.getByRole("tab", { name: "Project history" }).click();
  return page.getByRole("region", { name: "This project’s history in Git" });
}

const asked = (page: Page) => sent(page, "keep_in_git");

async function accessible(page: Page) {
  // A button that fades back in has too little contrast for a moment.
  await expect.poll(() => page.evaluate(() => document.getAnimations().length)).toBe(0);
  const { violations } = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"])
    .analyze();
  expect(violations).toEqual([]);
}

test("the settings say nothing of Git while no project is open", async ({ page }) => {
  await open(page);
  await page.getByRole("button", { name: "Settings" }).press("Enter");
  await page.getByRole("tab", { name: "About" }).click();
  await expect(page.getByText(/^openform \d/)).toBeVisible();
  await expect(page.getByRole("tab", { name: "Project history" })).toHaveCount(0);
  await expect(page.getByText("history in Git")).toHaveCount(0);
});

for (const colorScheme of ["dark", "light"] as const)
  test(`one press keeps a project in Git, and another stops it, ${colorScheme}`, async ({ page }) => {
    await page.addInitScript((theme) => localStorage.setItem("theme", theme), colorScheme);
    await open(page);
    const git = await settings(page);
    // Nothing is made before the press.
    await expect(git.getByText("sends nothing anywhere")).toBeVisible();
    const password = git.getByText("A built program can hold the Wi-Fi password of its sketch");
    await expect(password).toBeVisible();
    await expect(page.locator("html")).toHaveClass(new RegExp(colorScheme));
    expect(await asked(page)).toEqual([]);
    await accessible(page);
    await git.getByLabel("Name on the commits").fill("Arm works");
    await git.getByLabel("Name on the commits").press("Enter");
    await expect(git.getByText("On", { exact: true })).toBeVisible();
    await expect(password).toBeVisible();
    await expect(git.getByText("“Begin the history of Desk arm”")).toBeVisible();
    await accessible(page);
    await git.getByRole("button", { name: "Stop" }).press("Enter");
    await expect(git.getByText("Stopped", { exact: true })).toBeVisible();
    await expect(git.getByRole("button", { name: "Start again" })).toBeVisible();
    const args = (await asked(page)).map((c) => c.args);
    expect(args).toMatchObject([{ on: true, name: "Arm works" }, { on: false }]);
  });

test("a state is saved with the user's words, and only when something changed", async ({ page }) => {
  await open(page);
  const git = await settings(page);
  await git.getByRole("button", { name: "Keep the history in Git" }).press("Enter");
  const words = git.getByLabel("What is this state?");
  await expect(git.getByRole("button", { name: "Save this state" })).toBeDisabled();
  await words.fill("Holds a cup");
  await words.press("Enter");
  await expect(git.getByRole("status").getByText("Saved as “Holds a cup”.")).toBeVisible();
  await expect(words).toHaveValue("");
  await page.evaluate(() => Object.assign(window, { gitIsSame: true }));
  await words.fill("Again");
  await words.press("Enter");
  await expect(git.getByText("Nothing has changed since the newest commit")).toBeVisible();
});

test("in the user's own repository it names the branch, and offers no commits by themselves", async ({ page }) => {
  await open(page, {
    git: {
      kept: { how: "when_asked", branch: "shelf", above: "/work" },
      newest: { id: "a", subject: "Mine", at: "2026-12-28T04:00:00Z" },
      left_out: [{ path: "notes/.env", why: "It looks like a password or a key." }],
    },
  });
  const git = await settings(page);
  await expect(git.getByText("the branch shelf")).toBeVisible();
  // Before the press, because other people may have that one.
  await expect(git.getByText("It is the one in /work, above the project")).toBeVisible();
  await expect(git.getByRole("button", { name: "Keep the history in Git" })).toHaveCount(0);
  await git.getByLabel("What is this state?").fill("Holds a cup");
  await git.getByRole("button", { name: "Save this state" }).press("Enter");
  await expect(git.getByText("Saved as “Holds a cup”.")).toBeVisible();
  // The branch that was shown, so that it never lands on another.
  expect((await sent(page, "save_state")).map((c) => c.args)).toMatchObject([
    { message: "Holds a cup", branch: "shelf" },
  ]);
  await git.getByText("One file or folder was left out").click();
  await expect(git.getByText("notes/.env: It looks like a password or a key.")).toBeVisible();
  await accessible(page);
});

test("what stands in the way is said with what to do, and keeps the words", async ({ page }) => {
  const trouble = { message: "A merge has begun and is not finished.", next_step: "Finish it, then try again." };
  await open(page, {
    git: { kept: { how: "by_openform", on: true, name: "openform" }, left_out: [], trouble },
    gitRefuses: { code: "invalid", ...trouble },
  });
  const git = await settings(page);
  await expect(git.getByText("The last commit was not made. A merge has begun")).toBeVisible();
  await git.getByLabel("What is this state?").fill("Holds a cup");
  await git.getByRole("button", { name: "Save this state" }).press("Enter");
  await expect(git.getByRole("alert")).toContainText("Finish it, then try again.");
  await expect(git.getByLabel("What is this state?")).toHaveValue("Holds a cup");
  await accessible(page);
});

test("no commit is made while the brief could not be saved", async ({ page }) => {
  await open(page);
  const git = await settings(page);
  const close = () => page.keyboard.press("Escape");
  await close();
  await page.getByRole("tab", { name: "Brief" }).click();
  await page.evaluate(() => Object.assign(window, { refuseChange: true }));
  await page.locator("#panel-brief").getByRole("button", { name: "Edit" }).click();
  await page.getByRole("textbox", { name: "What the product is, in your words" }).fill("It holds a cup.");
  await history(page);
  await git.getByRole("button", { name: "Keep the history in Git" }).press("Enter");
  await expect(git.getByRole("alert")).toContainText("no commit was made");
  expect(await asked(page)).toEqual([]);
  await page.evaluate(() => Object.assign(window, { refuseChange: false }));
  await git.getByRole("button", { name: "Keep the history in Git" }).press("Enter");
  await expect(git.getByText("On", { exact: true })).toBeVisible();
  // The same for a state that has the user's words, which stay.
  await close();
  await page.evaluate(() => Object.assign(window, { refuseChange: true }));
  await page.getByRole("textbox", { name: "What the product is, in your words" }).fill("It holds two cups.");
  await history(page);
  await git.getByLabel("What is this state?").fill("Two cups");
  await git.getByRole("button", { name: "Save this state" }).press("Enter");
  await expect(git.getByRole("alert")).toContainText("no commit was made");
  expect(await sent(page, "save_state")).toEqual([]);
  await expect(git.getByLabel("What is this state?")).toHaveValue("Two cups");
  await accessible(page);
});
