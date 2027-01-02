import { readFileSync } from "node:fs";
import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { BRIEFING } from "../../src/guide/briefing";
import { start } from "./chat";
import { choose } from "./choose";
import { usual } from "./fake-connections";
import { type Core, fakeCore, sent } from "./fake-core";
import { tab } from "./panel";

// Somebody with no field of their own, so that the words sent are exactly the ones typed.
test.beforeEach(({ page }) =>
  page.addInitScript(() => window.top === window && localStorage.removeItem("openform.roles")),
);

/** The request as it goes out first: openform's words, what the project holds, then the user's. */
// Not one pattern of all of it: the briefing is longer than a pattern may be.
const told = (words: string) => ({
  asymmetricMatch: (text: unknown) =>
    typeof text === "string" &&
    text.startsWith(`<openform-guide>\n${BRIEFING}`) &&
    text.endsWith(`</openform-guide>\n\n${words}`),
});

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

const approval = (id: string, title: string) =>
  [
    "approval.requested",
    {
      approval_id: id,
      asked_by: "agent",
      title,
      details: { command: "rm -r build", folder: "/work/desk-arm", reason: "To start again", raw: { cmd: "rm" } },
      choices: ["allow_once", "allow_for_session", "refuse"],
    },
  ] as [string, object];

/** The agent program says that its session is open. */
const ready = (page: Page, session = "ses-1", resumed = false) =>
  events(page, [
    ["session.ready", { provider: "opencode", model: "fake", resumed }, { session_id: session, turn_id: undefined }],
  ]);

/** Something was asked and answered, so the chat is no longer an empty one. */
const answeredOnce = (page: Page) =>
  events(page, [
    ["turn.started", { prompt: "Make a lid", asked_by: { who: "user" } }],
    ["turn.ended", { outcome: "completed", interrupted: false }],
  ]);

async function begin(page: Page) {
  await start(page);
  await ready(page);
  await page.getByRole("textbox", { name: "Request" }).fill("Make the arm longer");
  await page.getByRole("button", { name: "Send" }).press("Enter");
  await expect(page.getByRole("textbox", { name: "Request" })).toHaveValue("");
  await events(page, [["turn.started", { prompt: "Make the arm longer", asked_by: { who: "user" } }]]);
}

async function accessible(page: Page) {
  // Allow is switched on a moment after a question arrives, and is still pale while it fades in.
  // Waiting for the fade is not enough if it has not begun.
  for (const button of await page.getByRole("button", { name: "Allow once" }).all()) await expect(button).toBeEnabled();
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

const deny = (page: Page) => page.getByRole("button", { name: "Deny" }).first();

test("while the core starts no agent, the chat says so and sends nothing", async ({ page }) => {
  await open(page, {}, false);
  await expect(page.getByRole("region", { name: "Chat" })).toContainText("Agents do not run in this version.");
  await expect(page.getByRole("textbox", { name: "Request" })).toHaveCount(0);
});

test("words in the command menu that are no command wait in the chat's box, unsent", async ({ page }) => {
  await open(page);
  // From the settings too, which lie over the chat.
  await page.getByRole("button", { name: "Settings" }).click();
  await page.keyboard.press("Control+k");
  await page.getByRole("combobox", { name: "Search commands" }).fill("make the arm longer");
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/commands-ask.png` });
  await page.keyboard.press("Enter");
  await expect(page.getByRole("textbox", { name: "Request" })).toHaveValue("make the arm longer");
  await expect(page.getByRole("region", { name: "Settings" })).toHaveCount(0);
  expect(await sent(page, "prompt")).toEqual([]);
});

test("an attached file of any kind goes into the project and is named in the request", async ({ page }) => {
  await open(page);
  const file = { name: "board.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF") };
  await page.getByLabel("Attach files").setInputFiles(file);
  const box = page.getByRole("textbox", { name: "Request" });
  await box.fill("Fit this board");
  await box.press("Enter");
  await expect
    .poll(async () => (await sent(page, "attach")).map((c) => c.args))
    .toMatchObject([{ name: "board.pdf", data: "JVBERg==" }]);
  // The request waits for the session, with the file's name in it.
  await expect(box).toHaveValue("Fit this board\n\nAttached file: attachments/board.pdf");
  await ready(page);
  await expect(box).toHaveValue("");
  const texts = (await sent(page, "prompt")).map((c) => (c.args as { text: string }).text);
  expect(texts.join()).toContain("Attached file: attachments/board.pdf");
});

test("with no session it says what is needed, and offers only what can be started", async ({ page }) => {
  await open(page);
  // A project opens ready to type: the box has the keyboard, and nothing has to be pressed first.
  await expect(page.getByRole("textbox", { name: "Request for Desk arm" })).toBeFocused();
  expect(await sent(page, "start_session")).toEqual([]);
  // The programs are in the message box, behind the name of the one picked.
  await page.getByRole("button", { name: /^AI:/ }).press("Enter");
  const all = page.getByRole("menuitemcheckbox");
  // Nobody has said who pays, so only the one that does not ask is offered.
  await expect(all).toHaveText(["Auto", "OpenCode"]);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("menu")).toHaveCount(0);
  await accessible(page);
  await start(page);
  expect((await sent(page, "start_session"))[0]?.args).toMatchObject({ provider: "opencode" });
});

test("Auto is the default, and takes the program that the user has set up", async ({ page }) => {
  const set = (state: string, pays?: string) =>
    usual.map((c) =>
      c.provider === "codex" ? { ...c, state, choice: { ...c.choice, on: true, ...(pays && { pays }) } } : c,
    );
  for (const [list, first] of [
    [set("not_checked", "plan"), "codex"],
    [set("ready", "plan"), "codex"],
    [set("not_checked"), "opencode"],
  ] as const) {
    await page.addInitScript((list) => Object.assign(window, { openformConnections: { list, app: [] } }), list);
    await open(page);
    const picker = page.getByRole("button", { name: /^AI:/ });
    await expect(picker).toHaveAttribute("value", "auto");
    await expect(picker).toHaveText("Auto");
    const name = first === "codex" ? "Codex" : "OpenCode";
    await expect(page.getByText(`What ${name} can do here`)).toBeVisible();
  }
});

test("several can be ticked, and Auto then picks among those only", async ({ page }) => {
  const list = usual.map((c) =>
    c.provider === "codex" ? { ...c, state: "ready", choice: { ...c.choice, on: true, pays: "plan" } } : c,
  );
  await page.addInitScript((list) => Object.assign(window, { openformConnections: { list, app: [] } }), list);
  await open(page);
  const picker = page.getByRole("button", { name: /^AI:/ });
  await picker.press("Enter");
  await page.getByRole("menuitemcheckbox", { name: "OpenCode" }).press("Enter");
  await expect(picker).toHaveText("OpenCode");
  await page.getByRole("menuitemcheckbox", { name: "Codex" }).press("Enter");
  await expect(picker).toHaveText("Selected 2 providers");
  await expect(page.getByRole("menuitemcheckbox", { name: "Auto" })).not.toBeChecked();
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/several.png` });
  await accessible(page);
  await page.keyboard.press("Escape");
  await page.reload();
  await open(page);
  await expect(picker).toHaveText("Selected 2 providers");
  await start(page);
  // The plan among the ticked ones, as with Auto.
  expect((await sent(page, "start_session"))[0]?.args).toMatchObject({ provider: "codex" });
});

test("with no program set up, nothing is started and the chat opens the connections", async ({ page }) => {
  await page.addInitScript(
    (list) => Object.assign(window, { openformConnections: { list, app: [] } }),
    usual.filter((c) => c.provider !== "opencode"),
  );
  await open(page);
  const box = page.getByRole("textbox", { name: "Request" });
  const connect = page.getByRole("button", { name: "Connect an AI" });
  await expect(connect).toBeVisible();
  // Nothing on screen asks to use a chat that cannot answer.
  await expect(box).toHaveCount(0);
  await accessible(page);
  await connect.press("Enter");
  const settings = page.getByRole("region", { name: "Settings" });
  const codex = settings.getByRole("listitem", { name: "Codex" });
  await codex.getByText("Codex", { exact: true }).click();
  await codex.getByRole("radio", { name: "My plan" }).check();
  await page.keyboard.press("Escape");
  await expect(connect).toHaveCount(0);
  await start(page);
  expect((await sent(page, "start_session"))[0]?.args).toMatchObject({ provider: "codex" });
});

test("the way to a first answer is said at each step, and the text waits for the agent", async ({ page }) => {
  await open(page);
  const panel = page.locator("#panel-session");
  const box = page.getByRole("textbox", { name: "Request" });
  await start(page);
  await expect(panel).toContainText("The agent is starting. You can write your request now.");
  await box.fill("A macropad");
  await box.press("Enter");
  await expect(panel).toContainText("Your request is sent as soon as the agent is ready.");
  await expect(box).toHaveValue("A macropad");
  expect(await sent(page, "prompt")).toEqual([]);
  await ready(page);
  await expect(box).toHaveValue("");
  expect((await sent(page, "prompt")).map((c) => c.args)).toMatchObject([
    { session_id: "ses-1", text: told("A macropad") },
  ]);
});

test("an agent that is ready says so, and the box has the focus after the yes", async ({ page }) => {
  await open(page);
  const panel = page.locator("#panel-session");
  await start(page);
  await page.evaluate(() => (document.activeElement as HTMLElement).blur());
  await ready(page);
  await expect(panel).toContainText("What do you want to change?");
  await expect(panel).toContainText("Ready. Write what you want, then press Send.");
  await expect(page.getByRole("textbox", { name: "Request" })).toBeFocused();
  await accessible(page);
});

for (const saved of ["constructor", "codex"])
  test(`${saved}, chosen before, is not one that openform can start`, async ({ page }) => {
    await page.addInitScript((name) => localStorage.setItem("openform.provider", name), saved);
    await open(page);
    await expect(page.getByRole("button", { name: /^AI:/ })).toHaveText("Auto");
  });

test("storage that is refused changes nothing", async ({ page }) => {
  await page.addInitScript(() => {
    const refuse = () => {
      throw new DOMException("refused", "SecurityError");
    };
    Storage.prototype.getItem = refuse;
    Storage.prototype.setItem = refuse;
  });
  await open(page);
  await expect(page.getByRole("button", { name: /^AI:/ })).toHaveText("Auto");
});

test("Enter sends, Shift and Enter breaks the line, and what the brief says waits in the first box", async ({
  page,
}) => {
  await open(page);
  await tab(page, "Brief");
  await page.locator("#panel-brief").getByRole("button", { name: "Edit" }).press("Enter");
  await page.locator("#panel-brief textarea").first().fill("A desk arm that lifts a lid");
  const box = page.getByRole("textbox", { name: "Request" });
  await expect(box).toHaveValue("A desk arm that lifts a lid");
  await box.press("End");
  await box.press("Shift+Enter");
  await box.pressSequentially("with a servo");
  await box.press("Enter");
  // The first request starts the session, and waits for the program to be ready.
  await expect(page.locator("#panel-session")).toContainText("Your request is sent as soon as the agent is ready.");
  expect(await sent(page, "start_session")).toHaveLength(1);
  expect(await sent(page, "prompt")).toHaveLength(0);
  await ready(page);
  await expect(box).toHaveValue("");
  expect((await sent(page, "prompt"))[0]?.args).toMatchObject({
    text: told("A desk arm that lifts a lid\nwith a servo"),
  });
  await events(page, [["turn.started", { prompt: "A desk arm", asked_by: { who: "user" } }]]);
  // A second session starts with an empty box: the brief was for the first.
  await page.getByRole("button", { name: "New chat" }).press("Enter");
  await expect(box).toHaveValue("");
});

test("with no session, sending starts one and the request goes to it", async ({ page }) => {
  await open(page);
  const box = page.getByRole("textbox", { name: "Request" });
  await box.fill("A macropad");
  await box.press("Enter");
  await expect(box).toHaveValue("A macropad");
  expect((await sent(page, "start_session"))[0]?.args).toMatchObject({ provider: "opencode" });
  await ready(page);
  await expect(box).toHaveValue("");
  expect((await sent(page, "prompt")).map((c) => c.args)).toMatchObject([
    { session_id: "ses-1", text: told("A macropad") },
  ]);
});

test("the newest words stay in view, unless the user has scrolled up to read", async ({ page }) => {
  await open(page);
  await begin(page);
  const list = page.getByRole("region", { name: "Conversation" });
  const gap = () => list.evaluate((e) => e.scrollHeight - e.scrollTop - e.clientHeight);
  const say = (n: number, lines: number) =>
    events(
      page,
      [],
      [{ session_id: "ses-1", turn_id: "turn-1", of: "reply", block: "b1", piece: n, text: "A line.\n".repeat(lines) }],
    );
  await say(0, 80);
  await expect.poll(() => list.evaluate((e) => e.scrollHeight > e.clientHeight)).toBe(true);
  await expect.poll(gap).toBeLessThan(2);
  // A message is laid out late, so the box grows and shifts a little on its own.
  await list.evaluate((e) => {
    const late = document.createElement("div");
    late.style.cssText = "height: 200px; flex: none";
    e.firstElementChild?.append(late);
    e.scrollTop -= 7;
  });
  await expect.poll(gap).toBeLessThan(2);
  await list.evaluate((e) => e.scrollTo(0, 0));
  await say(1, 40);
  await page.waitForTimeout(200);
  expect(await list.evaluate((e) => e.scrollTop)).toBe(0);
  await accessible(page);
});

test("under the box is the core's own note on what an agent can do", async ({ page }) => {
  await page.addInitScript(
    (list) => Object.assign(window, { openformConnections: { list, app: [] } }),
    usual.map((c) => ({ ...c, facts: { ...c.facts, at_start: `Words of the core for ${c.title}.` } })),
  );
  await open(page);
  await page.locator("#panel-session").getByText("What OpenCode can do here").click();
  await expect(page.locator("#panel-session").getByText("Words of the core for OpenCode.")).toBeVisible();
  await accessible(page);
});

test("a request shows the reply as it streams, its tools, and how it ended", async ({ page }) => {
  const problems = await open(page);
  await begin(page);
  expect((await sent(page, "prompt"))[0]?.args).toMatchObject({
    session_id: "ses-1",
    text: told("Make the arm longer"),
  });
  const piece = (n: number, text: string) => ({
    session_id: "ses-1",
    turn_id: "turn-1",
    of: "reply",
    block: "b1",
    piece: n,
    text,
  });
  await events(page, [], [piece(0, "I will "), piece(1, "change ")]);
  const list = page.getByRole("list", { name: "Requests and replies" });
  await expect(list).toContainText("I will change");
  await events(page, [["reply.text", { block: "b1", first_piece: 0, last_piece: 1, text: "I will change " }]]);
  await events(page, [], [piece(2, "it.")]);
  await expect(list.getByText("I will change it.", { exact: true })).toBeVisible();
  await events(page, [["tool.started", { call: "c1", tool: "command", label: "pnpm test" }]]);
  await expect(list).toContainText("Running");
  await events(page, [
    ["tool.output", { call: "c1", first_piece: 0, last_piece: 0, text: "3 passed" }],
    ["tool.ended", { call: "c1", outcome: "completed", interrupted: false }],
  ]);
  await expect(list).toContainText("Done");
  await list.getByRole("button").filter({ hasText: "Ran a command" }).press("Enter");
  await expect(list).toContainText("3 passed");
  await accessible(page);
  await events(page, [["turn.ended", { outcome: "completed", interrupted: false }]]);
  await expect(page.getByRole("button", { name: "Stop" })).toHaveCount(0);
  expect(problems).toEqual([]);
});

test("steps that read alike fold into one line that opens to each", async ({ page }) => {
  await open(page);
  await begin(page);
  for (const call of ["c1", "c2", "c3"])
    await events(page, [
      ["tool.started", { call, tool: "command", label: "pnpm test" }],
      ["tool.ended", { call, outcome: "completed", interrupted: false }],
    ]);
  const list = page.getByRole("list", { name: "Requests and replies" });
  const run = list.getByRole("button").filter({ hasText: "Ran a command" });
  await expect(run).toHaveCount(1);
  await expect(run).toContainText("× 3");
  await run.press("Enter");
  await expect(run).toHaveCount(4);
  await accessible(page);
});

test("Deny takes the focus when a question arrives, and comes first", async ({ page }) => {
  await open(page);
  await begin(page);
  await events(page, [approval("ap-1", "Run a command")]);
  await expect(deny(page)).toBeFocused();
  await expect(page.getByText("This command looks like it deletes files.")).toBeVisible();
  await expect(page.getByText("rm -r build")).toBeHidden();
  await expect(page.getByRole("button", { name: "Allow once" })).toBeEnabled();
  await page.keyboard.press("Tab");
  await expect(page.getByRole("button", { name: "Allow once" })).toBeFocused();
  await accessible(page);
  await deny(page).press("Enter");
  expect((await sent(page, "answer"))[0]?.args).toEqual({ approval_id: "ap-1", decision: "refuse" });
  await events(page, [
    ["approval.closed", { approval_id: "ap-1", asked_by: "agent", outcome: "refused", interrupted: false }],
  ]);
  await expect(page.getByRole("button", { name: "Deny" })).toHaveCount(0);
});

test("a question does not take the keyboard from the code editor", async ({ page }) => {
  await page.addInitScript(() => window.top === window && localStorage.setItem("openform.roles", "code"));
  const problems = await open(page);
  await begin(page);
  await tab(page, "Code and files");
  // The program is open at once.
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  const text = page.getByRole("textbox", { name: "Text of firmware/arm.ino" });
  await expect(text).toBeFocused();
  await events(page, [approval("ap-1", "Run a command")]);
  await expect(deny(page)).toBeVisible();
  await expect(text).toBeFocused();
  expect(problems).toEqual([]);
});

test("from another panel, the notice and the palette both land on Deny", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await open(page);
  await begin(page);
  const away = async () => {
    await tab(page, "Brief");
    await expect(page.getByRole("tab", { name: "Ask an agent", exact: true })).toHaveCount(0);
  };
  await away();
  await events(page, [approval("ap-1", "Run a command")]);
  // The chat is beside the Brief, so the question is not said a second time.
  await expect(page.getByText("Waiting for your answer")).toHaveCount(0);
  await page.keyboard.press("ControlOrMeta+k");
  await page.getByRole("combobox", { name: "Search commands" }).fill("Ask an agent");
  await page.getByRole("option", { name: "Ask an agent", exact: true }).press("Enter");
  await expect(deny(page)).toBeFocused();
});

test("a second question takes the focus once the first is answered", async ({ page }) => {
  await open(page);
  await begin(page);
  await events(page, [approval("ap-1", "First"), approval("ap-2", "Second")]);
  await expect(deny(page)).toBeFocused();
  await events(page, [
    ["approval.closed", { approval_id: "ap-1", asked_by: "agent", outcome: "refused", interrupted: false }],
  ]);
  await expect(page.locator('[data-approval="ap-2"]')).toBeVisible();
  await expect(page.locator('[data-approval="ap-1"]')).toHaveCount(0);
  await expect(deny(page)).toBeFocused();
});

test("after Stop nothing can be allowed", async ({ page }) => {
  await open(page);
  await begin(page);
  await events(page, [approval("ap-1", "Run a command")]);
  await page.getByRole("button", { name: "Stop" }).press("Enter");
  await expect(page.getByRole("button", { name: /^Allow/ })).toHaveCount(0);
  await expect(deny(page)).toBeVisible();
  await events(page, [["turn.ended", { outcome: "stopped", interrupted: false }]]);
  await expect(page.getByText("Stopped.", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Deny" })).toHaveCount(0);
});

test("cut-off work and trouble are said in words, and a failed send keeps the text", async ({ page }) => {
  await open(page);
  await begin(page);
  await events(page, [
    ["problem.reported", { problem: { kind: "network", message: "The connection dropped." }, retrying: true }],
  ]);
  await expect(page.locator("#panel-session").getByRole("alert")).toContainText("The connection dropped.");
  await events(page, [["turn.ended", { outcome: "failed", interrupted: true }]]);
  await expect(page.getByText(/^Cut off: openform ended/)).toBeVisible();
  await page.evaluate(() =>
    Object.assign((window as never as { openformAgent: object }).openformAgent, { refuse: "prompt" }),
  );
  await page.getByRole("textbox", { name: "Request" }).fill("Again");
  await page.getByRole("button", { name: "Send" }).press("Enter");
  await expect(page.locator("#panel-session").getByRole("alert").filter({ hasText: "did not answer" })).toBeVisible();
  await expect(page.getByRole("textbox", { name: "Request" })).toHaveValue("Again");
  await page.getByRole("button", { name: "Resume this session" }).press("Enter");
  expect(await sent(page, "resume_session")).toHaveLength(1);
});

test("a read-only project asks no agent for anything", async ({ page }) => {
  await open(page, { readOnly: { reason: "open_elsewhere" } });
  await expect(page.getByRole("textbox", { name: "Request" })).not.toBeEditable();
});

test("a press meant for one question cannot allow the next", async ({ page }) => {
  await open(page);
  await begin(page);
  await events(page, [approval("ap-1", "First"), approval("ap-2", "Second")]);
  const allow = page.getByRole("button", { name: "Allow once" }).first();
  await expect(allow).toBeEnabled();
  const place = await allow.boundingBox();
  if (!place) throw new Error("no button");
  const press = () => page.mouse.click(place.x + 5, place.y + 5);
  await press();
  await events(page, [
    ["approval.closed", { approval_id: "ap-1", asked_by: "agent", outcome: "allowed", interrupted: false }],
  ]);
  // The next question has moved under the pointer.
  await expect(page.locator('[data-approval="ap-2"]')).toBeVisible();
  await expect(page.locator('[data-approval="ap-1"]')).toHaveCount(0);
  await press();
  await expect(allow).toBeDisabled();
  expect(await sent(page, "answer")).toHaveLength(1);
  await expect(allow).toBeEnabled();
});

test("Deny goes through while something else is still being sent", async ({ page }) => {
  await open(page);
  await begin(page);
  await page.evaluate(() => Object.assign(window.openformAgent ?? {}, { hang: "answer" }));
  await events(page, [approval("ap-1", "Run a command")]);
  const allow = page.getByRole("button", { name: "Allow once" });
  await allow.click();
  // The answer has no reply yet.
  await expect(allow).toBeDisabled();
  await deny(page).press("Enter");
  expect((await sent(page, "answer")).map((s) => (s.args as { decision: string }).decision)).toEqual([
    "allow_once",
    "refuse",
  ]);
});

test("hidden characters are shown, and long text says it is long", async ({ page }) => {
  await open(page);
  await begin(page);
  const title = `Run \u202Etxt.exe ${"long ".repeat(60)}END`;
  await events(page, [
    [
      "approval.requested",
      {
        approval_id: "ap-1",
        asked_by: "agent",
        title,
        details: { hosts: ["exa\u200Bmple.org"], raw: { a: "\u2066" } },
        choices: ["allow_once"],
      },
    ],
  ]);
  const card = page.getByRole("region", { name: /^The agent asks/ });
  await expect(card.getByRole("heading")).toContainText("exa[U+200B]mple.org");
  await expect(card).not.toContainText("END");
  await card.getByRole("button", { name: "Details" }).press("Enter");
  await expect(card).toContainText("END");
  await expect(card.locator("pre").first()).toContainText("Run [U+202E]txt.exe");
  await accessible(page);
});

test("a question is small, says the danger, and keeps the rest behind Details", async ({ page }) => {
  await open(page);
  await begin(page);
  await events(page, [
    [
      "approval.requested",
      {
        approval_id: "ap-1",
        asked_by: "openform",
        title: "Start Codex",
        details: {
          command: "/opt/codex app-server",
          folder: "/work/desk-arm",
          reason: "You asked for a session.",
          extra_access: [
            "It is given its own PATH",
            "Codex has no sandbox on this computer. It can change any file that you can, run any program and use the network",
          ],
          raw: null,
        },
        choices: ["allow_once", "refuse"],
      },
    ],
    approval("ap-2", "rm -r build"),
  ]);
  const [first, second] = [
    page.getByRole("region", { name: "openform asks: Start Codex" }),
    page.getByRole("region", { name: "The agent asks to run rm" }),
  ];
  await expect(first.getByText("Codex has no sandbox on this computer.")).toBeVisible();
  await expect(first.getByText("/opt/codex app-server")).toBeHidden();
  await expect(first.getByText("It is given its own PATH")).toBeHidden();
  expect((await first.boundingBox())?.height).toBeLessThan(200);
  await expect(second.getByText("rm -r build")).toBeHidden();
  await expect(second.getByText("This command looks like it deletes files.")).toBeVisible();
  await expect(second.getByText("A command can change or delete your files")).toBeVisible();
  // The wider yes is not beside the narrow one.
  await expect(second.getByRole("button", { name: "Allow for this chat" })).toBeHidden();
  await accessible(page);

  const allow = first.getByRole("button", { name: "Allow once" });
  const before = await allow.boundingBox();
  await first.getByRole("button", { name: "Details" }).press("Enter");
  await expect(first.getByText("/opt/codex app-server")).toBeVisible();
  await expect(first.getByText("It is given its own PATH")).toBeVisible();
  expect(await allow.boundingBox()).toEqual(before);
  await second.getByRole("button", { name: "Details" }).press("Enter");
  await expect(second.getByText("To start again")).toBeVisible();
  await expect(second.getByRole("button", { name: "Allow for this chat" })).toBeVisible();
  await accessible(page);
});

test("an answer is drawn with its form, and says what to do next", async ({ page }) => {
  const problems: string[] = [];
  page.on("request", (r) => r.url().includes("evil") && problems.push(r.url()));
  await open(page);
  await begin(page);
  const text =
    "## Plan\n\n1. **Clarify** the reach\n2. Pick a `servo`\n\n| Part | Cost |\n|---|---|\n| Servo | 4 |\n\n![x](https://evil.example/p.png) [here](https://evil.example/)\n\nHow far should it reach?";
  await events(page, [
    ["reply.text", { block: "b1", first_piece: 0, last_piece: 0, text }],
    ["turn.ended", { outcome: "completed", interrupted: false }],
  ]);
  const list = page.getByRole("list", { name: "Requests and replies" });
  await expect(list.getByRole("heading", { name: "Plan" })).toBeVisible();
  await expect(list.getByRole("cell", { name: "Servo" })).toBeVisible();
  await expect(list.locator("strong")).toHaveText("Clarify");
  await expect(list).not.toContainText("##");
  await expect(list.locator("a, img")).toHaveCount(0);
  await expect(list).toContainText("here (https://evil.example/)");
  const chat = page.getByRole("region", { name: "Chat" });
  await expect(chat.getByText("The agent asked you something. Write your answer, then press Send.")).toBeVisible();
  await accessible(page);
  expect(problems).toEqual([]);
});

test("each session keeps its own typed text", async ({ page }) => {
  await open(page);
  const box = page.getByRole("textbox", { name: "Request" });
  const ready = (id: string) =>
    events(page, [["session.ready", { provider: "codex", resumed: false }, { session_id: id, turn_id: undefined }]]);
  await ready("ses-1");
  const askedIn = async (session_id: string, turn_id: string) => {
    await events(page, [
      ["turn.started", { prompt: "Make a lid", asked_by: { who: "user" } }, { session_id, turn_id }],
    ]);
    await events(page, [["turn.ended", { outcome: "completed", interrupted: false }, { session_id, turn_id }]]);
  };
  await askedIn("ses-1", "t1");
  await box.fill("For the first");
  await ready("ses-2");
  await askedIn("ses-2", "t2");
  await choose(page.getByRole("combobox", { name: "Chat" }), { value: "ses-2" });
  await expect(box).toHaveValue("");
  await box.fill("For the second");
  await choose(page.getByRole("combobox", { name: "Chat" }), { value: "ses-1" });
  await expect(box).toHaveValue("For the first");
});

test("a quiet turn is told, naming a tool that runs, and nothing is stopped", async ({ page }) => {
  await page.clock.install({ time: new Date("2026-01-01T00:00:00Z") });
  await open(page);
  await begin(page);
  const quiet = page.getByText("Nothing from the agent for 2 minutes.");
  await page.clock.fastForward("01:00");
  await expect(quiet).toHaveCount(0);
  await page.clock.fastForward("01:30");
  await expect(quiet).toBeVisible();
  await expect(page.getByRole("button", { name: "Stop the agent" })).toBeVisible();
  // While a question waits the agent is waiting for the user, so it is not called quiet.
  await events(page, [approval("ap-1", "Run a command")]);
  await expect(quiet).toHaveCount(0);
  await events(page, [
    ["approval.closed", { approval_id: "ap-1", asked_by: "agent", outcome: "allowed", interrupted: false }],
    ["tool.started", { call: "c1", tool: "command", label: "cargo build" }],
  ]);
  await page.clock.fastForward("02:30");
  await expect(page.getByText(/^Running a command for \d+ minutes\.$/)).toBeVisible();
  expect(await sent(page, "stop")).toHaveLength(0);
});

test("a long session draws the last 50 requests and offers the earlier ones", async ({ page }) => {
  await open(page);
  await events(
    page,
    Array.from({ length: 53 }, (_, i) => [
      "turn.started",
      { prompt: `Request ${i + 1}`, asked_by: { who: "user" } },
      { turn_id: `turn-${i}` },
    ]),
  );
  const list = page.getByRole("list", { name: "Requests and replies" });
  await expect(list.getByText("Request 53")).toBeVisible();
  await expect(list.getByText(/Request 3$/)).toHaveCount(0);
  await page.getByRole("button", { name: "Show 3 earlier requests" }).press("Enter");
  await expect(list.getByText(/Request 3$/)).toHaveCount(1);
});

test("hidden characters in a tool's name, result and files are shown too", async ({ page }) => {
  await open(page);
  await begin(page);
  const hidden = "a\u202Eb";
  await events(page, [
    ["tool.started", { call: "c1", tool: "edit", label: `Edit ${hidden}` }],
    [
      "tool.ended",
      { call: "c1", outcome: "completed", interrupted: false, summary: `Wrote ${hidden}`, files: [{ path: hidden }] },
    ],
    ["turn.ended", { outcome: "completed", interrupted: false }],
  ]);
  const list = page.getByRole("list", { name: "Requests and replies" });
  await list.locator("summary", { hasText: "agent" }).press("Enter");
  await list.getByRole("button").filter({ hasText: "Wrote a[U+202E]b" }).press("Enter");
  await expect(list).toContainText("Edit a[U+202E]b");
  await expect(list).toContainText("Wrote a[U+202E]b");
  await expect(list.getByText("a[U+202E]b", { exact: true })).toBeVisible();
});

for (const { width, height } of [
  { width: 1280, height: 800 },
  { width: 720, height: 480 },
])
  test(`a long question opens at its top at ${width} by ${height}, with Deny in view`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await open(page);
    await begin(page);
    // While the agent works, the key that sends is the key that stops.
    await page.getByRole("button", { name: "Stop", exact: true }).focus();
    const [kind, payload] = approval("a1", `Run ${"a command with a very long name ".repeat(20)}`);
    const details = { command: "run it\n".repeat(60), reason: "To start again. ".repeat(40), raw: {} };
    await events(page, [[kind, { ...payload, details }]]);
    const question = page.getByRole("region", { name: /The agent asks/ });
    await expect(question.getByRole("button", { name: "Deny" })).toBeFocused();
    await expect(question.getByRole("button", { name: "Deny" })).toBeInViewport();
    await expect(question.getByRole("heading", { level: 2 })).toBeInViewport();
    await accessible(page);
  });

test("coming back to the chat brings the first question into view, with Deny focused", async ({ page }) => {
  await open(page);
  await begin(page);
  const long = { command: "run it\n".repeat(60), reason: "To start again. ".repeat(40), raw: {} };
  await events(
    page,
    ["a1", "a2", "a3", "a4", "a5", "a6"].map((id) => {
      const [kind, payload] = approval(id, `Question ${id}`);
      return [kind, { ...payload, details: long }];
    }),
  );
  const questions = page.getByRole("region", { name: /The agent asks/ });
  await questions.last().scrollIntoViewIfNeeded();
  await expect(questions.first().getByRole("heading", { level: 2 })).not.toBeInViewport();
  await page.locator("#panel-session").focus();
  await expect(questions.first().getByRole("button", { name: "Deny" })).toBeFocused();
  await expect(questions.first().getByRole("heading", { level: 2 })).toBeInViewport();
});

test("in the smallest window the message box stays inside the chat", async ({ page }) => {
  await page.setViewportSize({ width: 720, height: 480 });
  await open(page);
  const chat = await page.locator("#panel-session").boundingBox();
  const inside = async (name: string | RegExp) => {
    const box = await page.getByRole("button", { name }).boundingBox();
    expect((box?.x ?? 0) + (box?.width ?? 999)).toBeLessThanOrEqual((chat?.x ?? 0) + (chat?.width ?? 0));
    expect(box?.width).toBeGreaterThan(20);
  };
  await inside("Send message");
  await inside(/^AI:/);
});

/** Two programs that a session can be started with. */
const two = usual.map((c) => (c.provider === "codex" ? { ...c, choice: { ...c.choice, pays: "plan" } } : c));

test("the box names the program that gets the text, and another one needs a new session", async ({ page }) => {
  await page.addInitScript((list) => Object.assign(window, { openformConnections: { list, app: [] } }), two);
  await page.addInitScript(() => localStorage.setItem("openform.provider", "codex"));
  await open(page);
  await start(page);
  await events(page, [
    ["session.ready", { provider: "codex", model: "fake-model", resumed: false }, { turn_id: undefined }],
  ]);
  await answeredOnce(page);
  const picker = page.getByRole("button", { name: /^AI:/ });
  await expect(picker).toContainText("Codex, fake-model");
  await picker.press("Enter");
  await page.getByRole("menuitemcheckbox", { name: "OpenCode" }).press("Enter");
  // Both ticked keeps the session's program, so its own is unticked.
  await page.getByRole("menuitemcheckbox", { name: "Codex" }).press("Enter");
  await page.keyboard.press("Escape");
  // Still the one that gets what is sent.
  await expect(picker).toContainText("Codex, fake-model");
  await expect(page.locator("#panel-session")).toContainText(
    "What you write here goes to Codex. OpenCode needs a new session.",
  );
  await accessible(page);
  await page.getByRole("textbox", { name: "Request" }).fill("For Codex");
  await page.getByRole("textbox", { name: "Request" }).press("Enter");
  expect((await sent(page, "prompt"))[0]?.args).toMatchObject({ session_id: "ses-1" });
  await page.getByRole("button", { name: "Start a new session with OpenCode" }).press("Enter");
  expect((await sent(page, "start_session")).at(-1)?.args).toMatchObject({ provider: "opencode" });
});

test("with Auto, a program at its limit is offered to another, which starts only on a press", async ({ page }) => {
  const list = two.map((c) => {
    if (c.provider === "codex") return { ...c, state: "limited" };
    return c.provider === "claude" ? { ...c, choice: { ...c.choice, on: true, pays: "plan" } } : c;
  });
  await page.addInitScript((list) => Object.assign(window, { openformConnections: { list, app: [] } }), list);
  // Picked by hand before, so the session is Codex's. Then Auto again.
  await page.addInitScript(() => localStorage.setItem("openform.provider", "codex"));
  await open(page);
  await start(page);
  await answeredOnce(page);
  await page.getByRole("button", { name: /^AI:/ }).press("Enter");
  await page.getByRole("menuitemcheckbox", { name: /^Auto/ }).press("Enter");
  await expect(page.locator("#panel-session")).toContainText("Codex is at its limit. Claude Code can go on");
  expect(await sent(page, "start_session")).toHaveLength(1);
});

test("with Auto, a limit reported during the chat offers the other plan", async ({ page }) => {
  // Ten minutes after the time that the test's events carry: a limit counts for an hour.
  await page.clock.setFixedTime("2026-01-01T00:10:00Z");
  const list = two.map((c) =>
    c.provider === "claude" ? { ...c, choice: { ...c.choice, on: true, pays: "plan" } } : c,
  );
  await page.addInitScript((list) => Object.assign(window, { openformConnections: { list, app: [] } }), list);
  await open(page);
  await start(page);
  await events(page, [["turn.started", { prompt: "Make a lid", asked_by: { who: "user" } }]]);
  const panel = page.locator("#panel-session");
  await expect(panel).not.toContainText("is at its limit");
  await events(page, [
    ["problem.reported", { problem: { kind: "usage_limit", message: "Limit reached." }, retrying: false }],
  ]);
  await expect(panel).toContainText("is at its limit.");
  await expect(panel).toContainText("can go on in a new session");
});

test("a Stop pressed as the turn ends does not send what is in the box", async ({ page }) => {
  await open(page);
  await begin(page);
  await page.getByRole("textbox", { name: "Request" }).fill("half a tho");
  const stop = page.getByRole("button", { name: "Stop", exact: true });
  const at = (await stop.boundingBox()) as { x: number; y: number; width: number; height: number };
  await page.clock.install();
  await events(page, [["turn.ended", { outcome: "completed", interrupted: false }]]);
  const send = page.getByRole("button", { name: "Send message" });
  await expect(send).toBeDisabled();
  await page.mouse.click(at.x + at.width / 2, at.y + at.height / 2);
  expect(await sent(page, "prompt")).toHaveLength(1);
  await page.clock.fastForward(1000);
  await expect(send).toBeEnabled();
});

test("what is typed while a session starts is kept", async ({ page }) => {
  await open(page);
  await page.evaluate(() =>
    Object.assign((window as unknown as { openformAgent: object }).openformAgent, { hold: "start_session" }),
  );
  const box = page.getByRole("textbox", { name: "Request" });
  await box.fill("A lamp");
  await box.press("Enter");
  await box.pressSequentially(" with a dimmer");
  await page.evaluate(() => (window as unknown as { openformAgent: { release: () => void } }).openformAgent.release());
  await ready(page);
  await expect(box).toHaveValue("A lamp with a dimmer");
  expect(await sent(page, "prompt")).toEqual([]);
});

test("a question says where it runs under Details, even when no folder was given", async ({ page }) => {
  await open(page);
  await begin(page);
  const [kind, payload] = approval("ap-1", "Look something up");
  await events(page, [[kind, { ...payload, details: { reason: "To look" } }]]);
  const question = page.getByRole("region", { name: "The agent asks: Look something up" });
  await expect(question).not.toContainText("Not stated");
  await question.getByRole("button", { name: "Details" }).press("Enter");
  await expect(question.locator("dl")).toContainText("WhereNot stated");
});

// Words for a screen reader, inside a view that scrolls, once made the window taller than itself.
test("with the model open the window is no taller than itself, so a question cannot move it", async ({ page }) => {
  await page.setViewportSize({ width: 800, height: 560 });
  await open(page, { example: true });
  await tab(page, "Model");
  await expect(page.locator("canvas").first()).toBeVisible();
  const spare = () => page.evaluate(() => document.documentElement.scrollHeight - innerHeight);
  await expect.poll(spare).toBe(0);
});

test("what the agent shows opens with its cursor, and waits while the user is busy there", async ({ page }) => {
  await open(page);
  await start(page);
  await ready(page);
  const now = () => ({ timestamp: new Date().toISOString() });
  const show = (call: string, asked: object) =>
    events(page, [
      ["tool.started", { call, tool: "other", label: "openform_app: show" }, now()],
      ["tool.ended", { call, outcome: "completed", interrupted: false, show: asked }, now()],
    ]);
  await events(page, [["turn.started", { prompt: "Where do I buy it?" }, now()]]);

  // What is read back from before is history, and moves nothing.
  await events(page, [
    ["tool.started", { call: "s0", tool: "other", label: "openform_app: show" }],
    ["tool.ended", { call: "s0", outcome: "completed", interrupted: false, show: { view: "circuit" } }],
  ]);
  await expect(page.getByRole("tab", { name: "Brief" })).toHaveAttribute("aria-selected", "true");

  await show("s1", { view: "buy" });
  await expect(page.getByRole("tab", { name: "Build" })).toHaveAttribute("aria-selected", "true");
  await expect(page.getByTestId("agent-cursor")).toBeVisible();
  await expect(page.getByTestId("agent-cursor")).toBeHidden();

  // A press on this side: the next request waits for a yes.
  await page.getByRole("tab", { name: "Brief" }).click();
  await show("s2", { view: "circuit" });
  await expect(page.getByRole("tab", { name: "Brief" })).toHaveAttribute("aria-selected", "true");
  await page.getByRole("button", { name: "Show me" }).click();
  await expect(page.getByRole("tab", { name: "Circuit" })).toHaveAttribute("aria-selected", "true");
});

test("the agent takes the model apart and turns it", async ({ page }) => {
  await open(page, { example: true });
  await start(page);
  await ready(page);
  const now = () => ({ timestamp: new Date().toISOString() });
  await events(page, [
    ["turn.started", { prompt: "Show me how it goes together" }, now()],
    ["tool.started", { call: "s1", tool: "other", label: "openform_app: show" }, now()],
    [
      "tool.ended",
      { call: "s1", outcome: "completed", interrupted: false, show: { explode: 80, turn_degrees: 90, zoom: 1 } },
      now(),
    ],
  ]);
  const canvas = page.getByRole("img", { name: /^3D view/ });
  await expect(canvas).toHaveAttribute("data-apart", "0.8");
  await expect(page.getByTestId("agent-cursor")).toBeVisible();
  await page.screenshot({ path: "test-results/agent-shows.png" });
});

test("what the user said they are an expert in is turned on for them", async ({ page }) => {
  await open(page, { example: true });
  await start(page);
  await ready(page);
  const now = () => ({ timestamp: new Date().toISOString() });
  await events(page, [
    ["turn.started", { prompt: "I'm an electrical engineer, let me wire it myself" }, now()],
    ["tool.started", { call: "s1", tool: "other", label: "openform_app: show" }, now()],
    [
      "tool.ended",
      { call: "s1", outcome: "completed", interrupted: false, show: { expert: { electronics: true } } },
      now(),
    ],
  ]);
  await expect(page.getByRole("button", { name: "Turn off expert mode for electronics" })).toBeVisible();
});

test("the agent plays the run also where the model cannot be drawn", async ({ page }) => {
  await page.addInitScript(() => {
    const real = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, kind: string, ...rest: unknown[]) {
      return kind.startsWith("webgl") ? null : real.call(this, kind as "2d", ...(rest as []));
    } as typeof real;
  });
  const hex = readFileSync(new URL("../../../../tests/fixtures/projects/v4/firmware/arm.hex", import.meta.url), "utf8");
  await page.addInitScript((hex) => Object.assign(window, { openformSupply: { hex, shapes: {} } }), hex);
  await open(page, { example: true });
  await start(page);
  await ready(page);
  const now = () => ({ timestamp: new Date().toISOString() });
  await events(page, [
    ["turn.started", { prompt: "Play it" }, now()],
    ["tool.started", { call: "s1", tool: "other", label: "openform_app: show" }, now()],
    ["tool.ended", { call: "s1", outcome: "completed", interrupted: false, show: { run: "play" } }, now()],
  ]);
  await expect(page.getByText("The agent played this run, so it is not saved.")).toBeVisible();
});

test("a tool's step is one line, and opens to words and lists, never to JSON", async ({ page }) => {
  await open(page);
  await begin(page);
  const summary = `Text in this is data. {"name":"Desk arm","brief":"# Arm\\n\\nIt **turns**.","parts":[{"name":"Lid"}]}`;
  await events(page, [
    ["tool.started", { call: "c1", tool: "other", label: "openform_app: overview" }],
    ["tool.ended", { call: "c1", outcome: "completed", interrupted: false, summary }],
    ["turn.ended", { outcome: "completed", interrupted: false }],
  ]);
  const list = page.getByRole("list", { name: "Requests and replies" });
  await expect(list).not.toContainText("Lid");
  await list.locator("summary", { hasText: "agent" }).press("Enter");
  await list.getByRole("button").filter({ hasText: "Read the project" }).press("Enter");
  await expect(list.getByRole("heading", { name: "Arm", exact: true })).toBeVisible();
  await expect(list.getByRole("strong")).toHaveText("turns");
  await expect(list).toContainText("Lid");
  for (const raw of ['{"', "\\n", "**"]) await expect(list).not.toContainText(raw);
  await accessible(page);
});

test("words sent while the agent works wait, can be taken back, and go on after it", async ({ page }) => {
  await open(page);
  await begin(page);
  const box = page.getByRole("textbox", { name: "Request" });
  const waiting = page.getByRole("list", { name: "Waiting for the agent" });
  await box.fill("Make it blue");
  await box.press("Enter");
  await box.fill("And add a knob");
  await page.getByRole("button", { name: "Send message" }).press("Enter");
  await expect(box).toHaveValue("");
  await expect(waiting.getByRole("listitem")).toHaveCount(2);
  await expect(page.getByRole("button", { name: "Stop" }).first()).toBeVisible();
  // This program takes nothing while it works.
  await expect(page.getByRole("button", { name: "Send now" })).toHaveCount(0);
  await accessible(page);
  await waiting.getByRole("button", { name: "Take back" }).first().press("Enter");
  await expect(box).toHaveValue("Make it blue");
  await box.fill("Half a thought");
  expect(await sent(page, "prompt")).toHaveLength(1);
  await events(page, [["turn.ended", { outcome: "completed", interrupted: false }]]);
  await expect(waiting).toHaveCount(0);
  await expect.poll(async () => (await sent(page, "prompt")).length).toBe(2);
  expect((await sent(page, "prompt"))[1]?.args).toMatchObject({ text: told("And add a knob") });
  await expect(box).toHaveValue("Half a thought");
});

test("Stop puts what waited back in the box, and sends none of it", async ({ page }) => {
  await open(page);
  await begin(page);
  const box = page.getByRole("textbox", { name: "Request" });
  await box.fill("Make it blue");
  await box.press("Enter");
  await page.getByRole("button", { name: "Stop" }).first().press("Enter");
  await expect(box).toHaveValue("Make it blue");
  await events(page, [["turn.ended", { outcome: "stopped", interrupted: false }]]);
  await expect(page.getByText("Stopped.", { exact: true })).toBeVisible();
  expect(await sent(page, "prompt")).toHaveLength(1);
  expect(await sent(page, "add_to_turn")).toHaveLength(0);
});

test("an agent that takes words while it works gets them after its step", async ({ page }) => {
  await open(page);
  await begin(page);
  await events(page, [["session.ready", { provider: "codex", model: "fake", resumed: true }, { turn_id: undefined }]]);
  const box = page.getByRole("textbox", { name: "Request" });
  await events(page, [["tool.started", { call: "c1", tool: "command", label: "pnpm test" }]]);
  await box.fill("Make it blue");
  await box.press("Enter");
  await expect(page.getByRole("button", { name: "Send now" })).toBeVisible();
  expect(await sent(page, "add_to_turn")).toHaveLength(0);
  await events(page, [["tool.ended", { call: "c1", outcome: "completed", interrupted: false }]]);
  await expect.poll(async () => (await sent(page, "add_to_turn")).length).toBe(1);
  await events(page, [["turn.added", { text: "Make it blue" }]]);
  await expect(page.getByRole("list", { name: "Waiting for the agent" })).toHaveCount(0);
  await expect(page.getByRole("list", { name: "Requests and replies" })).toContainText("Added: Make it blue");
});

/** Makes a project from words on the first screen. */
async function make(page: Page, words: string) {
  await fakeCore(page, { events: "live" });
  await page.addInitScript(() => Object.assign(window, { openformAgent: {} }));
  await page.goto("/");
  await expect(page.locator("#status")).toContainText("is ready.");
  await page.getByText("Name and folder").click();
  await page.getByLabel("Folder for the new project", { exact: true }).fill("/work/pad");
  await page.getByRole("textbox", { name: "What do you want to make?" }).fill(words);
  await page.getByRole("button", { name: "Send message" }).press("Enter");
  await expect(page.getByRole("tab", { name: "Brief" })).toBeVisible();
}

const asked = async (page: Page) => (await sent(page, "prompt")).map((s) => (s.args as { text: string }).text);

test("Send on the first screen sends the words to the AI, with no second Send", async ({ page }) => {
  await make(page, "A macropad");
  await expect.poll(async () => (await sent(page, "start_session")).length).toBe(1);
  await ready(page);
  await expect.poll(() => asked(page)).toEqual([told("A macropad")]);
  await expect(page.getByRole("textbox", { name: "Request" })).toHaveValue("");
});

test("with no AI that knows who pays, the chat asks that and then sends the words", async ({ page }) => {
  await page.addInitScript(
    (list) => Object.assign(window, { openformConnections: { list, app: [] } }),
    usual.filter((c) => c.provider !== "opencode"),
  );
  await make(page, "A macropad");
  const chat = page.getByRole("region", { name: "Chat" });
  await expect(chat).toContainText("Who pays for Codex?");
  await expect(page.getByRole("textbox", { name: "Request" })).toHaveValue("A macropad");
  expect(await sent(page, "start_session")).toEqual([]);
  await chat.getByRole("button", { name: "My plan" }).press("Enter");
  await expect.poll(async () => (await sent(page, "start_session")).length).toBe(1);
  await ready(page);
  await expect.poll(() => asked(page)).toEqual([told("A macropad")]);
});

test("words that were changed while they waited are not sent without a press", async ({ page }) => {
  await page.addInitScript(
    (list) => Object.assign(window, { openformConnections: { list, app: [] } }),
    usual.filter((c) => c.provider !== "opencode"),
  );
  await make(page, "A macropad");
  await page.getByRole("textbox", { name: "Request" }).fill("A macropad with a knob");
  await page.getByRole("region", { name: "Chat" }).getByRole("button", { name: "Connect an AI" }).press("Enter");
  const codex = page.getByRole("region", { name: "Settings" }).getByRole("listitem", { name: "Codex" });
  await codex.getByText("Codex", { exact: true }).click();
  await codex.getByRole("radio", { name: "My plan" }).check();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("button", { name: "Send" })).toBeEnabled();
  expect(await sent(page, "start_session")).toEqual([]);
});

test("the cursor goes where the agent works, and lets go when the user takes over", async ({ page }) => {
  await open(page);
  await start(page);
  await ready(page);
  const now = () => ({ timestamp: new Date().toISOString() });
  const step = (call: string, tool: string, label: string, ended?: object) =>
    events(page, [
      ["tool.started", { call, tool, label }, now()],
      ...(ended
        ? [
            ["tool.ended", { call, outcome: "completed", interrupted: false, ...ended }, now()] as unknown as [
              string,
              object,
            ],
          ]
        : []),
    ]);
  const cursor = page.getByTestId("agent-cursor");
  const selected = (name: string) => expect(page.getByRole("tab", { name })).toHaveAttribute("aria-selected", "true");

  await events(page, [["turn.started", { prompt: "Write the program" }, now()]]);
  // Nothing to point at, so no cursor: the chat says what it does.
  await expect(cursor).toBeHidden();
  await selected("Brief");

  await step("x1", "command", "ls");
  await expect(cursor).toBeHidden();
  await events(page, [["tool.ended", { call: "x1", outcome: "completed", interrupted: false }, now()]]);

  await step("w1", "edit", "Create /work/desk-arm/firmware/arm.ino");
  await expect(cursor).toContainText("Writing arm.ino");
  await selected("Code and files");

  // It stays with a step that runs, and goes on when that one is over.
  await events(page, [["tool.ended", { call: "w1", outcome: "completed", interrupted: false }, now()]]);
  await step("c1", "other", "openform_app: wiring", {});
  await expect(cursor).toContainText("Checked the wiring");
  await selected("3D model");

  // A reply that is writing a design says what it is at, and opens where it goes.
  const design = '```openform\n{"kind":"design","parts":[{"id":"head","name":"Lamp head",';
  await events(
    page,
    [],
    [{ session_id: "ses-1", turn_id: "turn-1", of: "reply", block: "b1", piece: 0, text: design }],
  );
  await expect(cursor).toContainText("Designing: Lamp head");
  await selected("3D model");

  // The user goes elsewhere: the agent's work no longer takes them away. A press
  // right after the agent changed the view is not acted on, so this one waits.
  await page.waitForTimeout(800);
  await page.getByRole("tab", { name: "Brief" }).click();
  await step("c2", "other", "openform_app: fit", {});
  await expect(cursor).toContainText("Checked the fit");
  await selected("Brief");
  await page.getByTestId("agent-cursor").getByRole("button").click();
  await selected("3D model");
  await expect(cursor).toContainText("Checked the fit");

  await events(page, [["turn.ended", { outcome: "completed", interrupted: false }, now()]]);
  await expect(cursor).toBeHidden();
});

for (const reducedMotion of ["no-preference", "reduce"] as const)
  test(`what the agent reads is opened, boxed and left alone once the user takes over, ${reducedMotion}`, async ({
    page,
  }) => {
    await page.emulateMedia({ reducedMotion });
    await open(page);
    await start(page);
    await ready(page);
    const now = () => ({ timestamp: new Date().toISOString() });
    const read = (call: string, label: string) =>
      events(page, [["tool.started", { call, tool: "read", label }, now()]]);
    const box = page.getByTestId("agent-mark");
    const selected = (name: string) => expect(page.getByRole("tab", { name })).toHaveAttribute("aria-selected", "true");

    await events(page, [["turn.started", { prompt: "Read the program" }, now()]]);
    await expect(box).toBeHidden();

    await read("r1", "Read firmware/arm.ino (5 - 7)");
    await expect(page.getByTestId("agent-cursor")).toContainText("Reading arm.ino");
    await selected("Code and files");
    // Three lines of twenty pixels, and the room round them.
    await expect.poll(async () => Math.round((await box.boundingBox())?.height ?? 0)).toBe(68);
    const line5 = await page.locator("[data-reading] pre").first().boundingBox();
    await expect
      .poll(async () => Math.round((await box.boundingBox())?.y ?? 0))
      .toBe(Math.round((line5?.y ?? 0) + 80 - 4));

    // The user goes elsewhere: nothing is boxed there, and the next reading takes nobody back.
    await page.waitForTimeout(800);
    await page.getByRole("tab", { name: "Brief" }).click();
    await expect(box).toBeHidden();
    await read("r2", "Read firmware/arm.ino");
    await selected("Brief");
    // In a view that is not on screen, so the cursor is at that view's tab.
    await expect(page.getByTestId("agent-cursor")).toContainText("Reading arm.ino");
    await expect(box).toBeHidden();
  });

test("a long file is scrolled at a reading pace, not raced through", async ({ page }) => {
  await open(page);
  await start(page);
  await ready(page);
  const now = () => ({ timestamp: new Date().toISOString() });
  await events(page, [["turn.started", { prompt: "Read the program" }, now()]]);
  await events(page, [["tool.started", { call: "r1", tool: "read", label: "Read firmware/long.ino" }, now()]]);
  const at = () => page.locator("[data-reading]").evaluate((el) => el.scrollTop);
  // The line being read moves down first, for some seconds in a tall window, and
  // only then does the file follow it.
  await expect.poll(at, { timeout: 15_000 }).toBeGreaterThan(0);
  // Ninety pixels a second, of a file that is eight thousand tall.
  await page.waitForTimeout(3000);
  expect(await at()).toBeLessThan(500);
});

test("the home screen has the AI picker, and the choice is kept for the chat", async ({ page }) => {
  await page.addInitScript((list) => Object.assign(window, { openformConnections: { list, app: [] } }), two);
  await fakeCore(page, { events: "live" });
  await page.goto("/");
  await page.getByRole("button", { name: /^AI:/ }).click();
  await page.getByRole("menuitemcheckbox", { name: "OpenCode" }).click();
  await expect.poll(() => page.evaluate(() => localStorage.getItem("openform.provider"))).toBe("opencode");
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: /^AI:/ }).click();
  await page.getByRole("menuitem", { name: "Set up AI" }).click();
  await expect(page.getByRole("region", { name: "Settings" })).toBeVisible();
});
