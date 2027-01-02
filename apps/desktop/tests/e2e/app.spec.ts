import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { type Core, fakeCore, type Switches, sent } from "./fake-core";
import { notifications, tab } from "./panel";

async function start(page: Page, core: Core = {}) {
  await fakeCore(page, core);
  await page.goto("/");
  await expect(page.locator("#status")).toContainText("is ready.");
}

async function create(page: Page) {
  await page.getByText("Name and folder").click();
  await page.getByLabel("Name").fill("Desk arm");
  await page.getByLabel("Folder for the new project", { exact: true }).fill("/work/desk-arm");
  await page.getByRole("button", { name: "Send message" }).press("Enter");
  await expect(page.getByRole("heading", { level: 1, name: "Desk arm" })).toBeFocused();
  await expect(page.getByRole("tab", { name: "Brief" })).toBeVisible();
}

const loaded = (page: Page, part: string) =>
  page.evaluate((part) => performance.getEntriesByType("resource").some((e) => e.name.includes(part)), part);

/** Runs a palette command with the keyboard only. */
async function command(page: Page, name: string) {
  await page.keyboard.press("Control+k");
  await page.getByRole("combobox", { name: "Search commands" }).fill(name);
  await expect(page.getByRole("option", { selected: true })).toContainText(name);
  await page.keyboard.press("Enter");
  await expect(page.getByRole("dialog")).toHaveCount(0);
}

async function accessible(page: Page) {
  // While a button fades in, its colours are too weak for the check.
  await page.evaluate(() =>
    Promise.all(
      document
        .getAnimations()
        .filter((a) => a.effect?.getComputedTiming().endTime !== Number.POSITIVE_INFINITY)
        .map((a) => a.finished.catch(() => undefined)),
    ),
  );
  const { violations } = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"])
    .analyze();
  expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join(", ")}`)).toEqual([]);
}

test("the first screen does not load the panels or the map", async ({ page }) => {
  await start(page);
  await expect(page.getByRole("heading", { level: 1 })).toContainText("What do you want to make?");
  expect(await loaded(page, "Workspace-")).toBe(false);
  expect(await loaded(page, "Team-")).toBe(false);
  // They are files of their own, so that the check above means something.
  await create(page);
  expect(await loaded(page, "Workspace-")).toBe(true);
});

test("a project is created by keyboard, and the brief saves itself", async ({ page }) => {
  await start(page);
  await create(page);
  await page.locator("#panel-brief").getByRole("button", { name: "Edit" }).press("Enter");
  const brief = page.getByRole("textbox", { name: "What the product is, in your words" });
  await brief.fill("A flag that lifts");
  await expect(page.getByText("Saved", { exact: true })).toBeVisible();
  const [change] = await sent(page, "change_project");
  expect((change?.args as { edits: { record: unknown }[] } | undefined)?.edits[0]?.record).toEqual({
    record: "brief",
    value: "A flag that lifts",
  });
});

test("a core that keeps no events shows nothing about agents", async ({ page }) => {
  await start(page);
  await create(page);
  // The Team tab holds the tasks, and nothing about who works.
  await page.getByRole("tab", { name: "Team" }).click();
  await expect(page.locator("#panel-tasks")).toContainText("Clear the lid");
  await expect(page.locator("#panel-agents")).not.toContainText("No agent has worked");
});

test("the agent map is drawn when shown, and leaves the page when hidden", async ({ page }) => {
  await start(page, { events: "all" });
  await create(page);
  await expect(page.getByRole("tab", { name: "Team", exact: true })).toBeVisible();
  await command(page, "Show Team");
  await expect(page.locator("#panel-agents")).toBeFocused();
  await page.getByRole("button", { name: "Map" }).press("Enter");
  await expect(page.locator(".react-flow")).toBeVisible();
  await command(page, "Show Brief");
  await expect(page.locator(".react-flow")).toHaveCount(0);
});

test("agents appear as their events arrive, without asking again", async ({ page }) => {
  await start(page, { events: "live" });
  await create(page);
  await command(page, "Show Team");
  await expect(page.getByText("No agent has worked on this project yet.")).toBeVisible();
  const asked = async () => (await sent(page, "read_events")).length;
  const before = await asked();
  expect(before).toBeGreaterThan(0);
  await page.evaluate(() => (window as unknown as { fake: Switches }).fake.happen());
  await expect(page.getByRole("button", { name: "Map" })).toBeVisible();
  await expect(page.getByText("No agent has worked on this project yet.")).toHaveCount(0);
  expect(await asked()).toBe(before);
});

test("the palette moves focus to the panel it shows, and hands it back when dismissed", async ({ page }) => {
  await start(page);
  await create(page);
  await command(page, "Show Requirements");
  await expect(page.locator("#panel-requirements")).toBeFocused();
  // The panel itself, not the first control in it.
  await command(page, "Show Brief");
  // The dialog hands focus on a moment after it has gone, so look once it has settled.
  await page.waitForTimeout(600);
  await expect(page.locator("#panel-brief")).toBeFocused();
  await command(page, "Show Materials");
  await expect(page.locator("#panel-materials")).toBeFocused();

  // The last menu is still closing for a moment, and holds the rest of the page until it has.
  await expect(page.getByRole("dialog")).toHaveCount(0);
  const commands = page.getByRole("button", { name: /Search or do anything/ });
  await commands.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(commands).toBeFocused();
});

test("a read-only project says why, and cannot be typed in", async ({ page }) => {
  await start(page, { readOnly: { reason: "unfinished", file: "parts.toml", why: "a save stopped half way" } });
  await create(page);
  await expect(page.getByText("Read only").first()).toBeVisible();
  await notifications(page);
  await expect(page.getByText("parts.toml")).toBeVisible();
  await expect(page.getByRole("textbox", { name: "What the product is, in your words" })).toHaveCount(0);
  await expect(page.locator("#panel-brief").getByRole("button", { name: "Edit" })).toHaveCount(0);
  expect(await sent(page, "change_project")).toEqual([]);
});

for (const theme of ["dark", "light"] as const) {
  test(`every screen passes the automated WCAG 2.2 AA rules in the ${theme} theme`, async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await start(page, { events: "all" });
    await command(page, `Use ${theme} theme`);
    await expect(page.locator("html")).toHaveClass(theme === "dark" ? /dark/ : /^((?!dark).)*$/);
    await accessible(page);
    await create(page);
    await accessible(page);
    await command(page, "Show Team");
    await page.getByRole("button", { name: "Map" }).press("Enter");
    await expect(page.locator(".react-flow")).toBeVisible();
    await accessible(page);
    await page.getByRole("button", { name: "List" }).press("Enter");
    await accessible(page);
    await page.keyboard.press("Control+k");
    await expect(page.getByRole("dialog")).toBeVisible();
    await accessible(page);
  });
}

test("the settings page passes the automated rules", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await start(page);
  await page.getByRole("button", { name: "Settings" }).press("Enter");
  await expect(page.getByRole("region", { name: "Settings" })).toBeVisible();
  for (const part of ["AI connections", "Appearance", "About"]) {
    await page.getByRole("tab", { name: part }).click();
    await accessible(page);
  }
});

test("the licence texts of what openform ships can be read in settings", async ({ page }) => {
  await start(page);
  await page.getByRole("button", { name: "Settings" }).press("Enter");
  await page.getByRole("tab", { name: "About" }).press("Enter");
  await page.getByRole("button", { name: "Licences" }).press("Enter");
  const texts = page.getByRole("dialog", { name: "Licences" }).locator("pre");
  await expect(texts).toContainText(/react \d+\.\d+\.\d+ \(MIT\)/);
  await expect(texts).toContainText("tailwindcss");
  await accessible(page);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("button", { name: "Licences" })).toBeFocused();
});

test("a narrow panel gets the list of agents, and the map is one press away", async ({ page }) => {
  // Narrow enough that the product view takes the list and not the map.
  await page.setViewportSize({ width: 1000, height: 700 });
  await start(page, { events: "all" });
  await create(page);
  await command(page, "Show Team");
  await expect(page.getByRole("region", { name: "Agent list" })).toBeVisible();
  await expect(page.locator(".react-flow")).toHaveCount(0);
  await page.getByRole("button", { name: "Map" }).press("Enter");
  await expect(page.locator(".react-flow")).toBeVisible();
});

test("the brief is read as a page, and Edit opens the words", async ({ page }) => {
  await start(page, { example: true });
  await create(page);
  const brief = page.locator("#panel-brief");
  await expect(brief.getByRole("heading", { name: "What it must do" })).toBeVisible();
  await expect(brief.locator("em")).toHaveText("moves");
  await expect(brief.getByRole("textbox")).toHaveCount(0);
  await expect(brief.getByLabel("New requirement")).toHaveCount(0);
  await accessible(page);
  await brief.getByRole("button", { name: "Edit" }).press("Enter");
  await expect(brief.getByRole("textbox", { name: "What the product is, in your words" })).toHaveValue(/\*moves\*/);
  await expect(brief.getByLabel("New requirement")).toBeVisible();
  await brief.getByRole("button", { name: "Done" }).press("Enter");
  await expect(brief.getByRole("textbox")).toHaveCount(0);
});

test("settings opened from the palette keeps focus, so Enter does nothing behind it", async ({ page }) => {
  await start(page);
  await create(page);
  await page.getByRole("button", { name: "Close project" }).focus();
  await page.keyboard.press("Control+k");
  await page.getByRole("combobox", { name: "Search commands" }).fill("Settings");
  await page.keyboard.press("Enter");
  const settings = page.getByRole("region", { name: "Settings" });
  await expect(settings.getByRole("button", { name: "Back to app" })).toBeFocused();
  await page.waitForTimeout(600);
  await expect(settings.getByRole("button", { name: "Back to app" })).toBeFocused();
  expect(await sent(page, "close_project")).toEqual([]);
});

test("after a project closes, focus is on the first screen's heading", async ({ page }) => {
  await start(page);
  await create(page);
  await page.getByRole("button", { name: "Close project" }).press("Enter");
  await expect(page.getByRole("heading", { level: 1 })).toBeFocused();
});

test("storage that refuses does not blank the app", async ({ page }) => {
  await page.addInitScript(() => {
    for (const what of ["getItem", "setItem", "removeItem"] as const)
      Storage.prototype[what] = () => {
        throw new DOMException("refused", "QuotaExceededError");
      };
  });
  await start(page);
  await create(page);
  await command(page, "Use light theme");
  await command(page, "Reset the layout");
  await expect(page.getByRole("tab", { name: "Brief" })).toBeVisible();
});

test("a read-only reason from a newer core still says something", async ({ page }) => {
  await start(page, { readOnly: { reason: "something_new" } as never });
  await create(page);
  await notifications(page);
  await expect(page.getByText("for a reason this screen does not know")).toBeVisible();
});

test("in a very small window the panels keep their room and settings can be reached", async ({ page }) => {
  // The smallest window at 200% zoom.
  await page.setViewportSize({ width: 360, height: 240 });
  await start(page);
  await create(page);
  const panel = await page.locator("#panel-brief").boundingBox();
  expect(panel?.height ?? 0).toBeGreaterThan(60);
  await page.getByRole("button", { name: "Settings" }).press("Enter");
  await page.getByRole("tab", { name: "Appearance" }).press("Enter");
  const reset = page.getByRole("button", { name: "Reset the layout" });
  await reset.focus();
  await expect(reset).toBeInViewport();
});

test("no divider draws over Settings, and a narrow agent list is not cut off", async ({ page }) => {
  await page.setViewportSize({ width: 1000, height: 700 });
  await start(page, { events: "all" });
  await create(page);
  await command(page, "Show Team");
  const list = page.getByRole("region", { name: "Agent list" });
  await expect(list).toBeVisible();
  expect(await list.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  const divider = page.getByRole("separator", { name: "Width of the chat" });
  const at = (await divider.boundingBox()) as { x: number; y: number; width: number; height: number };
  await page.getByRole("button", { name: "Settings" }).press("Enter");
  await expect(page.getByRole("region", { name: "Settings" })).toBeVisible();
  // Down the whole of the divider, what is on top is the window over it, never the divider.
  const over = await page.evaluate(
    ({ x, top, height }) =>
      [0.02, 0.25, 0.5, 0.75, 0.98].filter((part) =>
        document.elementFromPoint(x, top + height * part)?.closest('[role="separator"]'),
      ),
    { x: at.x + at.width / 2, top: at.y, height: at.height },
  );
  expect(over).toEqual([]);
});

test("the chat stands beside the views of the product, and its width is remembered", async ({ page }) => {
  await start(page);
  await create(page);
  await expect(page.getByRole("tab")).toHaveText([
    "Brief",
    "3D model",
    "Circuit",
    "Code and files",
    "Build",
    "Brand",
    "Tests",
    "Team",
  ]);
  const chat = page.getByRole("region", { name: "Chat" });
  // There is no agent to talk to, and it says so.
  await expect(chat).toContainText("Agents do not run in this version.");
  await expect(chat.getByRole("textbox")).toHaveCount(0);
  const divider = page.getByRole("separator", { name: "Width of the chat" });
  await divider.press("ArrowRight");
  await expect(divider).toHaveAttribute("aria-valuenow", "32");
  await page.getByRole("button", { name: "Close project" }).click();
  await page.getByText("Name and folder").click();
  await page.getByLabel("Name").fill("Desk arm");
  await page.getByLabel("Folder for the new project", { exact: true }).fill("/work/desk-arm");
  await page.getByRole("button", { name: "Send message" }).click();
  await expect(divider).toHaveAttribute("aria-valuenow", "32");
  await accessible(page);
});

test("what the user says they want becomes the project's name and brief", async ({ page }) => {
  await start(page);
  const idea = page.getByRole("textbox", { name: "What do you want to make?" });
  await idea.fill("A desk arm that lifts the lid of a box");
  await expect(page.getByText("Saves to /home/me/openform/desk-arm")).toBeVisible();
  await idea.press("Enter");
  await expect(page.getByRole("tab", { name: "Brief" })).toBeVisible();
  await expect.poll(async () => (await sent(page, "change_project")).length).toBe(1);
  const [create] = await sent(page, "create_project");
  expect(create?.args).toEqual({
    folder: "/home/me/openform/desk-arm",
    name: "Desk arm",
  });
  await expect(page.getByRole("region", { name: "Chat" })).toContainText("A desk arm that lifts the lid of a box");
});

test("the example opens with one click, as a copy in the folder for projects", async ({ page }) => {
  // The last project was left in its Team view.
  await page.addInitScript(() => localStorage.setItem("openform.tab", "agents"));
  // Without the drawings' show, which is filmed and not timed here.
  await page.emulateMedia({ reducedMotion: "reduce" });
  // The draw is by chance: the first of them here.
  await page.addInitScript(() => {
    Math.random = () => 0;
  });
  await start(page, { example: true });
  await accessible(page);
  await page.getByRole("button", { name: "Surprise me" }).click();
  // As long as the journey waits: the project's drawings are slow without a graphics card.
  await expect(page.getByRole("tab", { name: "3D model" })).toHaveAttribute("aria-selected", "true", {
    timeout: 30_000,
  });
  expect(await sent(page, "create_example")).toEqual([
    { command: "create_example", args: { parent: "/home/me/openform", example: "robot-arm" } },
  ]);
  expect(await sent(page, "create_project")).toEqual([]);
  // Whoever has work of their own sees that first.
  await page.getByRole("button", { name: "Close project" }).click();
  await expect(page.getByRole("heading", { level: 2 })).toHaveText(["Recent projects"]);
  await expect(page.getByRole("button", { name: /Example robot arm/ })).toBeVisible();
  await accessible(page);
});

test("the example goes where the user says when no folder for projects is known", async ({ page }) => {
  // Without the drawings' show, which is filmed and not timed here.
  await page.emulateMedia({ reducedMotion: "reduce" });
  await start(page, { example: true, noPlace: true });
  await page.getByRole("button", { name: "Surprise me" }).press("Enter");
  // As long as the journey waits: the project's drawings are slow without a graphics card.
  await expect(page.getByRole("tab", { name: "3D model" })).toBeVisible({ timeout: 30_000 });
  expect((await sent(page, "create_example")).map((c) => c.args)).toMatchObject([{ parent: "/work/chosen" }]);
});

test("a quick press on the example waits for the folder for projects, and asks for none", async ({ page }) => {
  // Without the drawings' show, which is filmed and not timed here.
  await page.emulateMedia({ reducedMotion: "reduce" });
  await start(page, { example: true, noPlace: "late" });
  await page.getByRole("button", { name: "Surprise me" }).press("Enter");
  // As long as the journey waits: the project's drawings are slow without a graphics card.
  await expect(page.getByRole("tab", { name: "3D model" })).toBeVisible({ timeout: 60_000 });
  expect((await sent(page, "create_example")).map((c) => c.args)).toMatchObject([{ parent: "/home/me/openform" }]);
});

test("a row does not move under the pointer when an agent begins to wait", async ({ page }) => {
  // Narrow enough that the product view takes the list and not the map.
  await page.setViewportSize({ width: 1000, height: 700 });
  await start(page, { events: "live" });
  await create(page);
  await command(page, "Show Team");
  let sequence = 0;
  const tell = (agent: string, kind: string, payload: object) =>
    page.evaluate(
      ({ agent, kind, payload, sequence }) => {
        const w = window as unknown as {
          fake: { tell: (batch: unknown) => void };
          sent: { command: string; args?: { stream?: { project_id: string } } }[];
        };
        const project = w.sent.find((s) => s.command === "read_events" && s.args?.stream?.project_id)?.args?.stream
          ?.project_id;
        const event = { event_id: `ev-${sequence}`, sequence, timestamp: new Date().toISOString(), source: "test" };
        const ids = {
          schema_version: 1,
          project_id: project,
          session_id: "ses-1",
          turn_id: "t1",
          run_id: "run-1",
          agent_id: agent,
        };
        const stream = { stream: "project", project_id: project };
        w.fake.tell({ stream, events: [{ ...event, ...ids, kind, payload }], previews: [], head: sequence });
      },
      { agent, kind, payload, sequence: ++sequence },
    );
  for (const name of ["Ann", "Bo"]) {
    await tell(name, "agent.joined", { name, discipline: "firmware", tier: "discipline", provider: "Codex" });
  }
  const list = page.getByRole("region", { name: "Agent list" });
  const rows = list.locator("tbody tr");
  await expect(rows).toContainText(["Ann", "Bo"]);
  await list.getByRole("button", { name: /Ann/ }).hover();
  await tell("Bo", "approval.requested", {
    approval_id: "q",
    asked_by: "agent",
    title: "Run it?",
    details: { reason: "It costs money", raw: null },
    choices: ["refuse"],
  });
  await expect(list.getByRole("status")).toHaveText("1 waits for you");
  await expect(rows).toContainText(["Ann", "Bo"]);
  // Two who join while it is held keep their places too, when the second then waits.
  for (const name of ["Cy", "Di"]) {
    await tell(name, "agent.joined", { name, discipline: "firmware", tier: "discipline", provider: "Codex" });
  }
  await expect(rows).toContainText(["Ann", "Bo", "Cy", "Di"]);
  await tell("Di", "approval.requested", {
    approval_id: "r",
    asked_by: "agent",
    title: "Run that?",
    details: { reason: "It costs money", raw: null },
    choices: ["refuse"],
  });
  await expect(list.getByRole("status")).toHaveText("2 wait for you");
  await expect(rows).toContainText(["Ann", "Bo", "Cy", "Di"]);
  await page.mouse.move(0, 0);
  await expect(rows).toContainText(["Bo", "Di", "Ann", "Cy"]);
});

test("an empty panel offers the way to the Brief", async ({ page }) => {
  await start(page, { events: "live" });
  await create(page);
  await command(page, "Show Team");
  // The panel takes the keyboard a frame or two later, and would take it from the button.
  await expect(page.locator("#panel-agents")).toBeFocused();
  await page.locator("#panel-agents").getByRole("button", { name: "Go to the Brief" }).press("Enter");
  await expect(page.locator("#panel-brief")).toBeFocused();
});

test("a new project gets a folder of its own, named after it, and it can be changed", async ({ page }) => {
  await fakeCore(page);
  await page.goto("/");
  const folder = page.getByLabel("Folder for the new project", { exact: true });
  await page.getByText("Name and folder").click();
  await page.getByLabel("Name").fill("Desk arm: 2");
  await expect(folder).toHaveValue("/home/me/openform/desk-arm-2");
  // Names that Windows keeps for itself get a word in front.
  await page.getByLabel("Name").fill("AUX");
  await expect(folder).toHaveValue("/home/me/openform/project-aux");
  await page.getByLabel("Name").fill("Desk arm: 2");
  await page.getByRole("button", { name: "Choose a folder: Folder for the new project" }).click();
  await expect(folder).toHaveValue("/work/chosen/desk-arm-2");
  // Emptied, it stays empty until the name changes, and typing starts afresh.
  await folder.fill("");
  await expect(folder).toHaveValue("");
  await page.getByLabel("Name").fill("Desk arm 3");
  await expect(folder).toHaveValue("/work/chosen/desk-arm-3");
  await folder.fill("");
  await folder.pressSequentially("/elsewhere/arm");
  await page.getByLabel("Name").fill("Lamp");
  await expect(folder).toHaveValue("/elsewhere/arm");
  await page.getByRole("button", { name: "Send message" }).click();
  const [create] = await sent(page, "create_project");
  expect(JSON.stringify(create?.args)).toContain("/elsewhere/arm");
});

test("an idea in the start box is kept until a project is made from it", async ({ page }) => {
  await fakeCore(page);
  await page.goto("/");
  const idea = page.getByRole("textbox", { name: "What do you want to make?" });
  await idea.fill("A desk arm");
  await page.reload();
  await expect(idea).toHaveValue("A desk arm");
  await idea.press("Enter");
  await expect(page.getByRole("tab", { name: "Brief" })).toBeVisible();
  await expect.poll(() => page.evaluate(() => localStorage.getItem("openform.idea"))).toBeNull();
});

test("a narrow window has the chat after the product, and a reset gives the chat its width back", async ({ page }) => {
  await fakeCore(page);
  await page.goto("/");
  await create(page);
  const chatFirst = () =>
    page.evaluate(() => {
      const chat = document.getElementById("panel-session");
      const tab = document.querySelector('[role="tab"]');
      return Boolean(chat && tab && chat.compareDocumentPosition(tab) & Node.DOCUMENT_POSITION_FOLLOWING);
    });
  const width = page.getByRole("separator", { name: "Width of the chat" });
  await width.press("ArrowRight");
  await expect(width).toHaveAttribute("aria-valuenow", "32");
  await page.getByRole("button", { name: "Settings" }).click();
  await page.getByRole("tab", { name: "Appearance" }).click();
  await page.getByRole("button", { name: "Reset the layout" }).click();
  await page.keyboard.press("Escape");
  await expect(width).toHaveAttribute("aria-valuenow", "30");
  expect(await chatFirst()).toBe(true);
  await page.setViewportSize({ width: 560, height: 800 });
  await expect.poll(chatFirst).toBe(false);
});

test("on the start screen, Home and New project lead to the box", async ({ page }) => {
  await start(page);
  const box = page.getByRole("textbox", { name: "What do you want to make?" });
  for (const name of ["Home", "New project"]) {
    await page.getByRole("button", { name: "Settings" }).focus();
    await page.getByRole("button", { name, exact: true }).press("Enter");
    await expect(box).toBeFocused();
  }
});

test("the tab that was open last is open again", async ({ page }) => {
  await start(page);
  await create(page);
  await tab(page, "Team");
  await page.getByRole("button", { name: "Close project" }).click();
  await page.reload();
  await create(page);
  await expect(page.getByRole("tab", { name: "Team" })).toHaveAttribute("aria-selected", "true");
});

test("a view can fill the window, and the chat comes back with what was in it", async ({ page }) => {
  await start(page);
  await create(page);
  const chat = page.getByRole("region", { name: "Chat" });
  const panel = page.getByRole("tabpanel").first();
  const before = (await panel.boundingBox())?.width ?? 0;
  await page.getByRole("button", { name: "Fill the window" }).press("Enter");
  await expect(chat).toBeHidden();
  expect((await panel.boundingBox())?.width ?? 0).toBeGreaterThan(before);
  await accessible(page);
  await page.getByRole("button", { name: "Show the chat" }).press("Enter");
  await expect(chat).toBeVisible();
});
