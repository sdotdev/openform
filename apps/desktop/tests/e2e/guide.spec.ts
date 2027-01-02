import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import {
  BRIEF_EXAMPLE,
  BRIEFING,
  briefed,
  CIRCUIT_EXAMPLE,
  DESIGN_EXAMPLE,
  QUESTIONS_EXAMPLE,
  SHAPE_EXAMPLE,
} from "../../src/guide/briefing";
import { start } from "./chat";
import { type Core, fakeCore, sent } from "./fake-core";
import { tab } from "./panel";

// Somebody with no field of their own, so that the words sent are exactly the ones typed.
test.beforeEach(({ page }) =>
  page.addInitScript(() => window.top === window && localStorage.removeItem("openform.roles")),
);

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
  // A tip that is fading has no contrast left, so the pointer leaves and the tip is let go first.
  await page.mouse.move(0, 0);
  await expect(page.locator('[data-slot="tooltip-content"]')).toHaveCount(0);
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

/** A request as it goes to an agent that openform has told how to hand things over. */
const turn = (id: string, prompt: string) =>
  [
    "turn.started",
    { prompt: prompt.includes(BRIEFING) ? prompt : briefed(prompt), asked_by: { who: "user" } },
    { turn_id: id },
  ] as [string, object, object];

/** The example design drawn with plain boxes: the real shapes take most of the time limit on two cores. */
const box = (x: number) => `function main(cad) { return cad.makeBaseBox(${x}, ${x}, 2); }`;
const PLAIN_DESIGN = DESIGN_EXAMPLE.replace(JSON.stringify(SHAPE_EXAMPLE), JSON.stringify(box(60))).replace(
  /\{[^{}]*"known": "(?:esp32-s3-devkitc-1|key-switch-mx)"[^{}]*\}/g,
  (part) => {
    const board = part.includes("esp32");
    const pin = (id: string) => ({ id, label: id, role: id.startsWith("gnd") ? "ground" : "input" });
    return JSON.stringify({
      id: board ? "board" : "switch",
      name: board ? "Board" : "Key switch",
      shape: box(10),
      at: [board ? [-12.7, -36, 11] : [25, 25, 20]],
      pins: (board ? ["io4", "io5", "gnd-1", "gnd-2"] : ["a", "b"]).map(pin),
    });
  },
);

const prompts = async (page: Page) =>
  (await sent(page, "prompt")).map((s) => (s.args as unknown as { text: string }).text);

test("questions on one card, then a first design that is in the Brief by itself", async ({ page }) => {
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
  await chat.getByLabel("openform also told the agent how to help").press("Enter");
  await expect(chat).toContainText("You are openform's chat agent");
  await chat.getByLabel("openform also told the agent how to help").press("Enter");

  // The first reply holds the brief and the questions. The brief needs no press.
  await expect(chat).toContainText("How many keys?");
  await expect(chat).toContainText("This is in your Brief.");
  await expect(chat.getByRole("list", { name: "Requests and replies" }).getByText('"id":"keys"')).toBeHidden();
  await expect(chat.getByRole("button", { name: "9 (recommended)" })).toHaveAttribute("aria-pressed", "true");
  await chat.getByRole("button", { name: "12" }).press("Enter");
  await accessible(page);
  // One question to a page.
  await expect(chat.getByRole("textbox", { name: "Your own answer to: Do you want a knob to turn?" })).toHaveCount(0);
  await chat.getByRole("button", { name: "Next" }).press("Enter");
  await chat.getByRole("textbox", { name: "Your own answer to: Do you want a knob to turn?" }).fill("Later");
  await chat.getByRole("button", { name: "Send my answers" }).press("Enter");
  const second = (await prompts(page))[1] as string;
  expect(second).toBe("My answers:\n- How many keys?\n  12\n- Do you want a knob to turn?\n  Later");

  await events(page, [turn("t2", second), ...reply("t2", `Here it is.\n${PLAIN_DESIGN}`)]);
  await expect(chat).toContainText("Added to your Brief.", { timeout: 30_000 });
  await expect(chat).toContainText("1 requirement, 4 parts, 4 wires. Not checked yet.");
  // The example's case is built by the real CAD engine, and saved with its part.
  await expect.poll(async () => (await sent(page, "save_result")).length, { timeout: 30_000 }).toBeGreaterThan(1);
  await accessible(page);
  await page.screenshot({ path: "test-results/guide-added.png" });
  // Only now is the design in the model, so the agent is asked once to look at it.
  await expect.poll(async () => (await prompts(page))[2], { timeout: 30_000 }).toContain("Check it once");
  // The first answer, the brief, can be listed under its own line by now.
  await expect(chat.getByText(/^Changed in your project: ./).last()).toBeVisible({ timeout: 30_000 });
  // The same plan handed over again adds nothing.
  const writes = (await sent(page, "change_project")).length;
  await events(page, [turn("t3", "Again"), ...reply("t3", PLAIN_DESIGN)]);
  await expect(chat.getByText("Added to your Brief.")).toHaveCount(2);
  expect((await sent(page, "change_project")).length).toBe(writes);

  await chat.getByRole("button", { name: "Open the Brief" }).last().press("Enter");
  const made = page.getByRole("region", { name: "Parts and wires" });
  await expect(made).toContainText("Key switch");
  await made.getByText(/^\d+ wires$/).press("Enter");
  await expect(made).toContainText("to Key switch");
  await accessible(page);
  await page.screenshot({ path: "test-results/guide-brief.png" });
  // What has wires or a shape is asked about first.
  await made.getByRole("button", { name: "Remove Key switch", exact: true }).press("Enter");
  await expect(made).toContainText("Also removes");
  await made.getByRole("button", { name: "Remove", exact: true }).press("Enter");
  await expect(made).not.toContainText("Key switch");
  await expect(chat.getByRole("alert")).toHaveCount(0);
  expect(problems).toEqual([]);
});

test("an answer that was stopped is not added by itself, and one press adds it", async ({ page }) => {
  // The shapes are made three times, which is over the usual limit on a shared runner.
  test.slow();
  await open(page);
  await start(page);
  await events(page, [["session.ready", { provider: "opencode", resumed: false }, { turn_id: undefined }]]);
  await events(page, [
    turn("t1", "Keys"),
    ["reply.text", { block: "b1", first_piece: 0, last_piece: 0, text: PLAIN_DESIGN }, { turn_id: "t1" }],
    ["turn.ended", { outcome: "interrupted", interrupted: true }, { turn_id: "t1" }],
  ]);
  const chat = page.getByRole("region", { name: "Chat" });
  const add = chat.getByRole("button", { name: "Add to my project" });
  await expect(add).toBeEnabled();
  expect(await sent(page, "change_project")).toEqual([]);
  await add.press("Enter");
  await expect(chat).toContainText("Added to your Brief.", { timeout: 30_000 });
  // What a press added is undone like what came by itself, also the second time.
  for (let n = 0; n < 2; n++) {
    await chat.getByRole("button", { name: "Undo these changes" }).press("Enter");
    await expect(chat).toContainText("Undone: ");
    await add.press("Enter");
    // Listed once its shapes are made again, which takes a while on a busy machine.
    await expect(chat).toContainText("Changed in your project: ", { timeout: 30_000 });
    await expect(chat.getByRole("button", { name: "Undo these changes" })).toBeVisible({ timeout: 30_000 });
  }
});

test("wiring as a script: what would change is shown, added by one press, and taken back", async ({ page }) => {
  await page.addInitScript(() => window.top === window && localStorage.setItem("openform.roles", "code"));
  const problems = await open(page, { example: true });
  await start(page);
  await events(page, [["session.ready", { provider: "opencode", resumed: false }, { turn_id: undefined }]]);
  await events(page, [turn("t1", "Three lights"), ...reply("t1", `Here it is.\n${CIRCUIT_EXAMPLE}`)]);
  const card = page.getByRole("region", { name: "Wiring from the agent" });
  await expect(card).toContainText("Three lights, each with a resistor of its own.");
  await card.getByText("Details").press("Enter");
  await expect(card.getByText("from skidl import")).toBeVisible();
  await accessible(page);
  await card.getByText("Details").press("Enter");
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
  await card.getByRole("button", { name: "Fix it" }).press("Enter");
  await expect.poll(async () => (await prompts(page)).at(-1)).toContain("error in line 2");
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
  await chat.getByRole("button", { name: "Fix it" }).press("Enter");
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
  await expect(chat.getByRole("alert")).toContainText("Lid plate:", { timeout: 30_000 });
  await expect(chat).toContainText("Added to your Brief.");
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
  await chat.getByRole("button", { name: "Fix it" }).press("Enter");
  await expect.poll(async () => (await prompts(page))[0]).toContain("'nope' was not declared");
});

test("long unbroken words leave the chat as wide as it is, so the plan's button stays in sight", async ({ page }) => {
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
  const open_ = chat.getByRole("button", { name: "Open the Brief" });
  await expect(open_).toBeVisible({ timeout: 30_000 });
  // Nothing may be wider than the box that scrolls: it would be cut off there.
  const over = await chat.evaluate((box) => ({
    sideways: box.scrollWidth - box.clientWidth,
    button: [...box.querySelectorAll("button")]
      .filter((b) => b.textContent === "Open the Brief")
      .map((b) => b.getBoundingClientRect().right - (box.getBoundingClientRect().left + box.clientWidth))[0],
    rows: [...box.querySelectorAll("li")].map((li) => li.scrollWidth - li.clientWidth).filter((by) => by > 0),
  }));
  expect(over.sideways).toBeLessThanOrEqual(0);
  expect(over.button).toBeLessThanOrEqual(0);
  expect(over.rows).toEqual([]);
  await page.screenshot({ path: "test-results/guide-narrow.png" });
  expect(problems).toEqual([]);
});

test("what an answer added is listed under it, and one press undoes it", async ({ page }) => {
  const problems = await open(page);
  await start(page);
  await events(page, [["session.ready", { provider: "opencode", resumed: false }, { turn_id: undefined }]]);
  await events(page, [turn("t1", "Hi"), ...reply("t1", PLAIN_DESIGN)]);
  const chat = page.getByRole("region", { name: "Chat" });
  const summary = chat.getByText(/^Changed in your project: ./);
  await summary.press("Enter");
  // The 3D view points out the pieces until the user has seen them.
  await page.getByRole("tab", { name: "3D model" }).click();
  await expect(page.getByRole("status").filter({ hasText: /pieces? new/ })).toBeVisible();
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/fresh.png` });
  await page.getByRole("button", { name: "Got it" }).click();
  await expect(page.getByText(/pieces? new/)).toHaveCount(0);
  await expect(chat).toContainText("Added part Key switch");
  // openform's own check of the design comes right after, and is no answer at the same time.
  await expect.poll(async () => (await prompts(page)).length, { timeout: 30_000 }).toBe(1);
  await events(page, [turn("t2", (await prompts(page))[0] as string), ...reply("t2", "All good.")]);
  await expect(chat).toContainText("All good.");
  await expect(chat).not.toContainText("Another answer was being given");
  await accessible(page);
  await page.screenshot({ path: "test-results/guide-changes.png" });
  await chat.getByRole("button", { name: "Undo these changes" }).press("Enter");
  await expect(chat).toContainText("Undone: ");
  await expect(chat.getByRole("button", { name: "Add to my project" })).toBeEnabled();
  await tab(page, "Parts");
  await expect(page.getByRole("tabpanel", { name: "Parts" })).not.toContainText("Key switch");
  expect(problems).toEqual([]);
});

test("two answers at once say that they list each other's changes, and undo asks first", async ({ page }) => {
  await open(page);
  await start(page);
  await events(page, [["session.ready", { provider: "opencode", resumed: false }, { turn_id: undefined }]]);
  const chat = page.getByRole("region", { name: "Chat" });
  await events(page, [turn("t2", "Go on"), turn("t3", "And this")]);
  await events(page, [...reply("t2", PLAIN_DESIGN), ...reply("t3", "Done too.")]);
  await expect(chat.getByText("Another answer was being given")).toHaveCount(2, { timeout: 30_000 });
  await chat.getByRole("button", { name: "Undo these changes" }).first().press("Enter");
  const question = chat.getByRole("alert");
  await expect(question).toContainText("Undo can take out work of the other answer too.");
  await expect(question).toContainText("part Key switch");
  await accessible(page);
  await question.getByRole("button", { name: "Keep it" }).press("Enter");
  await expect(chat).not.toContainText("Undone: ");
});

test("a design that leaves a part undrawn goes back to the agent by itself, twice at most", async ({ page }) => {
  await open(page);
  await start(page);
  await events(page, [["session.ready", { provider: "opencode", resumed: false }, { turn_id: undefined }]]);
  const design = {
    kind: "design",
    summary: "A lamp.",
    requirements: [{ text: "Lights the desk.", priority: "must" }],
    parts: [
      { id: "base", name: "Base", shape: "function main(cad) { return cad.makeBaseBox(10, 10, 2); }", at: [[0, 0, 0]] },
      { id: "head", name: "Lamp head", pins: [{ id: "a", label: "+", role: "input" }] },
    ],
  };
  const block = `\`\`\`openform\n${JSON.stringify(design)}\n\`\`\``;
  await events(page, [turn("t1", "A lamp"), ...reply("t1", block)]);
  await expect.poll(async () => (await prompts(page)).length, { timeout: 30_000 }).toBe(1);
  expect((await prompts(page))[0]).toContain("No shape: Lamp head.");
  await events(page, [turn("t2", (await prompts(page))[0] as string), ...reply("t2", block)]);
  await expect.poll(async () => (await prompts(page)).length, { timeout: 30_000 }).toBe(2);
  await events(page, [turn("t3", (await prompts(page))[1] as string), ...reply("t3", block)]);
  const chat = page.getByRole("region", { name: "Chat" });
  await expect(chat.getByRole("button", { name: "Fix it" })).toBeVisible({ timeout: 30_000 });
  await expect(chat).toContainText("Not drawn: Lamp head.");
  expect(await prompts(page)).toHaveLength(2);
  await accessible(page);
});

// Agents at work in the model: pieces are put in and wires are laid there, by cursors, side by side.
test("a design is built in the model while you watch, pieces and wires", async ({ page }) => {
  const problems = await open(page);
  await start(page);
  await events(page, [["session.ready", { provider: "claude", resumed: false }, { turn_id: undefined }]]);
  const sent = (call: string, label: string) =>
    ["tool.started", { call, tool: "other", label, files: [] }, { turn_id: "t1" }] as [string, object, object];
  await events(page, [
    turn("t1", "A macropad"),
    sent("a", "model: Draw the case"),
    sent("b", "model: Draw the key"),
    sent("c", "circuit: Wire the switch"),
  ]);
  await page.getByRole("tab", { name: "3D model" }).click();
  // The view is loaded on first use. It has to see the agents at work before their design arrives.
  await expect(page.locator('[data-show="model"] canvas')).toBeVisible({ timeout: 30_000 });
  await events(
    page,
    reply(
      "t1",
      `Sending two modelling agents and a wiring agent.\n${PLAIN_DESIGN}\nThe macropad is drawn and wired. Nothing is tested yet.`,
    ),
  );
  const model = page.locator('[data-show="model"] canvas');
  await expect(model).toHaveAttribute("data-strung", /[1-9]/, { timeout: 30_000 });
  await expect(page.getByTestId("agent-hand").filter({ hasText: "Wiring " }).first()).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId("agent-hand")).toHaveCount(0, { timeout: 30_000 });
  await expect(model).toHaveAttribute("data-wires", /[1-9]/);
  await expect(page.getByRole("tab", { name: "3D model" })).toHaveAttribute("aria-selected", "true");
  expect(problems).toEqual([]);
});
