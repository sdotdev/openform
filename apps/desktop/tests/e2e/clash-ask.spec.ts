// A clash is handed to the AI from where it is shown. What it proposes is tried in a run, and applied there.
import { readFileSync } from "node:fs";
import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { start as startSession } from "./chat";
import { choose } from "./choose";
import { deskArm } from "./desk-arm";
import { fakeCore, sent } from "./fake-core";
import { runSettings, tab } from "./panel";

/** What a clash has to say stands in a popover behind "More". */
async function clashSays(page: Page, ...texts: (string | RegExp)[]) {
  const card = page.locator("#panel-run").getByRole("listitem").filter({ hasText: "Arm hits Lid" });
  const more = card.getByRole("button", { name: "More" });
  await more.click({ timeout: 60_000 });
  const said = page.getByRole("dialog", { name: /^More about:/ });
  for (const text of texts) await expect(said).toContainText(text, { timeout: 60_000 });
  await page.keyboard.press("Escape");
  await expect(said).toBeHidden();
}

const hex = readFileSync(new URL("../../../../tests/fixtures/projects/v4/firmware/arm.hex", import.meta.url), "utf8");
const run = (page: Page) => page.locator("#panel-run");
const chat = (page: Page) => page.getByRole("region", { name: "Chat" });
const request = (page: Page) => page.getByRole("textbox", { name: "Request" });

/** Sends events of the open project, numbered on from the last ones. */
const events = (page: Page, list: [kind: string, payload: object, turn?: string][]) =>
  page.evaluate((list) => {
    const w = window as unknown as {
      fake: { tell: (batch: unknown) => void };
      head?: number;
      sent: { command: string; args?: { stream?: { project_id: string } } }[];
    };
    const project_id = w.sent.find((s) => s.args?.stream?.project_id)?.args?.stream?.project_id;
    const events = list.map(([kind, payload, turn_id]) => {
      w.head = (w.head ?? 0) + 1;
      const base = { sequence: w.head, event_id: `e${w.head}`, timestamp: "2026-01-01T00:00:00Z", source: "test" };
      return { ...base, schema_version: 1, project_id, session_id: "ses-1", turn_id, kind, payload };
    });
    w.fake.tell({ stream: { stream: "project", project_id }, events, previews: [], head: w.head ?? 0 });
  }, list);

const says = (page: Page, turn: string, prompt: string, fix: object) =>
  events(page, [
    ["turn.started", { prompt, asked_by: { who: "user" } }, turn],
    [
      "reply.text",
      {
        block: "b1",
        first_piece: 0,
        last_piece: 0,
        text: `This gives the arm room.\n\`\`\`openform\n${JSON.stringify({ kind: "fix", pieces: ["arm", "lid"], ...fix })}\n\`\`\``,
      },
      turn,
    ],
    ["turn.ended", { outcome: "completed", interrupted: false }, turn],
  ]);

const lastPrompt = async (page: Page) =>
  (await sent(page, "prompt")).map((s) => (s.args as unknown as { text: string }).text).at(-1) ?? "";

test.setTimeout(240_000);

test("the AI gets the clash, its change is tried and applied at the clash, and the new run is clean", async ({
  page,
}) => {
  const problems: string[] = [];
  page.on("console", (m) => {
    if (m.type() === "error") problems.push(m.text());
  });
  page.on("pageerror", (e) => problems.push(e.message));
  await fakeCore(page, { example: true, extra: deskArm(), events: "live" });
  await page.addInitScript((supply) => Object.assign(window, { openformSupply: supply, openformAgent: {} }), { hex });
  await page.goto("/");
  await page.getByText("Name and folder").click();
  await page.getByLabel("Name").fill("Desk arm");
  await page.getByLabel("Folder for the new project", { exact: true }).fill("/work/desk-arm");
  await page.getByRole("button", { name: "Send message" }).press("Enter");
  await tab(page, "Model");
  await runSettings(page);
  await choose(page.getByLabel("Step length"), "1");
  await page.getByRole("button", { name: "Step", exact: true }).click();
  await clashSays(page, "Arm hits Lid after 0.58 s");
  await startSession(page);
  await events(page, [["session.ready", { provider: "opencode", resumed: false }]]);

  // Handed over from the clash itself, with what the user was writing kept.
  await request(page).fill("Keep it small.");
  await page.getByRole("button", { name: "Ask OpenCode to fix it: Arm and Lid" }).press("Enter");
  await expect(request(page)).toHaveValue(/^Keep it small\.\n\nPlease fix this clash\./, { timeout: 60_000 });
  await expect(request(page)).toBeFocused();
  const text = await request(page).inputValue();
  expect(text).toContain("Arm hits Lid after 0.58 s, when Shoulder is at 41 degrees.");
  expect(text).toContain('"height": Height above the base, now 60, from');
  expect(await sent(page, "prompt")).toEqual([]);
  await page.getByRole("button", { name: "Send" }).press("Enter");
  expect(await lastPrompt(page)).toContain(text);

  // Too little. The run says so, and the user can tell the AI.
  await says(page, "t1", text, { summary: "A bit higher.", sizes: [{ part: "lid", size: "height", to: 70 }] });
  const card = chat(page).getByRole("region", { name: "Proposed change" });
  await expect(card).toContainText('Set the size "height" of Lid to 70.');
  await card.getByRole("button", { name: "Try it in a run" }).press("Enter");
  await expect(page.locator("#tried-changes")).toBeFocused();
  const tried = page.getByRole("list", { name: "Changes that were tried" }).locator("> li");
  await expect(tried).toContainText('Change "Height above the base" of Lid from 60 mm to 70 mm.', { timeout: 60_000 });
  await expect(tried).toContainText("Not enough by itself.");
  await expect(tried.getByRole("button", { name: /^Apply/ })).toHaveCount(0);
  await page.getByRole("button", { name: "Tell OpenCode what came of it" }).press("Enter");
  await expect(request(page)).toHaveValue(/openform tried your change, and it does not help yet\. .*Arm hits Lid/);
  await page.getByRole("button", { name: "Send" }).press("Enter");

  await says(page, "t2", "again", { summary: "High enough.", sizes: [{ part: "lid", size: "height", to: 110 }] });
  await expect(card).toHaveCount(2);
  await card.last().getByRole("button", { name: "Try it in a run" }).press("Enter");
  const higher = 'Change "Height above the base" of Lid from 60 mm to 110 mm.';
  await expect(tried).toContainText(higher, { timeout: 60_000 });
  await expect(tried).toContainText("the two stay apart, and there is no new problem");
  await page.screenshot({ path: "test-results/clash-asked.png" });
  const { violations } = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"])
    .analyze();
  expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join(", ")}`)).toEqual([]);
  // Nothing was written before the yes.
  expect(await sent(page, "save_result")).toEqual([]);
  await tried.getByRole("button", { name: /^Apply and run again/ }).press("Enter");
  const applied = page.getByRole("region", { name: "Applied change" });
  await expect(applied).toContainText(`Applied: ${higher}`, { timeout: 60_000 });
  await expect(applied).toContainText("The new run found no contact between the two.", { timeout: 60_000 });

  // The same proposal once more is refused at once, and the AI can be told why.
  await applied.getByRole("button", { name: "Keep it" }).press("Enter");
  await card.last().getByRole("button", { name: "Try it in a run" }).press("Enter");
  await expect(run(page).getByRole("alert")).toContainText('"Height above the base" of Lid is 110 mm already.', {
    timeout: 60_000,
  });
  await expect(page.getByRole("button", { name: "Tell OpenCode what came of it" })).toBeVisible();
  expect(problems).toEqual([]);
});
