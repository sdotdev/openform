import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { fakeCore } from "./fake-core";

const list = [
  { provider: "codex", title: "Codex" },
  { provider: "claude", title: "Claude Code", canSignIn: false, state: "signed_out" },
  { provider: "opencode", title: "OpenCode", state: "not_installed" },
  { provider: "grok", title: "Grok Build", on: false, state: "ready", offWhy: "Its terms were not read." },
  { provider: "gemini", title: "Gemini (Antigravity)", crew: { plan: false, why: "The risk is to your account." } },
];

async function open(page: Page, given: object[] | undefined = list) {
  const problems: string[] = [];
  page.on("console", (m) => {
    if (m.type() === "error") problems.push(m.text());
  });
  page.on("pageerror", (e) => problems.push(e.message));
  await fakeCore(page, {});
  if (given)
    await page.addInitScript((list) => Object.assign(window, { openformConnections: { list, done: [] } }), given);
  await page.goto("/");
  await expect(page.locator("#status")).toContainText("is ready.");
  await page.getByRole("button", { name: "Settings" }).click();
  await expect(page.getByRole("dialog", { name: "Settings" })).toBeVisible();
  return problems;
}

const card = (page: Page, name: string) => page.getByRole("listitem", { name });
const done = (page: Page) => page.evaluate(() => window.openformConnections?.done);

async function accessible(page: Page) {
  const { violations } = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"])
    .analyze();
  expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join(", ")}`)).toEqual([]);
}

test("there is no section while the core cannot set connections up", async ({ page }) => {
  await open(page, null as never);
  await expect(page.getByRole("heading", { name: "AI connections" })).toHaveCount(0);
});

test("nothing is started by looking, and a check and a test are each a press", async ({ page }) => {
  const problems = await open(page);
  const codex = card(page, "Codex");
  await expect(codex).toContainText("Not checked");
  expect(await done(page)).toEqual([]);
  await codex.getByRole("button", { name: "Check: Codex" }).press("Enter");
  await expect(codex).toContainText("Ready");
  await expect(codex).toContainText("Checked ");
  await expect(codex).toContainText("Signed in.");
  await codex.getByRole("button", { name: "Test with a short request: Codex" }).press("Enter");
  await expect(codex).toContainText("Its answer: ready");
  expect(await done(page)).toEqual([
    ["check", "codex", false],
    ["check", "codex", true],
  ]);
  await codex.getByText("What it needs, costs and who sees your data").press("Enter");
  await expect(codex).toContainText("Its maker gets your prompts.");
  await accessible(page);
  expect(problems).toEqual([]);
});

test("one that is off does not look ready, says why, and only a press turns it on", async ({ page }) => {
  await open(page);
  const grok = card(page, "Grok Build");
  await expect(grok).toContainText("Off");
  await expect(grok).not.toContainText("Ready");
  await expect(grok).toContainText("Its terms were not read.");
  await expect(grok.getByRole("button", { name: "Check: Grok Build" })).toHaveCount(0);
  await grok.getByRole("button", { name: "Turn on: Grok Build" }).press("Enter");
  await expect(grok).toContainText("Ready");
  expect(await done(page)).toEqual([["choose", "grok", { on: true, access: "account", crewPlan: false }]]);
});

test("how it is paid for, and whether a crew may use the plan, are the user's choice", async ({ page }) => {
  await open(page);
  const gemini = card(page, "Gemini (Antigravity)");
  const crew = gemini.getByRole("checkbox", { name: /A crew may use my plan/ });
  await expect(crew).not.toBeChecked();
  await expect(gemini).toContainText("The risk is to your account.");
  await gemini.getByRole("radio", { name: "An API key" }).check();
  await crew.check();
  await expect(crew).toBeChecked();
  expect((await done(page))?.map((d) => d[2])).toEqual([
    { on: true, access: "key", crewPlan: false },
    { on: true, access: "key", crewPlan: true },
  ]);
});

test("a program that signs in only by itself has no key for it, and failures are said", async ({ page }) => {
  await open(page);
  // The list is there first, or a count of nothing would say nothing.
  await expect(card(page, "Claude Code")).toContainText("Signed out");
  await expect(card(page, "OpenCode")).toContainText("Not installed");
  await expect(card(page, "Claude Code").getByRole("button", { name: /Sign in/ })).toHaveCount(0);
  await expect(card(page, "OpenCode").getByRole("button", { name: /Sign in|Test with/ })).toHaveCount(0);
  await page.evaluate(() => Object.assign(window.openformConnections ?? {}, { refuse: "signIn" }));
  const codex = card(page, "Codex");
  await codex.getByRole("button", { name: "Sign in: Codex" }).press("Enter");
  await expect(codex.getByRole("alert")).toHaveText("The program did not start. Try again.");
  await expect(codex.getByRole("button", { name: "Sign in: Codex" })).toBeEnabled();
});
