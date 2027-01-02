// Changes in the files that were not taken over: the user uses one and throws one away.
import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { fakeCore, sent } from "./fake-core";
import { notifications } from "./panel";

const noticed_at = "2026-12-27T19:00:00Z";
const need = { id: "need-1", text: "Lifts 200 g", priority: "must" };
const goals = { noticed_at, why: "goals", during: ["ses-1"] };
const items = [
  {
    ...goals,
    id: "aside-1",
    target: { record: "brief" },
    written: { record: "brief", value: "A lamp that does nothing." },
  },
  { ...goals, id: "aside-2", target: { record: "requirement", id: need.id } },
];

async function start(page: Page, more: object = {}) {
  const problems: string[] = [];
  page.on("console", (m) => {
    if (m.type() === "error") problems.push(m.text());
  });
  page.on("pageerror", (e) => problems.push(e.message));
  await fakeCore(page, { events: "live" });
  await page.addInitScript((aside) => Object.assign(window, { openformAside: aside, openformAgent: {} }), {
    items,
    records: [{ record: { record: "requirement", value: need }, revision: "q1" }],
    ...more,
  });
  await page.goto("/");
  await page.getByText("Name and folder").click();
  await page.getByLabel("Name").fill("Desk arm");
  await page.getByLabel("Folder for the new project", { exact: true }).fill("/work/desk-arm");
  await page.getByRole("button", { name: "Send message" }).press("Enter");
  await expect(page.getByRole("tab", { name: "Brief" })).toBeVisible();
  // The history tells of it before anything else is asked.
  await page.evaluate(
    (items) => {
      const w = window as unknown as {
        fake: { tell: (batch: unknown) => void };
        sent: { command: string; args?: { stream?: { project_id: string } } }[];
      };
      const project_id = w.sent.find((s) => s.command === "read_events" && s.args?.stream?.project_id)?.args?.stream
        ?.project_id;
      const event = (sequence: number, kind: string, payload: object) => ({
        event_id: `ev-${sequence}`,
        sequence,
        timestamp: "2026-01-01T00:00:00Z",
        source: "test",
        schema_version: 1,
        project_id,
        session_id: "ses-1",
        kind,
        payload,
      });
      w.fake.tell({
        stream: { stream: "project", project_id },
        events: [
          event(1, "session.ready", { provider: "opencode", resumed: false }),
          event(2, "changes.set_aside", { items, not_kept: 0, during: ["ses-1"] }),
        ],
        previews: [],
        head: 2,
      });
    },
    items.map(({ id, target, why }) => ({ id, target, why })),
  );
  return problems;
}

const notices = (page: Page) => page.getByRole("list", { name: "Notices" });
const dialog = (page: Page) => page.getByRole("dialog", { name: "Changes that were not taken over" });

test("the user uses one change, throws another away, and is told no more", async ({ page }) => {
  const problems = await start(page);
  await notifications(page);
  await expect(notices(page)).toContainText("2 changes made while an agent was working wait for you");
  await page.getByRole("button", { name: "Look at them" }).press("Enter");
  await expect(dialog(page).getByRole("heading", { name: "Changes that were not taken over" })).toBeFocused();
  const [brief, gone] = [dialog(page).getByRole("listitem").nth(0), dialog(page).getByRole("listitem").nth(1)];
  await expect(brief).toContainText("Changed in the files while OpenCode was working.");
  await expect(brief).toContainText("In the files: A lamp that does nothing.");
  await expect(gone).toContainText("Requirement “Lifts 200 g”");
  await expect(gone).toContainText("In the files it was removed.");

  await page.getByRole("button", { name: "Use it: The brief" }).press("Enter");
  await expect(dialog(page).getByRole("status")).toHaveText("It is in the project now, as your own change.");
  await expect(dialog(page).getByRole("heading", { name: "Changes that were not taken over" })).toBeFocused();
  const [taken] = await sent(page, "take_set_aside");
  // The user decides about what they saw.
  expect(taken?.args).toMatchObject({ set_aside_id: "aside-1", based_on: "r1" });
  await expect(dialog(page).getByRole("listitem")).toHaveCount(1);
  await page.getByRole("button", { name: "Throw it away: Requirement" }).press("Enter");
  await expect(dialog(page)).toContainText("Nothing is left to decide.");
  await page.keyboard.press("Escape");
  await notifications(page);
  await expect(notices(page)).toHaveCount(0);
  await expect(page.locator("#panel-brief")).toContainText("A lamp that does nothing.");
  expect(problems).toEqual([]);
});

test("one that no longer fits says why, and stays", async ({ page }) => {
  await start(page, { refuse: true });
  await notifications(page);
  await page.getByRole("button", { name: "Look at them" }).press("Enter");
  await page.getByRole("button", { name: "Use it: The brief" }).press("Enter");
  await expect(dialog(page).getByRole("alert")).toContainText("it does not fit");
  await expect(dialog(page).getByRole("listitem")).toHaveCount(2);
  await page.keyboard.press("Escape");
  await notifications(page);
  await expect(notices(page)).toHaveCount(1);
});

for (const theme of ["light", "dark"] as const) {
  test(`the list can be read and used by everyone, ${theme} and small`, async ({ page }) => {
    await start(page);
    await page.keyboard.press("Control+k");
    await page.getByRole("combobox", { name: "Search commands" }).fill(`Use ${theme} theme`);
    await page.keyboard.press("Enter");
    await expect(page.locator("html")).toHaveClass(theme === "dark" ? /dark/ : /light/);
    // The menu gives the focus back as it closes. An Enter before that would go elsewhere.
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await page.setViewportSize({ width: 320, height: 480 });
    // The narrow layout puts the chat after the product. Moving it drops the focus, so wait for that.
    await expect.poll(() => page.locator(".side").evaluate((e) => e.previousElementSibling !== null)).toBe(true);
    await notifications(page);
    await page.getByRole("button", { name: "Look at them" }).press("Enter");
    await expect(dialog(page).getByRole("listitem")).toHaveCount(2);
    // Colours count once nothing fades: the dialog that came in, and what lies behind it, such as
    // the chat's agent picker, which names a program only once the AI programs have been read.
    await expect(page.locator("#provider")).toHaveAttribute("value", /./);
    // Asked of each one, not awaited: a busy Chromium can leave `finished` unsettled for good.
    await page.waitForFunction(() =>
      document
        .getAnimations()
        .every((a) => a.effect?.getTiming().iterations === Number.POSITIVE_INFINITY || a.playState !== "running"),
    );
    const { violations } = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"])
      .analyze();
    expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join(", ")}`)).toEqual([]);
    const wide = await dialog(page).evaluate((e) => e.scrollWidth > e.clientWidth);
    expect(wide).toBe(false);
  });
}
