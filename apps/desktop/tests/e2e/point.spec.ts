// "Point at it and ask": one thing is handed to the AI from where it is shown, and what changed is said there.
import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { example } from "../../../../crates/contracts/ts/example";
import { start as startSession } from "./chat";
import { fakeCore, sent } from "./fake-core";
import { tab } from "./panel";

const request = (page: Page) => page.getByRole("textbox", { name: "Request" });

const tell = (page: Page, events: object[]) =>
  page.evaluate(
    ([events, project_id]) => {
      const w = window as unknown as { fake: { tell: (batch: unknown) => void }; head?: number };
      const made = events.map((event) => {
        w.head = (w.head ?? 0) + 1;
        const base = { event_id: `e${w.head}`, sequence: w.head, timestamp: "2026-01-01T00:00:00Z" };
        return { ...base, source: "test", schema_version: 1, project_id, ...event };
      });
      w.fake.tell({ stream: { stream: "project", project_id }, events: made, previews: [], head: w.head ?? 0 });
    },
    [events, example.manifest.id] as const,
  );

/** An agent writes a record in the folder, and the core tells of it. */
async function agentWrites(page: Page, record: string, value: object, based_on?: string) {
  await page.evaluate(
    async ([record, value, based_on]) => {
      // biome-ignore lint/suspicious/noExplicitAny: the stand-in of fake-core.ts.
      const w = window as any;
      const edits = [{ edit: "write", record: { record, value }, ...(based_on && { based_on }) }];
      const args = { project_id: w.projectId, edits };
      await w.__TAURI_INTERNALS__.invoke("request", { request: { command: "change_project", args } });
    },
    [record, value, based_on] as const,
  );
  await tell(page, [{ kind: "project.changed", payload: { by: { who: "agent", agent_id: "ann" }, changes: [] } }]);
}

async function open(page: Page, agent = true) {
  const problems: string[] = [];
  page.on("console", (m) => {
    if (m.type() === "error") problems.push(m.text());
  });
  page.on("pageerror", (e) => problems.push(e.message));
  await fakeCore(page, { example: true, events: "live" });
  await page.addInitScript(() => Object.assign(window, { openformAgent: {} }));
  await page.goto("/");
  await page.getByText("Name and folder").click();
  await page.getByLabel("Name").fill("Desk arm");
  await page.getByLabel("Folder for the new project", { exact: true }).fill("/work/desk-arm");
  await page.getByRole("button", { name: "Send message" }).press("Enter");
  await expect(page.getByRole("tab", { name: "Brief" })).toBeVisible();
  if (!agent) return problems;
  await startSession(page);
  const payload = { provider: "opencode", resumed: false };
  await tell(page, [{ kind: "session.ready", session_id: "ses-1", payload }]);
  return problems;
}

test("a wire is handed over, and what the agent made of it is said beside the wires", async ({ page }) => {
  const problems = await open(page);
  await tab(page, "Wiring");
  const panel = page.locator("#panel-wiring");
  // In the list, as the pins in the drawing are buttons too.
  await panel
    .getByRole("region", { name: "What is joined" })
    .getByRole("button", { name: /Resistor A/ })
    .first()
    .click();
  const ask = panel.getByRole("button", { name: /^Ask OpenCode to change it: the wire from Uno .* to Resistor/ });
  await ask.press("Enter");
  await expect(request(page)).toBeFocused();
  await expect(request(page)).toHaveValue(/This is about the wire from .*wires\/light-power\.json, .*What I want: $/s);
  expect(await sent(page, "prompt")).toEqual([]);
  const since = panel.getByRole("region", { name: /^Changed since you asked/ });
  await expect(since).toHaveCount(0);

  const wire = example.wires.find((w) => w.id === "light-power");
  await agentWrites(page, "wire", { ...wire, colour: "red" });
  await expect(since).toContainText("Colour: green, now red");
  const { violations } = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"])
    .analyze();
  expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join(", ")}`)).toEqual([]);
  await page.screenshot({ path: "test-results/point-wire.png" });
  await since.getByRole("button", { name: /^I have seen it/ }).press("Enter");
  await expect(since).toHaveCount(0);
  expect(problems).toEqual([]);
});

test("a problem in the wiring can be handed over to be fixed", async ({ page }) => {
  await open(page);
  await tab(page, "Wiring");
  await page
    .getByRole("list", { name: "Problems in the wiring" })
    .getByRole("button", { name: /^Ask OpenCode to fix it/ })
    .click();
  await expect(request(page)).toHaveValue(/found this problem: Shoulder servo can take 700 mA/);
  expect(await sent(page, "prompt")).toEqual([]);
});

test("a requirement and a part can be handed over too, and say what changed where they are", async ({ page }) => {
  await open(page);
  const [wanted] = example.requirements;
  if (!wanted) throw new Error("The example has no requirement.");
  const list = page.locator("#panel-requirements");
  await list.getByRole("button", { name: `Ask OpenCode to change it: the requirement "${wanted.text}"` }).click();
  await expect(request(page)).toHaveValue(new RegExp(`requirements/${wanted.id}\\.json`));
  await agentWrites(page, "requirement", { ...wanted, text: "Lifts 250 g" }, `q-${wanted.text}`);
  await expect(list.getByRole("region", { name: /^Changed since/ })).toContainText(`${wanted.text}, now Lifts 250 g`);

  await request(page).fill("");
  await tab(page, "Parts");
  const parts = page.locator("#panel-parts");
  await parts.getByRole("button", { name: 'Ask OpenCode to change it: the part "Lid"' }).click();
  await expect(request(page)).toHaveValue(/parts\/lid\.json/);
  const lid = example.parts.find((p) => p.id === "lid");
  await agentWrites(page, "part", { ...lid, count: 2 });
  await expect(parts.getByRole("region", { name: /^Changed since/ })).toContainText("How many: 1, now 2");
  await page.screenshot({ path: "test-results/point-part.png" });
});

test("without a session there is no key at each thing", async ({ page }) => {
  await open(page, false);
  await expect(page.locator("#panel-requirements")).toContainText(example.requirements[0]?.text ?? "");
  await expect(page.getByRole("button", { name: /to change it/ })).toHaveCount(0);
});
