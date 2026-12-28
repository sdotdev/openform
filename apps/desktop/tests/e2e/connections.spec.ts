import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { connection, usual } from "./fake-connections";
import { fakeCore, sent } from "./fake-core";

const list = [
  connection(),
  connection({ provider: "claude", title: "Claude Code", facts: { takes_key: false, can_sign_in: false } }),
  connection({ provider: "opencode", title: "OpenCode", state: "not_installed", facts: { asks_who_pays: false } }),
  ...usual.slice(3),
];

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
  await expect(page.getByRole("dialog", { name: "Settings" })).toBeVisible();
  return problems;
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
        .map((a) => a.finished),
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
  await expect(codex.getByRole("button", { name: "Check: Codex" })).toBeDisabled();
  await expect(codex.getByRole("button", { name: "Test with a short request: Codex" })).toBeDisabled();
  expect(await commands(page)).toEqual([]);
  // Turning one on says nothing about who pays.
  await card(page, "Grok Build").getByRole("button", { name: "Turn on: Grok Build" }).press("Enter");
  await expect(card(page, "Grok Build")).toContainText("Choose how it is paid for.");
  expect((await sent(page, "choose_connection"))[0]?.args).toEqual({
    provider: "grok",
    choice: { on: true, crew_on_plan: false },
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
  expect((await sent(page, "check_connection")).map((s) => s.args)).toEqual([
    { provider: "codex", ask_ai: false },
    { provider: "codex", ask_ai: true },
  ]);
  await codex.getByRole("radio", { name: "An API key" }).check();
  await expect(codex).toContainText("charged to your key.");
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
  await expect(claude.getByRole("radio", { name: "An API key" })).toBeDisabled();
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
    choice: { on: true, crew_on_plan: true },
  });
});

test("a sign-in is a press, and a failure is said", async ({ page }) => {
  await open(page);
  const codex = card(page, "Codex");
  await codex.getByRole("radio", { name: "My plan" }).check();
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
  const facts = { takes_plan: false, keeps_key: true, can_sign_in: false };
  const problems = await open(page, [connection({ provider: "claude", title: "Claude Code", facts })]);
  const claude = card(page, "Claude Code");
  // What its maker does not clearly allow is not offered, not even greyed out.
  await expect(claude.getByRole("radio")).toHaveCount(1);
  await claude.getByRole("radio", { name: "An API key" }).check();
  await expect(claude.getByRole("button", { name: "Check: Claude Code" })).toBeDisabled();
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
  await expect(claude.getByRole("button", { name: "Check: Claude Code" })).toBeDisabled();
  expect(problems).toEqual([]);
});

test("a key that is not kept is not left in the field, and the reason is said", async ({ page }) => {
  const facts = { takes_plan: false, keeps_key: true };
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
  const facts = { takes_plan: false, keeps_key: true };
  const kept = { key_since: "2026-12-27T14:00:00Z", facts };
  await open(page, [
    connection({ provider: "claude", title: "Claude Code", choice: { on: false }, ...kept }),
    connection({ provider: "grok", title: "Grok Build", state: "not_installed", ...kept }),
    connection({ provider: "gemini", title: "Gemini", state: "not_supported", ...kept }),
  ]);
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
  await expect(line).toBeVisible();
  // While Settings still fades out, its colours are too weak for the check.
  await expect(page.getByRole("dialog", { name: "Settings" })).toHaveCount(0);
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
