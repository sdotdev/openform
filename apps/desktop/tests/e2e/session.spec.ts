import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { type Core, fakeCore, sent } from "./fake-core";

async function open(page: Page, core: Core = {}, agent = true) {
  const problems: string[] = [];
  page.on("console", (m) => {
    if (m.type() === "error") problems.push(m.text());
  });
  page.on("pageerror", (e) => problems.push(e.message));
  await fakeCore(page, core);
  if (agent) await page.addInitScript(() => Object.assign(window, { openformAgent: {} }));
  await page.goto("/");
  await expect(page.locator("#status")).toContainText("is ready.");
  await page.getByLabel("Name").fill("Desk arm");
  await page.getByLabel("Folder for the new project", { exact: true }).fill("/work/desk-arm");
  await page.getByRole("button", { name: "Create", exact: true }).press("Enter");
  await expect(page.getByRole("tab", { name: "Brief" })).toBeVisible();
  return problems;
}

/** Sends events of the open project, numbered on from the last ones. */
async function events(page: Page, list: [string, object, object?][], previews: object[] = []) {
  await page.evaluate(
    ({ list, previews }) => {
      const w = window as unknown as {
        openformAgent: { send: (batch: unknown) => void };
        head?: number;
        sent: { command: string; args?: { stream?: { project_id: string } } }[];
      };
      const project = w.sent.find((s) => s.command === "read_events")?.args?.stream?.project_id;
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
      w.openformAgent.send({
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

async function begin(page: Page) {
  await page.getByRole("tab", { name: "Session", exact: true }).click();
  await page.getByRole("button", { name: "Start a session" }).press("Enter");
  await page.getByRole("textbox", { name: "Request" }).fill("Make the arm longer");
  await page.getByRole("button", { name: "Send" }).press("Enter");
  await expect(page.getByRole("textbox", { name: "Request" })).toHaveValue("");
  await events(page, [["turn.started", { prompt: "Make the arm longer", asked_by: { who: "user" } }]]);
}

async function accessible(page: Page) {
  const { violations } = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"])
    .analyze();
  expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join(", ")}`)).toEqual([]);
}

const deny = (page: Page) => page.getByRole("button", { name: "Deny" }).first();

test("there is no Session panel while the core starts no agent", async ({ page }) => {
  await open(page, {}, false);
  await expect(page.getByRole("tab", { name: "Session" })).toHaveCount(0);
});

test("a request shows the reply as it streams, its tools, and how it ended", async ({ page }) => {
  const problems = await open(page);
  await begin(page);
  expect((await sent(page, "prompt"))[0]?.args).toMatchObject({ session_id: "ses-1", text: "Make the arm longer" });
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
  await list.getByText("Output").press("Enter");
  await expect(list).toContainText("3 passed");
  await accessible(page);
  await events(page, [["turn.ended", { outcome: "completed", interrupted: false }]]);
  await expect(page.getByRole("button", { name: "Stop" })).toHaveCount(0);
  expect(problems).toEqual([]);
});

test("Deny takes the focus when a question arrives, and comes first", async ({ page }) => {
  await open(page);
  await begin(page);
  await events(page, [approval("ap-1", "Run a command")]);
  await expect(deny(page)).toBeFocused();
  await expect(page.getByText("rm -r build")).toBeVisible();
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

test("from another panel, the notice and the palette both land on Deny", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await open(page);
  await begin(page);
  const brief = page.getByRole("tab", { name: "Requirements" });
  // Dockview marks the tabs a moment after the click, so wait for it.
  const away = async () => {
    await brief.click();
    await expect(page.getByRole("tab", { name: "Session", exact: true })).toHaveAttribute("aria-selected", "false");
  };
  await away();
  await events(page, [approval("ap-1", "Run a command")]);
  await expect(page.getByText("Waiting for your answer: Run a command")).toBeVisible();
  await page.getByRole("button", { name: "Review" }).press("Enter");
  await expect(deny(page)).toBeFocused();

  await away();
  await page.keyboard.press("ControlOrMeta+k");
  await page.getByRole("combobox", { name: "Search commands" }).fill("Session");
  await page.getByRole("option", { name: "Show Session", exact: true }).press("Enter");
  await expect(deny(page)).toBeFocused();

  await away();
  await page.getByRole("tab", { name: "Session" }).press("Enter");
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
  await expect(page.getByRole("heading", { name: "The agent asks: Second" })).toBeVisible();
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
  await page.getByRole("tab", { name: "Session", exact: true }).click();
  await expect(page.getByRole("button", { name: "Start a session" })).toBeDisabled();
});
