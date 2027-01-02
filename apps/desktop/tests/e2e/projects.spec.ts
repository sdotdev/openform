import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { start as startAgent } from "./chat";
import { type Core, fakeCore, sent } from "./fake-core";
import { notifications, tab } from "./panel";

async function start(page: Page, core: Core = {}) {
  await page.addInitScript(() => Object.assign(window, { openformAgent: {} }));
  await fakeCore(page, { events: "live", many: true, ...core });
  await page.goto("/");
  await expect(page.locator("#status")).toContainText("is ready.");
}

const title = (page: Page, name: string) => page.getByRole("heading", { level: 1, name, exact: true });
const tabs = (page: Page) => page.getByRole("list", { name: "Open projects" });
const other = (page: Page, name: string) => tabs(page).getByRole("button", { name, exact: true });
const brief = (page: Page) => page.getByRole("textbox", { name: "What the product is, in your words" });
const request = (page: Page) => page.getByRole("textbox", { name: "Request" });

/** The page is one to read once it has words, and Edit opens them. */
const edit = (page: Page) => page.locator("#panel-brief").getByRole("button", { name: "Edit", exact: true });

async function write(page: Page, text: string) {
  await edit(page).press("Enter");
  await brief(page).fill(text);
}

/** The project is on screen, and the keyboard is on its name or in the chat's box. */
async function onScreen(page: Page, name: string) {
  await expect(title(page, name)).toBeVisible();
  const at = () => page.evaluate(() => document.activeElement?.id || document.activeElement?.tagName);
  await expect.poll(at).toMatch(/^(H1|prompt)$/);
}

async function make(page: Page, name: string) {
  await page.getByText("Name and folder").click();
  await page.getByLabel("Name", { exact: true }).fill(name);
  await page.getByLabel("Folder for the new project", { exact: true }).fill(`/work/${name}`);
  await page.getByRole("button", { name: "Send message" }).press("Enter");
  await onScreen(page, name);
}

async function another(page: Page, name: string) {
  await page.getByRole("button", { name: "New project" }).press("Enter");
  await make(page, name);
}

async function show(page: Page, name: string) {
  await other(page, name).press("Enter");
  await onScreen(page, name);
}

/** Events of one project, numbered on from its last ones. */
async function tell(page: Page, name: string, list: [string, object][]) {
  await page.evaluate(
    ({ project, list }) => {
      const w = window as unknown as { fake: { tell: (batch: unknown) => void }; heads?: Record<string, number> };
      w.heads ??= {};
      const heads = w.heads;
      const events = list.map(([kind, payload]) => {
        const sequence = (heads[project] ?? 0) + 1;
        heads[project] = sequence;
        return {
          event_id: `${project}-${sequence}`,
          sequence,
          timestamp: "2026-01-01T00:00:00Z",
          source: "test",
          schema_version: 1,
          project_id: project,
          session_id: "ses-1",
          turn_id: "turn-1",
          kind,
          payload,
        };
      });
      const stream = { stream: "project", project_id: project };
      w.fake.tell({ stream, events, previews: [], head: heads[project] ?? 0 });
    },
    { project: `project-/work/${name}`, list },
  );
}

/** An agent that works in the project on screen. */
async function work(page: Page, name: string, prompt: string) {
  await startAgent(page);
  await tell(page, name, [["session.ready", { provider: "opencode", model: "fake", resumed: false }]]);
  await request(page).fill(prompt);
  await page.getByRole("button", { name: "Send" }).press("Enter");
  await expect(request(page)).toHaveValue("");
  await tell(page, name, [["turn.started", { prompt, asked_by: { who: "user" } }]]);
}

const asks = (name: string): [string, object] => [
  "approval.requested",
  {
    approval_id: `ask-${name}`,
    asked_by: "agent",
    title: `Build ${name}`,
    details: { command: "make", folder: `/work/${name}` },
    choices: ["allow_once", "refuse"],
  },
];

async function accessible(page: Page) {
  await expect.poll(() => page.evaluate(() => document.getAnimations().length)).toBe(0);
  const { violations } = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"])
    .analyze();
  expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join(", ")}`)).toEqual([]);
}

for (const colorScheme of ["dark", "light"] as const)
  test(`projects stay open beside each other, each with its own work, ${colorScheme}`, async ({ page }) => {
    await page.addInitScript((theme) => localStorage.setItem("theme", theme), colorScheme);
    await start(page);
    await expect(tabs(page)).toHaveCount(0);
    await make(page, "Arm");
    await write(page, "It lifts a cup.");
    await another(page, "Lamp");
    await expect(page.locator("#panel-brief")).not.toContainText("It lifts a cup.");
    await write(page, "It shines.");
    await expect(page).toHaveTitle("Lamp · openform");
    await expect(tabs(page).getByRole("listitem")).toHaveText([/Arm/, /Lamp/]);
    // Of a project behind, only the tab is on the page.
    await expect(page.getByRole("region", { name: "Chat" })).toHaveCount(1);
    await accessible(page);
    await show(page, "Arm");
    await expect(page.locator("#panel-brief")).toContainText("It lifts a cup.");
    await expect(page).toHaveTitle("Arm · openform");
    // The place in the row does not change.
    await expect(tabs(page).getByRole("listitem")).toHaveText([/Arm/, /Lamp/]);
    await show(page, "Lamp");
    await expect(page.locator("#panel-brief")).toContainText("It shines.");
    expect(await sent(page, "close_project")).toEqual([]);
  });

test("Home leaves the projects open, and closing leads to the one beside it", async ({ page }) => {
  await start(page);
  await make(page, "Arm");
  await another(page, "Lamp");
  await page.getByRole("button", { name: "Home" }).press("Enter");
  await expect(page.getByRole("heading", { name: "What do you want to make?" })).toBeFocused();
  await expect(page).toHaveTitle("openform");
  await accessible(page);
  // By the list of commands as well.
  await page.keyboard.press("Control+k");
  await page.getByRole("combobox", { name: "Search commands" }).fill("Go to Arm");
  await page.keyboard.press("Enter");
  await onScreen(page, "Arm");
  // A project that is open already is shown, and not opened twice.
  await page.getByRole("button", { name: "Home" }).press("Enter");
  await page.getByRole("button", { name: /^Lamp/ }).last().click();
  await onScreen(page, "Lamp");
  await expect(tabs(page).getByRole("listitem")).toHaveCount(2);
  // One behind the other is closed without a look at it.
  await another(page, "Lid");
  await tabs(page).getByRole("button", { name: "Close Arm" }).press("Enter");
  await expect(tabs(page).getByRole("listitem")).toHaveText([/Lamp/, /Lid/]);
  await expect(title(page, "Lid")).toBeVisible();
  await page.getByRole("button", { name: "Close project" }).press("Enter");
  await onScreen(page, "Lamp");
  await page.getByRole("button", { name: "Close project" }).press("Enter");
  await expect(page.getByRole("heading", { name: "What do you want to make?" })).toBeFocused();
  const closed = (await sent(page, "close_project")).map((c) => (c.args as { project_id: string }).project_id);
  expect(closed).toEqual(["project-/work/Arm", "project-/work/Lid", "project-/work/Lamp"]);
});

test("an agent works in each of two projects, and the one that needs an answer says so", async ({ page }) => {
  await start(page);
  await make(page, "Arm");
  await work(page, "Arm", "Make the arm longer");
  await request(page).fill("And then the lid");
  await another(page, "Lamp");
  // Typed before there is a session that could keep it.
  await expect(request(page)).toHaveValue("");
  await request(page).fill("Not sent yet");
  await tell(page, "Arm", [asks("Arm")]);
  await expect(tabs(page).getByText("Needs you")).toBeVisible();
  await expect(page.getByText("Waiting for your answer")).toHaveCount(0);
  await accessible(page);
  await other(page, "Arm").press("Enter");
  // The question takes the keyboard, on the answer that does nothing.
  await expect(page.getByRole("button", { name: "Deny" }).first()).toBeFocused();
  // Its card is on screen, so no line above says the question a second time.
  await expect(page.getByRole("heading", { name: /^The agent asks/ })).toBeVisible();
  await expect(page.getByText("Waiting for your answer")).toHaveCount(0);
  await expect(tabs(page).getByText("Needs you")).toHaveCount(0);
  await expect(page.getByRole("region", { name: "Chat" })).toContainText("Make the arm longer");
  await expect(request(page)).toHaveValue("And then the lid");
  await show(page, "Lamp");
  await expect(request(page)).toHaveValue("Not sent yet");
  await work(page, "Lamp", "Make it brighter");
  await tell(page, "Arm", [["approval.closed", { approval_id: "ask-Arm", outcome: "refused" }]]);
  await expect(tabs(page).getByText("Needs you")).toHaveCount(0);
  await tell(page, "Lamp", [asks("Lamp")]);
  // Its card is on screen, so no line above says the question a second time.
  await expect(page.getByRole("heading", { name: /^The agent asks/ })).toBeVisible();
  await expect(page.getByText("Waiting for your answer")).toHaveCount(0);
  await show(page, "Arm");
  await expect(tabs(page).getByText("Needs you")).toBeVisible();
  await expect(page.getByRole("region", { name: "Chat" })).not.toContainText("Make it brighter");
});

test("a click in the preview of a project behind goes into its own chat, when the user is back in it", async ({
  page,
}) => {
  await start(page);
  await make(page, "Arm");
  await another(page, "Lamp");
  await request(page).fill("Of the lamp");
  await page.evaluate(() =>
    Object.assign(window, {
      openformPreview: {
        available: true,
        state: { state: "on", url: "http://127.0.0.1:5173/" },
        clicked_in: "project-/work/Arm",
        picked: { found: "source", file: "src/App.tsx", line: 12 },
      },
    }),
  );
  const reads = async () =>
    (await sent(page, "read_preview")).filter((s) => JSON.stringify(s).includes("/work/Arm")).length;
  const before = await reads();
  await expect.poll(reads, { timeout: 20_000 }).toBeGreaterThan(before + 1);
  await expect(request(page)).toHaveValue("Of the lamp");
  await other(page, "Arm").press("Enter");
  await expect(request(page)).toHaveValue("In `src/App.tsx`, line 12: ");
  await show(page, "Lamp");
  await expect(request(page)).toHaveValue("Of the lamp");
});

test("a project that cannot be closed comes on screen and says why", async ({ page }) => {
  await start(page);
  await make(page, "Arm");
  await another(page, "Lamp");
  await show(page, "Arm");
  await page.evaluate(() => Object.assign(window, { refuseChange: true }));
  await write(page, "It lifts a cup.");
  await show(page, "Lamp");
  await tabs(page).getByRole("button", { name: "Close Arm" }).press("Enter");
  await expect(title(page, "Arm")).toBeVisible();
  await expect(brief(page)).toHaveValue("It lifts a cup.");
  await expect(page.getByRole("alert").first()).toBeVisible();
  expect(await sent(page, "close_project")).toEqual([]);
});

test("many projects fit into the bar, also in a small window", async ({ page }) => {
  await start(page);
  await make(page, "Arm");
  for (const name of ["A lamp with a long name that goes on", "Lid", "Shelf", "A robot that waters the plants", "Box"])
    await another(page, name);
  for (const width of [1280, 640]) {
    await page.setViewportSize({ width, height: 700 });
    const inside = (name: string) =>
      page
        .getByRole("button", { name, exact: true })
        .evaluate((b) => b.getBoundingClientRect().right <= innerWidth && b.getBoundingClientRect().left >= 0);
    expect(await inside("Settings")).toBe(true);
    expect(await inside("New project")).toBe(true);
    // Those that do not fit are reached by the keyboard, which moves the row.
    for (const name of ["Arm", "Shelf"]) {
      await other(page, name).focus();
      await expect(other(page, name)).toBeInViewport({ ratio: 1 });
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await accessible(page);
  }
});

test("the window stays open for text of a project behind, which it shows", async ({ page }) => {
  await start(page);
  const close = () => page.evaluate(() => dispatchEvent(new Event("openform:closing")));
  const answers = async () => (await sent(page, "close_answer")).map((s) => (s.args as { close: boolean }).close);
  await make(page, "Arm");
  await page.evaluate(() => Object.assign(window, { refuseChange: true }));
  await write(page, "It lifts a cup.");
  await another(page, "Lamp");
  await close();
  await expect(title(page, "Arm")).toBeVisible();
  await expect(brief(page)).toHaveValue("It lifts a cup.");
  expect(await answers()).toEqual([false]);
  // The other one takes text again.
  await page.evaluate(() => Object.assign(window, { refuseChange: false }));
  await show(page, "Lamp");
  await edit(page).press("Enter");
  await expect(brief(page)).toBeEditable();
  await close();
  await expect.poll(answers).toEqual([false, true]);
});

test("commands and dropped files go to the project on screen", async ({ page }) => {
  await start(page);
  await make(page, "Arm");
  await another(page, "Lamp");
  await show(page, "Arm");
  await page.keyboard.press("Control+k");
  await page.getByRole("combobox", { name: "Search commands" }).fill("Show Parts");
  await page.keyboard.press("Enter");
  const parts = page.locator("#panel-parts");
  await expect(parts).toBeVisible();
  // The palette hands the keyboard over a frame later, and would take it from the press below.
  await expect(parts).toBeFocused();
  await page.evaluate(() => {
    const file = new File(["x"], "huge.step");
    Object.defineProperty(file, "size", { value: 51 * 2 ** 20 });
    const drop = new DragEvent("drop", { bubbles: true, cancelable: true });
    Object.defineProperty(drop, "dataTransfer", { value: { types: ["Files"], files: [file] } });
    document.body.dispatchEvent(drop);
  });
  await expect(parts).toContainText("huge.step could not be opened.");
  await show(page, "Lamp");
  // Each project has its own place among the views.
  await expect(page.getByRole("tab", { name: "Brief" })).toHaveAttribute("aria-selected", "true");
  await tab(page, "Parts");
  await expect(parts).toBeVisible();
  await expect(parts).not.toContainText("huge.step");
});

test("when a screen cannot be drawn, text of a project behind it can still be saved", async ({ page }) => {
  await start(page);
  await make(page, "Arm");
  await page.evaluate(() => Object.assign(window, { refuseChange: true }));
  await write(page, "It lifts a cup.");
  await another(page, "Lamp");
  await page.evaluate(() => {
    const manifest = { id: "project-/work/Lamp", name: "Lamp" };
    const value = { folder: "/work/Lamp", project: { manifest }, revisions: [], notices: [], access: {} };
    // Not what a core would say.
    const { fake } = window as unknown as { fake: { replies: unknown } };
    fake.replies = { open_project: [{ answer: "project", value }] };
  });
  await page.getByRole("menuitem", { name: "File" }).press("Enter");
  await page.getByRole("menuitem", { name: "Reload from the folder" }).press("Enter");
  const text = page.getByRole("textbox", { name: "This part of the brief of Arm is not saved:" });
  await expect(text).toHaveValue("It lifts a cup.");
  await expect(page.getByRole("button", { name: "Reload the window" })).toBeDisabled();
  await page.evaluate(() => Object.assign(window, { refuseChange: false }));
  await page.getByRole("button", { name: "Try saving" }).press("Enter");
  await expect(page.getByRole("button", { name: "Reload the window" })).toBeEnabled();
});

test("a 3D model that goes off screen lets go of its picture", async ({ page }) => {
  await start(page);
  await make(page, "Arm");
  await another(page, "Lamp");
  await tab(page, "3D model");
  const canvas = await page.locator("#panel-view3d canvas").elementHandle();
  const size = () => canvas?.evaluate((c) => [(c as HTMLCanvasElement).width, (c as HTMLCanvasElement).height]);
  expect((await size())?.every((n) => n > 1)).toBe(true);
  await show(page, "Arm");
  await expect.poll(size).toEqual([0, 0]);
});

test("the warning about an agent beside a running preview stays while another project is on screen", async ({
  page,
}) => {
  await page.addInitScript(() =>
    Object.assign(window, {
      openformPreview: { available: true, state: { state: "on", url: "http://127.0.0.1:5173/" } },
    }),
  );
  await start(page);
  await make(page, "Arm");
  await work(page, "Arm", "Change the button");
  const warning = page.getByText("An agent is working while the preview runs.");
  await notifications(page);
  await expect(warning).toHaveCount(1);
  await expect(warning).not.toContainText("In Arm");
  await another(page, "Lamp");
  await notifications(page);
  await expect(warning).toHaveCount(1);
  await expect(warning).toContainText("In Arm: ");
  await accessible(page);
  await page.getByRole("button", { name: "Stop the preview" }).press("Enter");
  await expect(warning).toHaveCount(0);
  expect((await sent(page, "stop_preview")).map((s) => s.args)).toEqual([{ project_id: "project-/work/Arm" }]);
});
