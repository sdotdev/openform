import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { connection } from "./fake-connections";
import { fakeCore } from "./fake-core";

const own = { asks_who_pays: false };

async function open(page: Page, list: ReturnType<typeof connection>[]) {
  await page.addInitScript((list) => Object.assign(window, { openformConnections: { list, app: [] } }), list);
  await fakeCore(page, { firstRun: true });
  // The question fades in, and contrast cannot be read off words half there.
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
}
/** The first start is a box, and the question is inside it. */
const unbox = (page: Page) => page.getByRole("button", { name: "Open the box" }).click();

test("the first start asks who helps, once, and a session starts with that one", async ({ page }) => {
  await open(page, [connection({ facts: own }), connection({ provider: "opencode", title: "OpenCode", facts: own })]);
  await unbox(page);
  await expect(page.getByRole("heading", { name: "Connect your first AI" })).toBeFocused();
  for (const id of ["codex", "opencode"]) await expect(page.locator(`[data-logo="${id}"]`)).toBeVisible();
  await page.getByRole("button", { name: /^OpenCode/ }).click();
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/connect-ai.png` });
  // It connects first, and only then goes on.
  await expect(page.getByRole("button", { name: /^Continue/ })).toHaveCount(0);
  await page.getByRole("button", { name: "Connect OpenCode" }).click();
  await expect(page.getByText("OpenCode works. Signed in.")).toBeVisible();
  await page.getByRole("button", { name: "Continue with OpenCode" }).click();
  await expect(page.getByRole("heading", { name: "What do you want to make?" })).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem("openform.provider"))).toBe("opencode");
});

test("a program that is signed out is signed in from the first start", async ({ page }) => {
  await open(page, [connection({ state: "signed_out", facts: own })]);
  await unbox(page);
  await page.getByRole("button", { name: "Sign in to Codex" }).press("Enter");
  await expect(page.getByRole("button", { name: "Continue with Codex" })).toBeFocused();
});

test("who pays is never chosen for the user, and the screen can be passed", async ({ page }) => {
  await open(page, [connection()]);
  await unbox(page);
  await page.getByRole("button", { name: "Set up Codex" }).click();
  await expect(page.getByRole("region", { name: "Settings" })).toContainText("AI connections");
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Look around first, without an AI" }).click();
  await expect(page.getByRole("heading", { name: "What do you want to make?" })).toBeVisible();
});

test("while the programs are looked for it says so, and can be passed", async ({ page }) => {
  await page.addInitScript(() => Object.assign(window, { openformConnections: { list: [], app: [], hang: true } }));
  await fakeCore(page, { firstRun: true });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  await unbox(page);
  await expect(page.getByText("Looking for your AI programs…")).toBeVisible();
  await page.getByRole("button", { name: "Home" }).click();
  await expect(page.getByRole("textbox", { name: "What do you want to make?" })).toBeVisible();
});

test("with no program on the computer, the start screen comes at once", async ({ page }) => {
  await open(page, [connection({ state: "not_installed" })]);
  await expect(page.getByRole("heading", { name: "What do you want to make?" })).toBeVisible();
});

test("with no program yet, openform offers to get one, and the press is the yes", async ({ page }) => {
  const codex = { id: "codex", name: "Codex", version: "1.2.3", licence: "Apache-2.0", state: "absent" };
  const engine = {
    ...codex,
    programs: [{ name: "Codex", version: "1.2.3", sha256: "a" }],
    hosts: ["registry.npmjs.org"],
    source: "https://example.org/codex",
    downloadBytes: 173_000_000,
    installedBytes: 496_000_000,
  };
  await page.addInitScript((list) => Object.assign(window, { openformEngines: { list, done: [] } }), [engine]);
  await open(page, [connection({ state: "not_installed", gets: ["codex"] })]);
  await unbox(page);
  await expect(page.getByText("openform can get the ones that are not on your computer yet.")).toBeVisible();
  // All that the download's question would show stands beside the button.
  const screen = page.locator("main");
  for (const words of ["Codex 1.2.3", "173 MB", "496 MB", "Apache-2.0", "npmjs.org"])
    await expect(screen).toContainText(words);
  await expect(page.getByRole("button", { name: /^Continue/ })).toHaveCount(0);
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/connect-ai-get.png` });
  expect(await page.evaluate(() => window.openformEngines?.done)).toEqual([]);
  await page.getByRole("button", { name: "Get Codex" }).press("Enter");
  expect(await page.evaluate(() => window.openformEngines?.done)).toEqual(["install codex"]);

  await page.evaluate(() => {
    const w = window as unknown as { openformConnections: { list: object[] } };
    Object.assign(w.openformConnections.list[0] as object, { state: "not_checked", gets: [] });
    window.openformEngines?.change?.("codex", { state: "installed" });
  });
  // Who pays is still the user's to say.
  await expect(page.getByRole("button", { name: "Set up Codex" })).toBeVisible();
});

test("the box can be skipped, and watched again from Settings", async ({ page }) => {
  await open(page, [connection()]);
  await page.getByRole("button", { name: "Skip" }).click();
  await expect(page.getByRole("heading", { name: "What do you want to make?" })).toBeVisible();
  await page.getByRole("button", { name: "Settings" }).click();
  await page.getByRole("tab", { name: "About" }).click();
  await page.getByRole("button", { name: "Watch it again" }).click();
  await expect(page.getByRole("button", { name: "Open the box" })).toBeVisible();
});

test("asked for again, the box is shown also with no AI to connect", async ({ page }) => {
  await open(page, [connection({ state: "not_installed" })]);
  await page.getByRole("button", { name: "Settings" }).click();
  await page.getByRole("tab", { name: "About" }).click();
  await page.getByRole("button", { name: "Watch it again" }).click();
  await unbox(page);
  await expect(page.getByRole("heading", { name: "Connect your first AI" })).toBeVisible();
});

test("a program of one's own can be added from the first start, and continued with", async ({ page }) => {
  const told = {
    fingerprint: "mark",
    provider: "other/mine",
    name: "Mine",
    publishers: [],
    command: ["/opt/mine"],
    settings: [],
    warnings: [],
    changes: [],
  };
  const others = { list: { source: "", agents: [], left_out: [] }, about: { Mine: told } };
  await page.addInitScript((given) => Object.assign(window, { openformAgents: given }), others);
  await open(page, [connection()]);
  await unbox(page);
  await page.getByRole("button", { name: "Add your own program" }).click();
  await page.getByRole("textbox", { name: "Its name" }).fill("Mine");
  await page.getByRole("textbox", { name: "The whole path of its program" }).fill("/opt/mine");
  await page.getByRole("button", { name: "Read about it" }).click();
  await page.getByRole("button", { name: "Add Mine" }).click();
  // Back at the list, with the new one chosen.
  await expect(page.getByRole("button", { name: /^Mine/ })).toHaveAttribute("aria-pressed", "true");
});
