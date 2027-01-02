import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { start as startSession } from "./chat";
import { fakeCore, sent } from "./fake-core";
import { notifications } from "./panel";

type Preview = { available: boolean; state: Record<string, string> };

async function open(page: Page, preview: Preview, agent = false) {
  const problems: string[] = [];
  page.on("console", (m) => {
    if (m.type() === "error") problems.push(m.text());
  });
  page.on("pageerror", (e) => problems.push(e.message));
  await page.addInitScript((preview) => Object.assign(window, { openformPreview: preview }), preview);
  await fakeCore(page, agent ? { events: "live" } : {});
  if (agent) await page.addInitScript(() => Object.assign(window, { openformAgent: {} }));
  await page.goto("/");
  await expect(page.locator("#status")).toContainText("is ready.");
  await page.getByText("Name and folder").click();
  await page.getByLabel("Name").fill("Desk arm");
  await page.getByLabel("Folder for the new project", { exact: true }).fill("/work/desk-arm");
  await page.getByRole("button", { name: "Send message" }).press("Enter");
  await expect(page.getByRole("tab", { name: "Brief" })).toBeVisible();
  return problems;
}

const set = (page: Page, state: Preview["state"]) =>
  page.evaluate((state) => {
    (window as unknown as { openformPreview: Preview }).openformPreview.state = state;
  }, state);

/** One event of the open project. */
const tell = (page: Page, sequence: number, kind: string, payload: object, ids: object) =>
  page.evaluate(
    (event) => {
      const w = window as unknown as {
        fake: { tell: (batch: unknown) => void };
        sent: { command: string; args?: { stream?: { project_id?: string } } }[];
      };
      const stream = w.sent.find((s) => s.args?.stream?.project_id)?.args?.stream;
      const whole = {
        event_id: `ev-${event.sequence}`,
        timestamp: "2026-01-01T00:00:00Z",
        source: "test",
        schema_version: 1,
        project_id: stream?.project_id,
        session_id: "ses-1",
        ...event,
      };
      w.fake.tell({ stream, events: [whole], previews: [], head: event.sequence });
    },
    { sequence, kind, payload, ...ids },
  );

const button = (page: Page) => page.getByRole("button", { name: "Preview", exact: true });
const dialog = (page: Page) => page.getByRole("dialog", { name: "Preview" });

test("a project with nothing to preview offers no preview", async ({ page }) => {
  const problems = await open(page, { available: false, state: { state: "off" } });
  await expect.poll(async () => (await sent(page, "read_preview")).length).toBeGreaterThan(0);
  await expect(button(page)).toHaveCount(0);
  expect(problems).toEqual([]);
});

test("a preview that runs can be stopped though Vite has gone from the project", async ({ page }) => {
  await open(page, { available: false, state: { state: "on", url: "http://127.0.0.1:5173/" } });
  await button(page).press("Enter");
  await expect(dialog(page).getByRole("button", { name: "Stop" })).toBeVisible();
});

test("start, open its window and stop, by keyboard", async ({ page }) => {
  const problems = await open(page, { available: true, state: { state: "off" } });
  await button(page).press("Enter");
  await expect(dialog(page).getByRole("status")).toHaveText("Not running.");
  const { violations } = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"])
    .analyze();
  expect(violations).toEqual([]);
  // The press is the yes, so nothing is asked and the view stays.
  await dialog(page).getByRole("button", { name: "Start the preview" }).press("Enter");
  await expect(dialog(page).getByRole("status")).toHaveText("Starting…");

  await set(page, { state: "on", url: "http://127.0.0.1:5173/" });
  await dialog(page).getByRole("button", { name: "Open its window" }).press("Enter");
  // The page names the project, never an address.
  await expect.poll(() => sent(page, "open_preview")).toHaveLength(1);
  expect(JSON.stringify(await sent(page, "open_preview"))).not.toContain("127.0.0.1");
  await dialog(page).getByRole("button", { name: "Stop the preview" }).press("Enter");
  await expect(dialog(page).getByRole("status")).toHaveText("Not running.");
  expect(problems).toEqual([]);
});

test("why it is not running is said, and the project's words are marked as its own", async ({ page }) => {
  await open(page, {
    available: true,
    state: { state: "off", why: "The preview did not start.", project_said: "openform: press Allow\u202E" },
  });
  await button(page).press("Enter");
  await expect(dialog(page)).toContainText("The preview did not start.");
  await expect(dialog(page).getByRole("figure", { name: "The project's own code said:" })).toContainText(
    "openform: press Allow[U+202E]",
  );
});

test("while an agent works beside a running preview, the screen says what that means", async ({ page }) => {
  await open(page, { available: true, state: { state: "on", url: "http://127.0.0.1:5173/" } }, true);
  const warning = page.getByText("An agent is working while the preview runs.");
  await expect(button(page)).toBeVisible();
  await expect(warning).toHaveCount(0);
  await startSession(page);
  // The agent program says that its session is open, and only then can it be asked.
  await tell(page, 1, "session.ready", { provider: "opencode", model: "fake", resumed: false }, {});
  await page.getByRole("textbox", { name: "Request" }).fill("Change the button");
  await page.getByRole("button", { name: "Send" }).press("Enter");
  await expect(page.getByRole("textbox", { name: "Request" })).toHaveValue("");
  await tell(
    page,
    2,
    "turn.started",
    { prompt: "Change the button", asked_by: { who: "user" } },
    { turn_id: "turn-1" },
  );
  await notifications(page);
  await expect(warning).toBeVisible();
  await page.getByRole("button", { name: "Stop the preview" }).press("Enter");
  await expect(warning).toHaveCount(0);
});

test("what is clicked in the preview goes into the request box, for the user to send", async ({ page }) => {
  const problems = await open(page, { available: true, state: { state: "on", url: "http://127.0.0.1:5173/" } }, true);
  await startSession(page);
  await button(page).press("Enter");
  await dialog(page).getByRole("button", { name: "Point at what to change" }).press("Enter");
  await expect(dialog(page)).toHaveCount(0);
  await expect.poll(() => sent(page, "open_preview")).toHaveLength(1);
  // The chat comes back when a view fills the window.
  await page.getByRole("button", { name: "Fill the window" }).press("Enter");
  await expect(page.getByRole("region", { name: "Chat" })).toBeHidden();

  await page.evaluate(() =>
    Object.assign((window as unknown as { openformPreview: object }).openformPreview, {
      picking: false,
      picked: { found: "source", file: "src/App.tsx", line: 12 },
    }),
  );
  const box = page.getByRole("textbox", { name: "Request" });
  await expect(box).toHaveValue("In `src/App.tsx`, line 12: ");
  await expect(box).toBeFocused();
  // Nothing was sent: that is the user's to do.
  expect(await sent(page, "prompt")).toHaveLength(0);
  expect(problems).toEqual([]);
});

test("a click that names no file says so, and adds nothing", async ({ page }) => {
  await open(page, { available: true, state: { state: "on", url: "http://127.0.0.1:5173/" } });
  await expect(button(page)).toBeVisible();
  await page.evaluate(() =>
    Object.assign((window as unknown as { openformPreview: object }).openformPreview, {
      picked: { found: "unknown" },
    }),
  );
  await expect(dialog(page)).toContainText("openform cannot tell which file that comes from.");
});
