import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { connection, usual } from "./fake-connections";
import { fakeCore, sent } from "./fake-core";
import { notifications } from "./panel";

/** As on a computer where none was connected yet. */
const list = [
  connection(),
  connection({ provider: "claude", title: "Claude Code", facts: { takes_key: false, can_sign_in: false } }),
  connection({ provider: "opencode", title: "OpenCode", state: "not_installed", facts: { asks_who_pays: false } }),
  ...usual.slice(3),
].map((c) => ({ ...c, connected: false }));

async function open(page: Page, given = list) {
  const problems: string[] = [];
  page.on("console", (m) => {
    if (m.type() === "error") problems.push(m.text());
  });
  page.on("pageerror", (e) => problems.push(e.message));
  await page.addInitScript((list) => Object.assign(window, { openformConnections: { list, app: [] } }), given);
  await fakeCore(page, {});
  await page.goto("/");
  await expect(page.locator("#status")).toContainText("is ready.");
  await page.getByRole("button", { name: "Settings" }).click();
  await expect(page.getByRole("region", { name: "Settings" })).toBeVisible();
  await unfold(page);
  return problems;
}

/** Opens the row of every program, which starts shut. */
async function unfold(page: Page) {
  const rows = page.getByRole("list", { name: "Connections" }).locator("> li > details");
  await expect(rows.first()).toBeVisible();
  for (const row of await rows.all())
    if ((await row.getAttribute("open")) === null) await row.locator("> summary").click();
  for (const more of await rows.locator("> div > details > summary").all()) await more.click();
}

const card = (page: Page, name: string) => page.getByRole("listitem", { name });
const commands = async (page: Page) =>
  (
    await Promise.all(["check_connection", "sign_in", "sign_out", "choose_connection"].map((c) => sent(page, c)))
  ).flat();

async function accessible(page: Page) {
  // Allow is switched on a moment after a question arrives, and is still pale while it fades in.
  for (const button of await page.getByRole("button", { name: "Allow once" }).all()) await expect(button).toBeEnabled();
  // A button that was just enabled is still on its way from pale to its own color.
  await page.evaluate(() =>
    Promise.allSettled(
      document
        .getAnimations()
        .filter((a) => a instanceof CSSTransition)
        .map((a) => a.finished.catch(() => undefined)),
    ),
  );
  const { violations } = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"])
    .analyze();
  expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join(", ")}`)).toEqual([]);
}

/** Changes what the core holds, then tells of it in openform's own stream. */
async function tell(page: Page, change: object, events: [string, object][]) {
  await page.evaluate(
    ({ change, events }) => {
      const w = window as unknown as {
        openformConnections: { list: object[]; app: object[] };
        fake: { tell: (batch: unknown) => void };
      };
      Object.assign(w.openformConnections.list[0] as object, change);
      const app = w.openformConnections.app;
      const more = events.map(([kind, payload], at) => ({
        event_id: `ev-${app.length + at + 1}`,
        sequence: app.length + at + 1,
        timestamp: "2026-12-27T14:00:00Z",
        source: "test",
        schema_version: 1,
        kind,
        payload,
      }));
      app.push(...more);
      w.fake.tell({ stream: { stream: "app" }, events: more, previews: [], head: app.length });
    },
    { change, events },
  );
}

test("no payer is chosen for the user, and nothing is checked or turned on by looking", async ({ page }) => {
  const problems = await open(page);
  const codex = card(page, "Codex");
  await expect(codex).toContainText("Not checked");
  await expect(codex).toContainText("Choose how it is paid for.");
  await expect(codex.getByRole("radio", { name: "My plan" })).not.toBeChecked();
  await expect(codex.getByRole("radio", { name: "An API key" })).not.toBeChecked();
  await expect(codex).toContainText("A test sends one short request, which uses your plan or your key.");
  await expect(codex.getByRole("button", { name: "Check: Codex" })).toHaveCount(0);
  await expect(codex.getByRole("button", { name: "Test with a short request: Codex" })).toHaveCount(0);
  expect(await commands(page)).toEqual([]);
  // Turning one on says nothing about who pays.
  await card(page, "Grok Build").getByRole("button", { name: "Turn on: Grok Build" }).press("Enter");
  await expect(card(page, "Grok Build")).toContainText("Choose how it is paid for.");
  expect((await sent(page, "choose_connection"))[0]?.args).toEqual({
    provider: "grok",
    choice: { on: true, accepts_plan_risk: false, crew_on_plan: false },
  });
  await accessible(page);
  expect(problems).toEqual([]);
});

test("after choosing, a check and a test are each a press", async ({ page }) => {
  const problems = await open(page);
  const codex = card(page, "Codex");
  await codex.getByRole("radio", { name: "My plan" }).check();
  await expect(codex).toContainText("which uses your plan.");
  await codex.getByRole("button", { name: "Check: Codex" }).press("Enter");
  await expect(codex).toContainText("Ready");
  await expect(codex).toContainText("Checked ");
  await expect(codex).toContainText("Signed in.");
  await codex.getByRole("button", { name: "Test with a short request: Codex" }).press("Enter");
  await expect(codex).toContainText("Its answer: ready");
  await codex.getByRole("radio", { name: "An API key" }).check();
  await expect(codex).toContainText("charged to your key.");
  await expect.poll(async () => (await sent(page, "check_connection")).length).toBe(4);
  expect((await sent(page, "check_connection")).map((s) => s.args)).toEqual([
    // Saying who pays checks by itself.
    { provider: "codex", ask_ai: false },
    { provider: "codex", ask_ai: false },
    { provider: "codex", ask_ai: true },
    // And so does saying it anew.
    { provider: "codex", ask_ai: false },
  ]);
  await codex.getByText("What it needs, costs and who sees your data").press("Enter");
  await expect(codex).toContainText("Its maker gets your prompts.");
  await accessible(page);
  expect(problems).toEqual([]);
});

test("what cannot be done is not offered, and says so", async ({ page }) => {
  await open(page);
  // The list is there first, or a count of nothing would say nothing.
  const claude = card(page, "Claude Code");
  await expect(claude).toContainText("Not checked");
  await claude.getByRole("radio", { name: "My plan" }).check();
  await expect(claude.getByRole("radio", { name: "An API key" })).toHaveCount(0);
  await expect(claude).toContainText("openform cannot keep a key for it yet.");
  await expect(claude).toContainText("Sign in within the program.");
  await expect(claude.getByRole("button", { name: /Sign in/ })).toHaveCount(0);
  const opencode = card(page, "OpenCode");
  await expect(opencode).toContainText("Not installed");
  await expect(opencode).toContainText("Each of its models has its own way of being paid for");
  await expect(opencode.getByRole("radio")).toHaveCount(0);
  await expect(opencode.getByRole("button", { name: /Check|Test with|Sign/ })).toHaveCount(0);
  const grok = card(page, "Grok Build");
  await expect(grok).toContainText("Off");
  await expect(grok).toContainText("Its terms were not read.");
  await expect(grok.getByRole("button", { name: "Check: Grok Build" })).toHaveCount(0);
});

test("a crew may use the plan only after a press", async ({ page }) => {
  await open(page);
  const gemini = card(page, "Gemini (Antigravity)");
  await gemini.getByRole("button", { name: "Turn on: Gemini (Antigravity)" }).press("Enter");
  const crew = gemini.getByRole("checkbox", { name: /A crew may use my plan/ });
  await expect(crew).not.toBeChecked();
  await expect(gemini).toContainText("The risk is to your account.");
  await crew.check();
  await expect(crew).toBeChecked();
  expect((await sent(page, "choose_connection")).at(-1)?.args).toEqual({
    provider: "gemini",
    choice: { on: true, accepts_plan_risk: false, crew_on_plan: true },
  });
});

test("a sign-in is a press, and a failure is said", async ({ page }) => {
  await open(page, [connection({ state: "signed_out", choice: { pays: "plan" } }), ...list.slice(1)]);
  const codex = card(page, "Codex");
  await page.evaluate(() => Object.assign(window.openformConnections ?? {}, { refuse: "sign_in" }));
  await codex.getByRole("button", { name: "Sign in: Codex" }).press("Enter");
  await expect(codex.getByRole("alert")).toHaveText("The program did not start. Try again.");
  await expect(codex.getByRole("button", { name: "Sign in: Codex" })).toBeEnabled();
});

test("openform's own question is asked here, and the card follows the answer", async ({ page }) => {
  const problems = await open(page);
  const codex = card(page, "Codex");
  await expect(codex).toContainText("Not checked");
  const question = {
    approval_id: "ask-1",
    asked_by: "openform",
    title: "Start Codex",
    details: { reason: "To check that it works", raw: {} },
    choices: ["allow_once", "refuse"],
  };
  await tell(page, { busy: "checking" }, [
    ["connection.changed", { provider: "codex" }],
    ["approval.requested", question],
  ]);
  await expect(codex.getByRole("status")).toHaveText("Checking…");
  await expect(codex.getByRole("button", { name: "Turn off: Codex" })).toBeEnabled();
  const asks = page.getByRole("region", { name: "openform asks: Start Codex" });
  await expect(asks.getByRole("button", { name: "Deny" })).toBeFocused();
  await accessible(page);
  await asks.getByRole("button", { name: "Allow once" }).click();
  expect((await sent(page, "answer"))[0]?.args).toEqual({ approval_id: "ask-1", decision: "allow_once" });
  await tell(page, { busy: undefined, state: "ready" }, [
    ["approval.closed", { approval_id: "ask-1", asked_by: "openform", outcome: "allowed" }],
    ["connection.changed", { provider: "codex" }],
  ]);
  await expect(asks).toHaveCount(0);
  await expect(codex).toContainText("Ready");
  await expect(codex.getByRole("status")).toHaveCount(0);
  expect(problems).toEqual([]);
});

const typed = "made-up-key-0123456789";

test("a key is typed once, never shown again, and only the core gets it", async ({ page }) => {
  const facts = { keeps_key: true, can_sign_in: false };
  const problems = await open(page, [connection({ provider: "claude", title: "Claude Code", facts })]);
  const claude = card(page, "Claude Code");
  await claude.getByRole("radio", { name: "An API key" }).check();
  await expect(claude.getByRole("button", { name: "Check: Claude Code" })).toHaveCount(0);
  const field = claude.getByLabel("Your API key");
  await expect(field).toHaveAttribute("type", "password");
  await field.fill(typed);
  await accessible(page);
  await field.press("Enter");
  await expect(claude).toContainText("openform keeps a key for it, since ");
  await expect(claude.getByLabel("Another key")).toHaveValue("");
  expect((await sent(page, "keep_key")).map((s) => s.args)).toEqual([{ provider: "claude", key: typed }]);
  // Nothing tried it.
  expect(await sent(page, "check_connection")).toEqual([]);
  await expect(claude.getByRole("button", { name: "Check: Claude Code" })).toBeEnabled();
  const left = await page.evaluate(() =>
    [document.documentElement.outerHTML, JSON.stringify(localStorage), JSON.stringify(sessionStorage)].join(),
  );
  expect(left).not.toContain(typed);
  await accessible(page);
  await claude.getByRole("button", { name: "Remove the key: Claude Code" }).click();
  await expect(claude.getByLabel("Your API key")).toBeVisible();
  await expect(claude.getByRole("button", { name: "Check: Claude Code" })).toHaveCount(0);
  expect(problems).toEqual([]);
});

test("a key that is not kept is not left in the field, and the reason is said", async ({ page }) => {
  const facts = { keeps_key: true };
  await open(page, [connection({ provider: "claude", title: "Claude Code", choice: { pays: "key" }, facts })]);
  await page.evaluate(() => {
    (window as unknown as { openformConnections: { refuse: string } }).openformConnections.refuse = "keep_key";
  });
  const claude = card(page, "Claude Code");
  await claude.getByLabel("Your API key").fill(typed);
  await claude.getByRole("button", { name: "Keep the key" }).click();
  await expect(claude.getByRole("alert")).toBeVisible();
  await expect(claude.getByLabel("Your API key")).toHaveValue("");
  await expect(claude).not.toContainText("openform keeps a key for it");
});

test("a kept key can be removed also when the program is off or gone", async ({ page }) => {
  const facts = { keeps_key: true };
  const kept = { key_since: "2026-12-27T14:00:00Z", facts };
  await open(page, [
    connection({ provider: "claude", title: "Claude Code", choice: { on: false }, ...kept }),
    connection({ provider: "grok", title: "Grok Build", state: "not_installed", ...kept }),
    connection({ provider: "gemini", title: "Gemini", state: "not_supported", ...kept }),
  ]);
  // A program that is not here has its maker's page as its one line, and no more.
  await page.getByRole("button", { name: "Download here: Grok Build" }).click();
  expect((await sent(page, "get_program")).map((s) => s.args)).toEqual([{ program: "grok" }]);
  for (const name of ["Claude Code", "Grok Build", "Gemini"]) {
    await card(page, name)
      .getByRole("button", { name: `Remove the key: ${name}` })
      .press("Enter");
    await expect(card(page, name)).not.toContainText("openform keeps a key for it");
  }
  expect((await sent(page, "forget_key")).map((s) => s.args)).toEqual([
    { provider: "claude" },
    { provider: "grok" },
    { provider: "gemini" },
  ]);
});

test("a question that waits is shown outside Settings too, and leads back to it", async ({ page }) => {
  await open(page);
  await expect(card(page, "Codex")).toContainText("Not checked");
  const line = page.getByRole("button", { name: "Show the question" });
  await tell(page, { busy: "checking" }, [
    ["connection.changed", { provider: "codex" }],
    [
      "approval.requested",
      {
        approval_id: "ask-1",
        asked_by: "openform",
        title: "Start Codex",
        details: { raw: {} },
        choices: ["allow_once", "refuse"],
      },
    ],
  ]);
  // The screen that asks is open, so there is no second notice.
  await expect(line).toHaveCount(0);
  await page.keyboard.press("Escape");
  await notifications(page);
  await expect(line).toBeVisible();
  // While Settings still fades out, its colours are too weak for the check.
  await expect(page.getByRole("region", { name: "Settings" })).toHaveCount(0);
  await accessible(page);
  await line.press("Enter");
  await expect(page.getByRole("button", { name: "Deny" })).toBeFocused();
  await page.keyboard.press("Escape");
  await tell(page, { busy: undefined }, [
    ["approval.closed", { approval_id: "ask-1", asked_by: "openform", outcome: "refused" }],
    ["connection.changed", { provider: "codex" }],
  ]);
  await expect(line).toHaveCount(0);
});

test("a long question opens at its top, with Deny in view and focused", async ({ page }) => {
  await page.setViewportSize({ width: 720, height: 480 });
  await open(page);
  await expect(card(page, "Codex")).toContainText("Not checked");
  // The user is far down, as after a press on one of the last cards.
  await card(page, "Grok Build").scrollIntoViewIfNeeded();
  const long = `Start a program that says ${"a great deal about itself ".repeat(30)}`;
  await tell(page, { busy: "checking" }, [
    ["connection.changed", { provider: "codex" }],
    [
      "approval.requested",
      {
        approval_id: "ask-1",
        asked_by: "openform",
        title: long,
        details: { command: "run it\n".repeat(40), reason: "To check that it works ".repeat(20), raw: {} },
        choices: ["allow_once", "refuse"],
      },
    ],
  ]);
  const asks = page.getByRole("region", { name: /openform asks/ });
  await expect(asks.getByRole("button", { name: "Deny" })).toBeFocused();
  await expect(asks.getByRole("button", { name: "Deny" })).toBeInViewport();
  await expect(asks.getByRole("heading", { level: 2 })).toBeInViewport();
  await accessible(page);
});

test("a choice shows at once, while the list is still being read", async ({ page }) => {
  await open(page);
  const mine = card(page, "Codex").getByRole("radio", { name: "My plan" });
  await expect(mine).toBeVisible();
  // The next reading of the list takes its time.
  await page.evaluate(() => {
    const w = window as unknown as { __TAURI_INTERNALS__: { invoke: (name: string, args: unknown) => unknown } };
    const real = w.__TAURI_INTERNALS__.invoke;
    w.__TAURI_INTERNALS__.invoke = async (name, args) => {
      const command = (args as { request?: { command: string } }).request?.command;
      if (command === "read_connections") await new Promise((r) => setTimeout(r, 3000));
      return real(name, args);
    };
  });
  await mine.click();
  await expect(mine).toBeChecked({ timeout: 1000 });
  await expect(card(page, "Codex").getByRole("status")).toHaveText("Saving…");
});

test("a plan with a warning is chosen only by the button under the warning", async ({ page }) => {
  const facts = { keeps_key: true, can_sign_in: false, plan_warning: "That is not certain." };
  await open(page, [connection({ provider: "claude", title: "Claude Code", facts })]);
  const claude = card(page, "Claude Code");
  const plan = claude.getByRole("radio", { name: "My plan" });
  // The way without a doubt comes first.
  await expect(claude.getByRole("radio").first()).toHaveAccessibleName("An API key");
  await expect(claude).not.toContainText("That is not certain.");
  await plan.check();
  await expect(claude.getByRole("alert")).toContainText("That is not certain.");
  await accessible(page);
  await claude.getByRole("button", { name: "Do not use it: Claude Code" }).press("Enter");
  await expect(plan).not.toBeChecked();
  await plan.check();
  expect(await sent(page, "choose_connection")).toEqual([]);
  await claude.getByRole("button", { name: "Use my plan all the same: Claude Code" }).press("Enter");
  await expect(plan).toBeChecked();
  await expect(claude).toContainText("which uses your plan.");
  // And back, which takes no second press.
  await claude.getByRole("radio", { name: "An API key" }).check();
  await expect(claude.getByLabel("Your API key")).toBeVisible();
  expect((await sent(page, "choose_connection")).map((s) => s.args)).toEqual([
    { provider: "claude", choice: { on: true, crew_on_plan: false, pays: "plan", accepts_plan_risk: true } },
    { provider: "claude", choice: { on: true, crew_on_plan: false, pays: "key", accepts_plan_risk: false } },
  ]);
});

const program = (id: string, name: string, more: object = {}) => ({
  id,
  name,
  version: "1.2.3",
  licence: "Apache-2.0",
  programs: [{ name, version: "1.2.3", sha256: "a" }],
  hosts: ["registry.npmjs.org"],
  source: `https://example.org/${id}`,
  downloadBytes: 173_000_000,
  installedBytes: 496_000_000,
  state: "absent",
  receivedBytes: 0,
  leftoverBytes: 0,
  ...more,
});

/** With an engine manager that has these. */
async function withEngines(page: Page, given: typeof list, engines: object[]) {
  await page.addInitScript((list) => Object.assign(window, { openformEngines: { list, done: [] } }), engines);
  return open(page, given);
}
const pressed = (page: Page) => page.evaluate(() => window.openformEngines?.done);
const engine = (page: Page, id: string, change: object) =>
  page.evaluate(({ id, change }) => window.openformEngines?.change?.(id, change), { id, change });

test("a program that is missing is fetched with one press, and what comes next is said", async ({ page }) => {
  const missing = connection({ state: "not_installed", says: "openform did not find Codex.", gets: ["codex"] });
  const problems = await withEngines(
    page,
    [missing, ...list.slice(1)],
    [program("node", "Node"), program("codex", "Codex")],
  );
  const codex = card(page, "Codex");
  const get = codex.getByRole("button", { name: "Get Codex" });
  // The press is the yes, so all that the question would show is beside it.
  for (const words of ["Codex 1.2.3", "173 MB", "496 MB", "Apache-2.0", "https://example.org/codex", "npmjs.org"])
    await expect(codex).toContainText(words);
  await expect(codex).not.toContainText("example.org/node");
  // A program that openform has no download for has no such button.
  await expect(card(page, "OpenCode").getByRole("button", { name: /^Get/ })).toHaveCount(0);
  await accessible(page);
  expect(await pressed(page)).toEqual([]);

  await get.press("Enter");
  expect(await pressed(page)).toEqual(["install codex"]);
  await expect(codex.getByRole("progressbar", { name: "Downloading Codex" })).toBeVisible();
  // It can be stopped with the next press, and carried on with.
  const stop = codex.getByRole("button", { name: "Stop downloading" });
  await expect(stop).toBeFocused();
  await stop.press("Enter");
  await get.press("Enter");
  expect(await pressed(page)).toEqual(["install codex", "cancel codex", "install codex"]);

  await engine(page, "codex", { state: "failed", problem: "The download is not the file openform expects." });
  await expect(codex).toContainText("not the file openform expects");
  await get.press("Enter");
  await page.evaluate(() => {
    const w = window as unknown as { openformConnections: { list: object[] } };
    Object.assign(w.openformConnections.list[0] as object, { state: "not_checked", says: undefined, gets: [] });
  });
  await engine(page, "codex", { state: "installed" });
  await expect(codex.getByRole("status")).toHaveText("Codex is here. Choose how it is paid for.");
  await expect(codex.getByRole("button", { name: /^Get/ })).toHaveCount(0);
  await codex.getByRole("radio", { name: "My plan" }).check();
  await expect(codex.getByRole("status")).toHaveText(
    "Codex works. Close Settings, and start a session with it in your project.",
  );
  // Nothing was started, chosen or signed in to by the download.
  expect((await commands(page)).length).toBe(2);
  expect(problems).toEqual([]);
});

test("everything that a program needs comes with the same press, and nothing when it is off", async ({ page }) => {
  const opencode = { provider: "opencode", title: "OpenCode", facts: { asks_who_pays: false, can_sign_in: false } };
  const claude = { provider: "claude", title: "Claude Code", state: "not_installed" } as const;
  await withEngines(
    page,
    [
      connection({ choice: { on: false }, state: "not_installed", gets: ["codex"] }),
      connection({ ...claude, gets: ["node", "claude-adapter"] }),
      connection({ ...opencode, state: "not_installed", gets: ["opencode", "ripgrep"] }),
    ],
    [
      program("node", "Node", { state: "installed" }),
      program("ripgrep", "File search"),
      program("claude-adapter", "Connection to Claude Code"),
      program("codex", "Codex"),
      program("opencode", "OpenCode"),
    ],
  );
  const both = card(page, "OpenCode");
  await expect(both).toContainText("https://example.org/ripgrep");
  await expect(both).toContainText("https://example.org/opencode");
  await both.getByRole("button", { name: "Get OpenCode" }).click();
  await expect(both.getByRole("progressbar")).toHaveCount(2);
  await expect(card(page, "Codex")).toContainText("Not installed");
  await expect(card(page, "Codex").getByRole("button", { name: /^Get/ })).toHaveCount(0);
  // Claude Code itself is there, so nothing says that openform would get that.
  await card(page, "Claude Code").getByRole("button", { name: "Get what Claude Code needs here" }).click();
  expect(await pressed(page)).toEqual(["install ripgrep", "install opencode", "install claude-adapter"]);
});

const listed = (id: string, name: string, more: object = {}) => ({
  id,
  name,
  version: "1.2.3",
  about: `${name} writes programs.`,
  publishers: ["Some One"],
  licence: "MIT",
  ways: ["npx"],
  added: false,
  ...more,
});
const told = (id: string, name: string, more: object = {}) => ({
  fingerprint: `mark-${id}`,
  provider: `other/${id}`,
  name,
  publishers: [],
  command: ["npx", "--yes", `${id}@1.2.3`],
  settings: { SAMPLE_MODE: "quiet" },
  warnings: ["This program can read and change anything your account can.", "openform has not tried it."],
  changes: [],
  ...more,
});
const others = {
  list: {
    source: "https://example.org/agents.json",
    fetched: "2026-12-27T14:00:00Z",
    agents: [
      listed("sample", "Sample"),
      listed("boxed", "Boxed", { ways: ["archive"], licence: "" }),
      listed("both", "Both\u202E", { ways: ["archive", "uvx"] }),
      listed("none", "Elsewhere", { ways: [] }),
    ],
    left_out: ["Odd names no exact version."],
  },
  about: {
    sample: told("sample", "Sample", { version: "1.2.3", licence: "MIT", publishers: ["Some One"] }),
    boxed: told("boxed", "Boxed", { cannot_add: "It comes as an archive. Install it from its maker." }),
    Mine: told("mine", "Mine", { sha256: "abc123", changes: ["The checksum was x, and is now abc123."] }),
  },
};

const args = async (page: Page, command: string) => (await sent(page, command)).map((s) => s.args);

async function withAgents(page: Page, more: object = {}) {
  await page.addInitScript((given) => Object.assign(window, { openformAgents: given }), { ...others, ...more });
  const problems = await open(page);
  await page.getByText("Add another AI").click();
  return problems;
}

test("another AI program is read about first, and joins only with a yes to just that", async ({ page }) => {
  const problems = await withAgents(page);
  // Nothing is fetched because Settings is open.
  expect(await args(page, "read_agent_list")).toEqual([]);
  await page.getByRole("button", { name: "Open the public list" }).click();
  const all = page.getByRole("list", { name: "Public list" });
  await expect(all.getByRole("listitem")).toHaveCount(4);
  expect(await args(page, "read_agent_list")).toEqual([{ refresh: false }, { refresh: true }]);
  await expect(all).toContainText("Both[U+202E] 1.2.3");
  await expect(all).toContainText("no licence named");
  await expect(all).toContainText("It does not come for this computer.");
  await expect(page.getByText("1 left out")).toBeVisible();
  await accessible(page);

  await page.getByRole("searchbox", { name: "Search the list" }).fill("sample");
  await expect(all.getByRole("listitem")).toHaveCount(1);
  const read = page.getByRole("button", { name: "Read about Sample" });
  await read.click();
  const about = page.getByRole("region", { name: "About Sample" });
  for (const words of ["anything your account can", "sample@1.2.3", "SAMPLE_MODE=quiet", "Some One", "MIT"])
    await expect(about).toContainText(words);
  // The way out has the focus, and leads back to where it began.
  await expect(about.getByRole("button", { name: "Do not add it" })).toBeFocused();
  await accessible(page);
  await page.keyboard.press("Enter");
  await expect(read).toBeFocused();
  expect(await args(page, "add_agent")).toEqual([]);

  await read.click();
  await about.getByRole("button", { name: "Add Sample" }).click();
  await expect(page.getByRole("status", { name: "Adding a program" })).toContainText("Sample is added");
  expect(await args(page, "add_agent")).toEqual([
    { agent: { from: "list", id: "sample", way: "npx" }, fingerprint: "mark-sample", keys: [] },
  ]);
  const added = page.getByRole("list", { name: "Connections" }).getByRole("listitem", { name: "Sample" });
  await added.locator("summary").first().click();
  await expect(added.getByRole("button", { name: "Connect: Sample" })).toBeEnabled();
  await expect(card(page, "Codex").getByRole("button", { name: /^Remove/ })).toHaveCount(0);
  await added.getByText("More").click();
  await added.getByRole("button", { name: "Remove: Sample" }).click();
  await expect(added).toHaveCount(0);
  expect(await args(page, "remove_agent")).toEqual([{ provider: "other/sample" }]);
  expect(problems).toEqual([]);
});

test("a program is added by its path, and one that changed since is not", async ({ page }) => {
  await withAgents(page, { open: true, refuse: true });
  const form = page.getByRole("form", { name: "A program on this computer" });
  await expect(form).toContainText("Never put a key or a password here");
  await form.getByLabel("Its name").fill("Nobody");
  await form.getByLabel("The whole path").fill("/no");
  await form.getByRole("button", { name: "Read about it" }).click();
  await expect(page.getByRole("alert")).toContainText(["Check the path."]);
  await form.getByLabel("Its name").fill("Mine");
  await form.getByLabel("The whole path").fill('"C:\\My tools\\mine.exe"');
  await form.getByLabel("What follows it").fill("--mode\nvery quiet\n");
  await form.getByRole("button", { name: "Read about it" }).click();
  const about = page.getByRole("region", { name: "About Mine" });
  await expect(about).toContainText("The checksum was x");
  const agent = { from: "program", name: "Mine", path: "C:\\My tools\\mine.exe", args: ["--mode", "very quiet"] };
  expect((await args(page, "describe_agent"))[1]).toEqual({ agent });
  await about.getByRole("button", { name: "Add Mine" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "no longer as you read it" })).toBeVisible();
  await expect(page.getByText("Mine is added")).toHaveCount(0);

  // One that openform cannot install says how to go on, and has no Add.
  await about.getByRole("button", { name: "Do not add it" }).click();
  await page.getByRole("button", { name: "Open the public list" }).click();
  // It was fetched before, so it is only read.
  await expect(page.getByRole("list", { name: "Public list" })).toBeVisible();
  expect(await args(page, "read_agent_list")).toEqual([{ refresh: false }]);
  await page.getByRole("button", { name: "Read about Boxed" }).click();
  const boxed = page.getByRole("region", { name: "About Boxed" });
  await expect(boxed).toContainText("Install it from its maker");
  await expect(boxed.getByRole("button")).toHaveCount(1);
});

test("the user chooses which of the account's models openform may use", async ({ page }) => {
  const models = [
    { id: "gpt-6.3-astra", name: "GPT-6.3 Astra", on: true },
    { id: "gpt-6-luna", name: "GPT-6 Luna", on: false },
  ];
  const problems = await open(page, [connection({ models }), ...list.slice(1)]);
  const codex = card(page, "Codex");
  await expect(codex.getByRole("group", { name: "Models openform may use" })).toBeVisible();
  await expect(codex.getByRole("checkbox", { name: "GPT-6 Luna" })).not.toBeChecked();
  await codex.getByRole("checkbox", { name: "GPT-6.3 Astra" }).press(" ");
  await expect
    .poll(async () => (await sent(page, "switch_model"))[0]?.args)
    .toEqual({ provider: "codex", model: "gpt-6.3-astra", on: false });
  await accessible(page);
  expect(problems).toEqual([]);
});
