import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { BRIEF_EXAMPLE, BRIEFING, CIRCUIT_EXAMPLE, DESIGN_EXAMPLE, QUESTIONS_EXAMPLE } from "../../src/guide/briefing";
import { start } from "./chat";
import { type Core, fakeCore, sent } from "./fake-core";
import { tab } from "./panel";

async function open(page: Page, core: Core = {}, agent = true) {
  const problems: string[] = [];
  page.on("console", (m) => {
    if (m.type() === "error") problems.push(m.text());
  });
  page.on("pageerror", (e) => problems.push(e.message));
  // A core that keeps events, with none yet: each test makes up its own.
  await fakeCore(page, { events: "live", ...core });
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

/** Sends events of the open project, numbered on from the last ones. */
async function events(page: Page, list: [string, object, object?][], previews: object[] = []) {
  await page.evaluate(
    ({ list, previews }) => {
      const w = window as unknown as {
        fake: { tell: (batch: unknown) => void };
        head?: number;
        sent: { command: string; args?: { stream?: { project_id: string } } }[];
      };
      const project = w.sent.find((s) => s.command === "read_events" && s.args?.stream?.project_id)?.args?.stream
        ?.project_id;
      const batch = list.map(([kind, payload, ids]) => {
        w.head = (w.head ?? 0) + 1;
        return {
          event_id: `ev-${w.head}`,
          sequence: w.head,
          timestamp: "2026-01-01T00:00:00Z",
          source: "test",
          schema_version: 1,
          project_id: project,
          session_id: "ses-1",
          turn_id: "turn-1",
          ...ids,
          kind,
          payload,
        };
      });
      w.fake.tell({
        stream: { stream: "project", project_id: project },
        events: batch,
        previews,
        head: w.head ?? 0,
      });
    },
    { list, previews },
  );
}

async function accessible(page: Page) {
  const { violations } = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"])
    .analyze();
  expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join(", ")}`)).toEqual([]);
}

const reply = (turn: string, text: string) =>
  [
    ["reply.text", { block: "b1", first_piece: 0, last_piece: 0, text }, { turn_id: turn }],
    ["turn.ended", { outcome: "completed", interrupted: false }, { turn_id: turn }],
  ] as [string, object, object][];

const turn = (id: string, prompt: string) =>
  ["turn.started", { prompt, asked_by: { who: "user" } }, { turn_id: id }] as [string, object, object];

const prompts = async (page: Page) =>
  (await sent(page, "prompt")).map((s) => (s.args as unknown as { text: string }).text);

test("questions one at a time, then a first design that one press adds and one takes out", async ({ page }) => {
  const problems = await open(page);
  const chat = page.getByRole("region", { name: "Chat" });
  await expect(chat).toContainText("What do you want to change?");
  await start(page);
  await events(page, [["session.ready", { provider: "opencode", resumed: false }, { turn_id: undefined }]]);
  const box = page.getByRole("textbox", { name: "Request" });
  await box.fill("A macropad for my Windows computer");
  await page.getByRole("button", { name: "Send" }).press("Enter");
  const first = (await prompts(page))[0] as string;
  expect(first).toContain(BRIEFING);
  expect(first.endsWith("\n\nA macropad for my Windows computer")).toBe(true);
  await events(page, [turn("t1", first), ...reply("t1", `${BRIEF_EXAMPLE}\n\n${QUESTIONS_EXAMPLE}`)]);
  // The user sees their own words, and can read what else was sent.
  await expect(chat).toContainText("Asked: A macropad for my Windows computer");
  await chat.getByText("openform also told the agent how to help").press("Enter");
  await expect(chat).toContainText("You are working inside openform");
  await chat.getByText("openform also told the agent how to help").press("Enter");

  // The first reply holds the brief and the questions, and both are cards.
  await expect(chat).toContainText("Question 1 of 2");
  await expect(chat.getByRole("button", { name: /brief/i }).first()).toBeVisible();
  await expect(chat.getByRole("list", { name: "Requests and replies" }).getByText('"id":"keys"')).toBeHidden();
  await chat.getByRole("button", { name: "9 (suggested)" }).press("Enter");
  await chat.getByRole("button", { name: "Back" }).press("Enter");
  await chat.getByRole("button", { name: "12" }).press("Enter");
  await accessible(page);
  await chat.getByRole("button", { name: "I don't know, choose for me" }).press("Enter");
  await chat.getByRole("button", { name: "Send my answers" }).press("Enter");
  const second = (await prompts(page))[1] as string;
  expect(second).toBe("My answers:\n- How many keys? 12\n- Do you want a knob to turn? I don't know, choose for me");

  await events(page, [turn("t2", second), ...reply("t2", `Here it is.\n${DESIGN_EXAMPLE}`)]);
  await expect(chat).toContainText("Nothing is added yet");
  await expect(chat).toContainText("4 of ESP32-S3 board to 1 of Key switch");
  await expect(chat).toContainText("Key switch is fixed to Case");
  await expect(chat).toContainText("openform knows it, with its pins, figures and shape: Cherry MX Red");
  await chat.getByRole("checkbox", { name: "Key switch" }).press("Space");
  await expect(chat).toContainText("3 parts, 2 shapes, 2 wires");
  await chat.getByRole("checkbox", { name: "Key switch" }).press("Space");
  await accessible(page);
  expect(await sent(page, "change_project")).toEqual([]);
  await page.screenshot({ path: "test-results/guide-plan.png" });
  // Off until the CAD engine is there.
  const add = chat.getByRole("button", { name: "Add to my project" });
  await expect(add).toBeEnabled();
  // Whatever goes wrong inside, it says so and can be pressed again.
  await page.evaluate(() => {
    const real = crypto.randomUUID.bind(crypto);
    crypto.randomUUID = () => {
      crypto.randomUUID = real;
      throw new Error("There is no number left.");
    };
  });
  await add.press("Enter");
  await expect(chat).toContainText("openform could not add this plan: There is no number left.");
  await expect(chat).toContainText("Nothing was added.");
  await expect(add).toBeEnabled();
  expect(await sent(page, "change_project")).toEqual([]);
  await add.press("Enter");
  await expect(chat).toContainText("Added to your project.");
  await expect(chat.getByRole("button", { name: "Take it all out again" })).toBeEnabled({ timeout: 30_000 });
  expect((await sent(page, "change_project")).length).toBeGreaterThan(0);
  // The example's case is built by the real CAD engine, and saved with its part.
  await expect.poll(async () => (await sent(page, "save_result")).length, { timeout: 30_000 }).toBeGreaterThan(1);
  await expect(chat.getByRole("button", { name: "Take it all out again" })).toBeEnabled();
  await chat.getByRole("button", { name: "Look at the shape" }).press("Enter");
  await expect(page.getByRole("tab", { name: "Model", exact: true })).toHaveAttribute("aria-selected", "true");
  await page.waitForTimeout(1500);
  await page.screenshot({ path: "test-results/guide-added.png" });
  await accessible(page);
  // The same plan handed over again adds nothing, and says so.
  await events(page, [turn("t3", "Again"), ...reply("t3", DESIGN_EXAMPLE)]);
  const newest = chat.getByRole("button", { name: "Add to my project" });
  await expect(newest).toBeDisabled();
  await expect(chat).toContainText("All of this is in your project already.");
  const another = chat.getByRole("checkbox", { name: /^Key switch/ });
  await expect(another).not.toBeChecked();
  await another.press("Space");
  await expect(newest).toBeEnabled();
  await another.press("Space");
  await expect(newest).toBeDisabled();
  await accessible(page);
  await chat.getByRole("button", { name: "Take it all out again" }).press("Enter");
  await expect(chat.getByRole("button", { name: "Add to my project" }).first()).toBeEnabled();
  await expect(chat.getByRole("alert")).toHaveCount(0);
  await tab(page, "Parts");
  await expect(page.getByRole("tabpanel", { name: "Parts" })).not.toContainText("Key switch");
  expect(problems).toEqual([]);
});

test("taking a plan out asks again about what is changed after the question", async ({ page }) => {
  const problems = await open(page);
  await start(page);
  await events(page, [["session.ready", { provider: "opencode", resumed: false }, { turn_id: undefined }]]);
  await events(page, [turn("t1", "Keys"), ...reply("t1", DESIGN_EXAMPLE)]);
  const chat = page.getByRole("region", { name: "Chat" });
  await chat.getByRole("button", { name: "Add to my project" }).click();
  const out = chat.getByRole("button", { name: "Take it all out again" });
  await expect(out).toBeEnabled({ timeout: 30_000 });
  await tab(page, "Wiring");
  const joined = page.getByRole("region", { name: "What is joined" });
  const colour = async (wire: RegExp, to: string) => {
    const row = page.getByRole("listitem", { name: wire });
    await joined.getByRole("button", { name: wire }).click();
    await row.getByLabel("Colour").selectOption(to);
    await expect(row.getByLabel("Colour")).toHaveValue(to.toLowerCase());
  };
  await colour(/Key switch 1/, "White");
  const changes = (await sent(page, "change_project")).length;
  await out.click();
  const asks = chat.getByRole("alert");
  await expect(asks.getByRole("listitem")).toHaveCount(1);
  await expect(asks).toContainText("Key switch 1");
  await expect(out).toBeDisabled();
  await asks.getByRole("button", { name: "Keep it" }).click();
  await expect(asks).toHaveCount(0);
  expect((await sent(page, "change_project")).length).toBe(changes);

  // A yes is for what was on screen.
  await out.click();
  await expect(asks.getByRole("listitem")).toHaveCount(1);
  await colour(/Key switch 2/, "Black");
  await asks.getByRole("button", { name: "Take it out anyway" }).click();
  await expect(asks.getByRole("listitem")).toHaveCount(2);
  await expect(asks).toContainText("Key switch 2");
  expect((await sent(page, "change_project")).length).toBe(changes + 1);
  await accessible(page);
  await asks.getByRole("button", { name: "Take it out anyway" }).click();
  await expect(asks).toHaveCount(0);
  await expect(chat.getByRole("button", { name: "Add to my project" })).toBeEnabled();
  expect((await sent(page, "change_project")).length).toBeGreaterThan(changes + 1);
  expect(problems).toEqual([]);
});

test("wiring as a script: what would change is shown, added by one press, and taken back", async ({ page }) => {
  const problems = await open(page, { example: true });
  await start(page);
  await events(page, [["session.ready", { provider: "opencode", resumed: false }, { turn_id: undefined }]]);
  await events(page, [turn("t1", "Three lights"), ...reply("t1", `Here it is.\n${CIRCUIT_EXAMPLE}`)]);
  const card = page.getByRole("region", { name: "Wiring from the agent" });
  await expect(card).toContainText("Three lights, each with a resistor of its own.");
  await card.getByText("The script for it").press("Enter");
  await expect(card.getByText("from skidl import")).toBeVisible();
  await accessible(page);
  await card.getByText("The script for it").press("Enter");
  await card.getByRole("button", { name: "See what it would change" }).press("Enter");
  await expect(card).toContainText("6 new pieces", { timeout: 40_000 });
  await expect(card).toContainText("9 new wires");
  expect(await sent(page, "change_project")).toEqual([]);
  await accessible(page);
  await page.screenshot({ path: "test-results/guide-circuit.png" });
  await card.getByRole("button", { name: "Add to my project" }).press("Enter");
  await expect(card).toContainText("The wiring was changed.");
  await expect(card.getByRole("button", { name: "See what it would change" })).toHaveCount(0);
  await card.getByRole("button", { name: "Look at the wiring" }).press("Enter");
  await expect(page.locator("#panel-wiring")).toContainText("R3");
  await card.getByRole("button", { name: "Undo" }).press("Enter");
  await expect(page.locator("#panel-wiring")).not.toContainText("R3");
  expect(problems).toEqual([]);
});

test("a script that does not work goes back to the agent with one press", async ({ page }) => {
  await open(page, { example: true });
  await start(page);
  await events(page, [["session.ready", { provider: "opencode", resumed: false }, { turn_id: undefined }]]);
  const code = 'from skidl import *\nuno = Part("project", "Mega")';
  const block = `\`\`\`openform\n${JSON.stringify({ kind: "circuit", summary: "A light.", code })}\n\`\`\``;
  await events(page, [turn("t1", "A light"), ...reply("t1", block)]);
  const card = page.getByRole("region", { name: "Wiring from the agent" });
  await card.getByRole("button", { name: "See what it would change" }).press("Enter");
  await expect(card.getByRole("alert")).toContainText("error in line 2", { timeout: 40_000 });
  await card.getByRole("button", { name: "Ask it to repair the script" }).press("Enter");
  await expect.poll(async () => (await prompts(page)).at(-1)).toContain("error in line 2");
});

test("a plan stays on screen while its turn ends, so that a press on it is not lost", async ({ page }) => {
  await open(page);
  await start(page);
  await events(page, [["session.ready", { provider: "opencode", resumed: false }, { turn_id: undefined }]]);
  const text = `Here it is.\n${DESIGN_EXAMPLE}`;
  const streamed = { session_id: "ses-1", turn_id: "t1", of: "reply", block: "b1", piece: 0, text };
  await events(page, [turn("t1", "Hi")], [streamed]);
  await expect(page.getByRole("region", { name: "Chat" })).toContainText("Nothing is added yet");
  await page.evaluate(() => {
    const card = [...document.querySelectorAll("button")].find((b) => b.textContent === "Add to my project");
    const seen = Object.assign(window, { gone: false });
    new MutationObserver(() => {
      if (!card?.isConnected) seen.gone = true;
    }).observe(document.body, { childList: true, subtree: true });
  });
  await events(page, reply("t1", text));
  await expect(page.getByRole("region", { name: "Chat" })).toContainText("The plan is above.");
  expect(await page.evaluate(() => (window as unknown as { gone: boolean }).gone)).toBe(false);
});

test("a plan that cannot be read says so in one line, and one press asks for it again", async ({ page }) => {
  await open(page);
  await start(page);
  await events(page, [["session.ready", { provider: "opencode", resumed: false }, { turn_id: undefined }]]);
  await events(page, [turn("t1", "Hi"), ...reply("t1", '```openform\n{"kind":"design"}\n```')]);
  const chat = page.getByRole("region", { name: "Chat" });
  await expect(chat).toContainText("openform could not read this proposal.");
  await expect(chat.getByText('{"kind":"design"}')).toBeHidden();
  await expect(chat.getByRole("button", { name: "Add to my project" })).toHaveCount(0);
  // A button's words fade in, and are only to be read once they are there.
  await expect
    .poll(() =>
      page.evaluate(() =>
        [...document.querySelectorAll(".truncate.col-start-1.row-start-1")].every(
          (words) => getComputedStyle(words).opacity === "1",
        ),
      ),
    )
    .toBe(true);
  await accessible(page);
  await chat.getByRole("button", { name: "Ask it to write it again" }).press("Enter");
  expect((await prompts(page)).at(-1)).toContain("parts: must be a list");
});

test("a shape that cannot be made stays said, also when a later one works", async ({ page }) => {
  await open(page);
  await start(page);
  const design = {
    kind: "design",
    summary: "Two shapes.",
    requirements: [{ text: "Holds keys.", priority: "must" }],
    parts: [
      { id: "bad", name: "Lid plate", shape: "function main(cad) { return cad.nothing(); }" },
      { id: "good", name: "Base plate", shape: "function main(cad) { return cad.makeBaseBox(10, 10, 2); }" },
    ],
  };
  await events(page, [turn("t1", "Hi"), ...reply("t1", `\`\`\`openform\r\n${JSON.stringify(design)}\r\n\`\`\``)]);
  const chat = page.getByRole("region", { name: "Chat" });
  // Off until the CAD engine is there.
  await expect(chat.getByRole("button", { name: "Add to my project" })).toBeEnabled();
  await chat.getByRole("button", { name: "Add to my project" }).press("Enter");
  await expect(chat.getByRole("alert")).toContainText("Lid plate:", { timeout: 30_000 });
  await expect(chat.getByRole("button", { name: "Take it all out again" })).toBeEnabled({ timeout: 30_000 });
  await expect(chat.getByRole("alert")).toContainText("Lid plate:");
});

test("an agent's sketch is built from the chat, and its mistakes go back to it", async ({ page }) => {
  await open(page, {
    build: {
      mistakes: [{ file: "firmware/main.ino", line: 3, text: "'nope' was not declared in this scope" }],
      flash_bytes: 0,
      flash_most: 32256,
      ram_bytes: 0,
      ram_most: 2048,
    },
  });
  await start(page);
  await events(page, [["session.ready", { provider: "opencode", resumed: false }, { turn_id: undefined }]]);
  await events(page, [turn("t1", "Write it"), ...reply("t1", '```openform\n{"kind":"build"}\n```')]);
  const chat = page.getByRole("region", { name: "Chat" });
  expect(await sent(page, "build_firmware")).toHaveLength(0);
  await chat.getByRole("button", { name: "Build firmware" }).press("Enter");
  await expect(chat).toContainText("The sketch did not build, so nothing was saved.");
  await expect(chat).toContainText("firmware/main.ino, line 3");
  await chat.getByRole("button", { name: "Send the mistakes to the agent" }).press("Enter");
  await expect.poll(async () => (await prompts(page))[0]).toContain("'nope' was not declared");
});

test("long unbroken words leave the chat as wide as it is, so the plan's button keeps its words", async ({ page }) => {
  await page.setViewportSize({ width: 720, height: 700 });
  const problems = await open(page);
  await start(page);
  await events(page, [["session.ready", { provider: "opencode", resumed: false }, { turn_id: undefined }]]);
  await page.getByRole("textbox", { name: "Request" }).fill("A lid");
  await page.getByRole("button", { name: "Send" }).press("Enter");
  const first = (await prompts(page))[0] as string;
  // As in a tool's JSON: a long run with nowhere to break.
  const long = 'board-on-base":{"moves":"fixed'.replaceAll(" ", "") + "x".repeat(600);
  await events(page, [
    turn("t1", first),
    ["tool.started", { call: "c1", tool: "command", label: long }, { turn_id: "t1" }],
    ["tool.ended", { call: "c1", outcome: "completed", interrupted: false, summary: long }, { turn_id: "t1" }],
    ...reply("t1", `See ${long}\n\n\`\`\`\n${long}\n\`\`\`\n${DESIGN_EXAMPLE}`),
  ]);
  const chat = page.getByRole("region", { name: "Conversation" });
  const add = chat.getByRole("button", { name: "Add to my project" });
  await expect(add).toBeVisible();
  // Nothing may be wider than the box that scrolls: it would be cut off there.
  const over = await chat.evaluate((box) => ({
    sideways: box.scrollWidth - box.clientWidth,
    button: [...box.querySelectorAll("button")]
      .filter((b) => b.textContent === "Add to my project")
      .map((b) => b.getBoundingClientRect().right - (box.getBoundingClientRect().left + box.clientWidth))[0],
    rows: [...box.querySelectorAll("li")].map((li) => li.scrollWidth - li.clientWidth).filter((by) => by > 0),
  }));
  expect(over.sideways).toBeLessThanOrEqual(0);
  expect(over.button).toBeLessThanOrEqual(0);
  expect(over.rows).toEqual([]);
  await page.screenshot({ path: "test-results/guide-narrow.png" });
  expect(problems).toEqual([]);
});

test("what changes while an answer is given is listed under it, and one press undoes it", async ({ page }) => {
  const problems = await open(page);
  await start(page);
  await events(page, [["session.ready", { provider: "opencode", resumed: false }, { turn_id: undefined }]]);
  await events(page, [turn("t1", "Hi"), ...reply("t1", DESIGN_EXAMPLE)]);
  const chat = page.getByRole("region", { name: "Chat" });
  const add = chat.getByRole("button", { name: "Add to my project" });
  await expect(add).toBeEnabled();
  await expect(chat.getByText("Changed in your project")).toHaveCount(0);

  // The next turn is at work while the project changes.
  await events(page, [turn("t2", "Go on")]);
  await add.press("Enter");
  await expect(chat.getByRole("button", { name: "Take it all out again" })).toBeEnabled({ timeout: 30_000 });
  await events(page, reply("t2", "Done."));
  const summary = chat.getByText(/^Changed in your project: \d+ added/);
  await summary.press("Enter");
  // The 3D view points out the pieces until the user has seen them.
  await page.getByRole("tab", { name: "3D model" }).click();
  await expect(page.getByRole("status").filter({ hasText: /pieces? new/ })).toBeVisible();
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/fresh.png` });
  await page.getByRole("button", { name: "Got it" }).click();
  await expect(page.getByText(/pieces? new/)).toHaveCount(0);
  await expect(chat).toContainText("Added part Key switch");
  await expect(chat).not.toContainText("Another answer was being given");
  await accessible(page);
  await page.screenshot({ path: "test-results/guide-changes.png" });
  await chat.getByRole("button", { name: "Undo these changes" }).press("Enter");
  await expect(chat).toContainText("Undone: ");
  await tab(page, "Parts");
  await expect(page.getByRole("tabpanel", { name: "Parts" })).not.toContainText("Key switch");
  expect(problems).toEqual([]);
});

test("two answers at once say that they list each other's changes, and undo asks first", async ({ page }) => {
  await open(page);
  await start(page);
  await events(page, [["session.ready", { provider: "opencode", resumed: false }, { turn_id: undefined }]]);
  await events(page, [turn("t1", "Hi"), ...reply("t1", DESIGN_EXAMPLE)]);
  const chat = page.getByRole("region", { name: "Chat" });
  const add = chat.getByRole("button", { name: "Add to my project" });
  await expect(add).toBeEnabled();
  await events(page, [turn("t2", "Go on"), turn("t3", "And this")]);
  await add.press("Enter");
  await expect(chat.getByRole("button", { name: "Take it all out again" })).toBeEnabled({ timeout: 30_000 });
  await events(page, [...reply("t2", "Done."), ...reply("t3", "Done too.")]);
  await expect(chat.getByText("Another answer was being given")).toHaveCount(2);
  await chat.getByRole("button", { name: "Undo these changes" }).first().press("Enter");
  const question = chat.getByRole("alert");
  await expect(question).toContainText("Undo can take out work of the other answer too.");
  await expect(question).toContainText("part Key switch");
  await accessible(page);
  await question.getByRole("button", { name: "Keep it" }).press("Enter");
  await expect(chat).not.toContainText("Undone: ");
});
