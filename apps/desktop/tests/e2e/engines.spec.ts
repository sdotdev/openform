import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { fakeCore } from "./fake-core";
import { notifications, tab } from "./panel";

const node = {
  id: "node",
  name: "Node",
  version: "24.0.0",
  licence: "MIT",
  programs: [
    { name: "node", version: "24.0.0", sha256: "a" },
    { name: "pnpm", version: "11.0.0", sha256: "b" },
  ],
  hosts: ["nodejs.org", "registry.npmjs.org"],
  source: "https://nodejs.org",
  downloadBytes: 30_000_000,
  installedBytes: 120_000_000,
  state: "absent",
  receivedBytes: 0,
  leftoverBytes: 0,
};

/** All that the gate's question would show, which each Download button stands beside. */
const shown = [
  "node 24.0.0, pnpm 11.0.0",
  "30 MB",
  "120 MB",
  "MIT",
  "https://nodejs.org",
  "nodejs.org, registry.npmjs.org",
];

async function open(page: Page, list?: object[]) {
  const problems: string[] = [];
  page.on("console", (m) => {
    if (m.type() === "error") problems.push(m.text());
  });
  page.on("pageerror", (e) => problems.push(e.message));
  await fakeCore(page, {});
  if (list)
    await page.addInitScript(
      (list) => Object.assign(window, { openformEngines: { list, cacheBytes: 5_000_000, done: [] } }),
      list,
    );
  await page.goto("/");
  await expect(page.locator("#status")).toContainText("is ready.");
  return problems;
}

const done = (page: Page) => page.evaluate(() => window.openformEngines?.done);
const change = (page: Page, value: object) =>
  page.evaluate((value) => window.openformEngines?.change?.("node", value), value);
const settings = async (page: Page) => {
  await page.getByRole("button", { name: "Settings" }).press("Enter");
  await page.getByRole("tab", { name: "Engines and storage" }).click();
  return page.getByRole("region", { name: "Settings" });
};

async function accessible(page: Page) {
  // A window that is still fading in is paler than it will be.
  await page.evaluate(() =>
    Promise.all(
      document
        .getAnimations()
        .filter((a) => a.effect?.getTiming().iterations !== Number.POSITIVE_INFINITY)
        .map((a) => a.finished.catch(() => {})),
    ),
  );
  const { violations } = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"])
    .analyze();
  expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join(", ")}`)).toEqual([]);
}

test("without an engine manager nothing about engines is shown", async ({ page }) => {
  await open(page);
  await page.getByRole("button", { name: "Settings" }).press("Enter");
  const dialog = page.getByRole("region", { name: "Settings" });
  await expect(dialog.getByRole("tab", { name: "About" })).toBeVisible();
  await expect(dialog.getByText("Engines and storage")).toHaveCount(0);
});

test("an engine asks once, with its size and licence, and Not now has the focus", async ({ page }) => {
  const problems = await open(page, [{ ...node, state: "wanted" }]);
  const ask = page.getByRole("dialog", { name: "Download Node?" });
  for (const words of shown) await expect(ask).toContainText(words);
  await expect(ask.getByRole("button", { name: "Not now" })).toBeFocused();
  await accessible(page);
  await page.keyboard.press("Escape");
  await expect(ask).toHaveCount(0);
  expect(await done(page)).toEqual(["decline node"]);
  expect(problems).toEqual([]);
});

test("a download shows how far it is, can be stopped, and says why it failed", async ({ page }) => {
  await open(page, [{ ...node, state: "wanted" }]);
  await page.getByRole("button", { name: "Download", exact: true }).press("Enter");
  const heard = page.getByRole("status", { name: "Downloads" });
  await expect(heard).toHaveText("Downloading Node.");
  await change(page, { receivedBytes: 12_000_000 });
  // The figures change on screen, and are not announced each time.
  await expect(heard).toHaveText("Downloading Node.");
  expect(await page.locator("[aria-live]").filter({ hasText: "12 MB" }).count()).toBe(0);
  await notifications(page);
  await expect(page.getByRole("progressbar", { name: "Downloading Node" })).toHaveAttribute("value", "12000000");
  await expect(page.getByText("12 MB of 30 MB")).toBeVisible();
  await accessible(page);
  // A command that fails is announced too.
  const refuse = (refuse?: string) =>
    page.evaluate((refuse) => Object.assign(window.openformEngines ?? {}, { refuse }), refuse);
  await refuse("cancel");
  await page.getByRole("button", { name: "Stop downloading" }).press("Enter");
  await expect(page.getByRole("alert").filter({ hasText: "The disk is full." })).toBeVisible();
  await refuse(undefined);
  await page.getByRole("button", { name: "Stop downloading" }).press("Enter");
  expect(await done(page)).toEqual(["install node", "cancel node", "cancel node"]);
  await change(page, { state: "failed", problem: "The file did not match, so it was not used." });
  await expect(heard).toHaveText("Node was not downloaded. The file did not match, so it was not used.");
  // The cost and where it is from are said at once, and the rest is under Details.
  await page.getByText("Details", { exact: true }).click();
  for (const words of shown) await expect(page.locator("dl").filter({ hasText: words })).toBeVisible();
  await page.getByRole("button", { name: "Try again" }).press("Enter");
  expect(await done(page)).toContain("install node");
  await change(page, { state: "installed" });
  await expect(heard).toHaveText("Node is downloaded.");
});

test("storage says what each engine takes, and removes it", async ({ page }) => {
  await open(page, [{ ...node, state: "installed" }]);
  const dialog = await settings(page);
  await expect(dialog).toContainText("120 MB on disk, MIT");
  await expect(dialog).toContainText("Caches: 5 MB");
  await accessible(page);
  await dialog.getByRole("button", { name: "Remove Node" }).press("Enter");
  expect(await done(page)).toEqual(["remove node"]);
  await expect(dialog).toContainText("Not installed");
  for (const words of shown) await expect(dialog).toContainText(words);
  await accessible(page);
});

test("removing everything names what goes, says projects stay, and keeps by default", async ({ page }) => {
  await open(page, [{ ...node, state: "installed" }]);
  await page.evaluate(() => {
    localStorage.setItem("kept", "yes");
    localStorage.setItem("openform.draft.p", "typed and not saved");
  });
  await settings(page);
  const start = page.getByRole("button", { name: "Remove engines, keys, caches and screen settings…" });
  await start.press("Enter");
  const ask = page.getByRole("dialog", { name: "Remove all of this from this computer?" });
  for (const words of [
    "Node (120 MB)",
    "API keys",
    "Caches (5 MB)",
    "settings",
    "AI connections",
    "Your projects stay where they are",
  ])
    await expect(ask).toContainText(words);
  const keep = ask.getByRole("button", { name: "Keep everything" });
  await expect(keep).toBeFocused();
  await accessible(page);
  await keep.press("Enter");
  expect(await done(page)).toEqual([]);

  await start.press("Enter");
  await page.evaluate(() => Object.assign(window.openformEngines ?? {}, { refuse: "everything" }));
  await ask.getByRole("button", { name: "Remove it all" }).press("Enter");
  // A failure is told, and nothing of the screen's own is thrown away.
  await expect(ask.getByRole("alert")).toContainText("The disk is full.");
  expect(await page.evaluate(() => localStorage.getItem("kept"))).toBe("yes");

  await page.evaluate(() =>
    Object.assign(window.openformEngines ?? {}, {
      refuse: undefined,
      note: "openform could not ask your system's keychain.",
    }),
  );
  await ask.getByRole("button", { name: "Remove it all" }).press("Enter");
  await expect(page.getByText("Removed. Your projects are as they were.")).toContainText(
    "openform could not ask your system's keychain.",
  );
  expect(await page.evaluate(() => localStorage.getItem("kept"))).toBeNull();
  // Unsaved text of a project is work, not a setting.
  expect(await page.evaluate(() => localStorage.getItem("openform.draft.p"))).toBe("typed and not saved");
});

test("removing everything also puts back what is on screen", async ({ page }) => {
  await open(page, [node]);
  await page.getByText("Name and folder").click();
  await page.getByLabel("Name").fill("Desk arm");
  await page.getByLabel("Folder for the new project", { exact: true }).fill("/work/desk-arm");
  await page.getByRole("button", { name: "Send message" }).press("Enter");
  const brief = page.getByRole("tab", { name: "Brief" });
  await tab(page, "Materials");
  await expect(brief).toHaveAttribute("aria-selected", "false");
  const dialog = await settings(page);
  await dialog.getByRole("tab", { name: "Appearance" }).click();
  await dialog.getByRole("button", { name: "Light" }).press("Enter");
  await expect(page.locator("html")).toHaveClass(/light/);
  await dialog.getByRole("tab", { name: "Engines and storage" }).click();
  await dialog.getByRole("button", { name: "Remove engines, keys, caches and screen settings…" }).press("Enter");
  await page.getByRole("button", { name: "Remove it all" }).press("Enter");
  await expect(page.getByText("Removed. Your projects are as they were.")).toBeVisible();
  await expect(page.locator("html")).toHaveClass(/dark/);
  await page.keyboard.press("Escape");
  await expect(brief).toHaveAttribute("aria-selected", "true");
});

test("what older versions left is shown with its size, and removed alone", async ({ page }) => {
  await open(page, [{ ...node, state: "installed", leftoverBytes: 7_000_000 }]);
  const dialog = await settings(page);
  await expect(dialog).toContainText("7 MB of older files");
  await accessible(page);
  await dialog.getByRole("button", { name: "Remove older files of Node" }).press("Enter");
  expect(await done(page)).toEqual(["leftovers node"]);
  await expect(dialog).not.toContainText("older files of");
});
