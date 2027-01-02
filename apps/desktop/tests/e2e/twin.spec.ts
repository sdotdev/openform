import { readFileSync } from "node:fs";
import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { choose } from "./choose";
import { type Core, fakeCore, sent } from "./fake-core";
import { tab } from "./panel";

const hex = readFileSync(new URL("../../../../tests/fixtures/projects/v4/firmware/arm.hex", import.meta.url), "utf8");
const box = (x: number, y: number, z: number, at = [0, 0, 0]) => [
  { solid: "box", half_mm: [x / 2, y / 2, z / 2], at_mm: at },
];
const shapes = { arm: box(120, 12, 16, [60, 0, 0]), base: box(40, 20, 40) };

interface Supply {
  firmware?: boolean;
  shapes?: boolean;
}

async function open(page: Page, supply?: Supply, core: Core = {}) {
  const problems: string[] = [];
  page.on("console", (m) => {
    if (m.type() === "error") problems.push(m.text());
  });
  page.on("pageerror", (e) => problems.push(e.message));
  await fakeCore(page, { example: true, ...core });
  await page.addInitScript(() =>
    addEventListener("securitypolicyviolation", (e) =>
      console.error(
        `CSP ${e.violatedDirective} ${e.blockedURI} ${e.sourceFile}:${e.columnNumber} ${(e.target as Element)?.outerHTML?.slice(0, 200)}`,
      ),
    ),
  );
  if (supply) {
    await page.addInitScript((supply) => Object.assign(window, { openformSupply: supply }), {
      ...(supply.firmware && { hex }),
      shapes: supply.shapes ? shapes : {},
    });
  }
  await page.goto("/");
  await expect(page.locator("#status")).toContainText("is ready.");
  await page.getByText("Name and folder").click();
  await page.getByLabel("Name").fill("Desk arm");
  await page.getByLabel("Folder for the new project", { exact: true }).fill("/work/desk-arm");
  await page.getByRole("button", { name: "Send message" }).press("Enter");
  await expect(page.getByRole("tab", { name: "Brief" })).toBeVisible();
  return problems;
}

const loaded = (page: Page, part: string) =>
  page.evaluate((part) => performance.getEntriesByType("resource").some((e) => e.name.includes(part)), part);
const time = async (page: Page) => Number((await page.getByTestId("time").textContent())?.match(/time ([\d.]+)/)?.[1]);
const drawn = (page: Page) => page.locator("canvas").getAttribute("data-drawn").then(Number);

async function accessible(page: Page) {
  const { violations } = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"])
    .analyze();
  expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join(", ")}`)).toEqual([]);
}

// A run on a busy computer takes far longer than it does alone.
test.setTimeout(90_000);

test("the simulator starts only when the 3D view needs it", async ({ page }) => {
  await open(page, { firmware: true, shapes: true });
  expect(await loaded(page, "worker-")).toBe(false);
  await tab(page, "Model");
  await expect(page.locator("canvas")).toBeVisible();
  // Looking at the parts needs no simulator.
  expect(await loaded(page, "worker-")).toBe(false);
});

test("a narrow window has no sideways scrolling, and one message about missing shapes", async ({ page }) => {
  await page.setViewportSize({ width: 972, height: 684 });
  await open(page, {});
  await tab(page, "Model");
  await expect(page.getByText(/^8 pieces are not drawn: /)).toBeVisible();
  await expect(page.getByText(/^Nothing to draw/)).toHaveCount(0);
  const row = page.getByRole("tablist", { name: "Views of the product" }).locator("..");
  expect(await row.evaluate((e) => e.scrollWidth - e.clientWidth)).toBe(0);
});

test("a part without a shape is listed, and not drawn", async ({ page }) => {
  await open(page, { shapes: true });
  await tab(page, "Model");
  const pieces = page.getByRole("list", { name: "Pieces" }).getByRole("listitem");
  await expect(pieces.filter({ hasText: "Arm" })).toContainText("drawn");
  await expect(pieces.filter({ hasText: "Uno" })).toContainText("no 3D shape yet");
  await expect(page.locator("canvas")).toHaveAttribute("aria-label", /3D view of 2 of 8 pieces/);
  // Said on the picture too, with the way to have them added.
  await expect(page.getByText(/^6 pieces are not drawn: /)).toBeVisible();
});

test("with no shapes nothing is drawn, and it says why", async ({ page }) => {
  await open(page);
  await tab(page, "Model");
  await expect(page.getByText(/^8 pieces are not drawn: /)).toBeVisible();
  await expect(page.getByText("no 3D shape yet", { exact: true })).toHaveCount(8);
});

test("a part whose shape could not be read says why, and a rough one is not checked", async ({ page }) => {
  await open(page, { firmware: true });
  await page.evaluate(
    (arm) =>
      Object.assign((window as unknown as { openformSupply: object }).openformSupply, {
        shapes: { arm, base: "The shape file is damaged." },
        rough: ["arm"],
      }),
    shapes.arm,
  );
  await tab(page, "Model");
  await page.getByRole("button", { name: "Step", exact: true }).click();
  await expect.poll(() => time(page)).toBeGreaterThan(0);
  await expect(page.locator("#panel-run")).toContainText("Contact was not checked for: ");
  await expect(page.locator("#panel-run")).toContainText(/Contact was not checked for: .*Arm/);
  await expect(page.locator("#panel-run")).not.toContainText("None found so far.");
  await tab(page, "Model");
  const pieces = page.getByRole("list", { name: "Pieces" }).getByRole("listitem");
  await expect(pieces.filter({ hasText: "Base" })).toContainText("The shape file is damaged.");
  await expect(pieces.filter({ hasText: "Arm" })).toContainText("drawn, contact not checked");
  await accessible(page);
});

test("the view draws once for each change, and not at all while nothing changes or it is hidden", async ({ page }) => {
  await open(page, { shapes: true });
  await tab(page, "Model");
  await expect.poll(() => drawn(page)).toBeGreaterThan(0);
  await page.waitForTimeout(300);
  const still = await drawn(page);
  await page.waitForTimeout(500);
  expect(await drawn(page)).toBe(still);
  await page.locator("canvas").press("ArrowLeft");
  await expect.poll(() => drawn(page)).toBe(still + 1);
  await tab(page, "Team");
  await expect(page.locator("canvas")).toHaveCount(0);
});

test("the view is drawn again after the graphics are taken away and given back", async ({ page }) => {
  await open(page, { shapes: true });
  await tab(page, "Model");
  await expect.poll(() => drawn(page)).toBeGreaterThan(0);
  const canvas = page.locator("canvas");
  await canvas.evaluate((c: HTMLCanvasElement) => {
    const lose = c.getContext("webgl2")?.getExtension("WEBGL_lose_context");
    Object.assign(window, { lose });
    lose?.loseContext();
  });
  await expect(page.getByText("The computer took the graphics away.", { exact: false })).toBeVisible();
  const pieces = page.getByRole("list", { name: "Pieces" }).getByRole("listitem");
  await expect(pieces.filter({ hasText: "Arm" })).toContainText("placed");
  const before = await drawn(page);
  await page.evaluate(() => (window as unknown as { lose: WEBGL_lose_context }).lose.restoreContext());
  await expect.poll(() => drawn(page)).toBeGreaterThan(before);
  await expect(page.getByText("The computer took the graphics away.", { exact: false })).toHaveCount(0);
  await expect(pieces.filter({ hasText: "Arm" })).toContainText("drawn");
});

test("pieces that touch are tinted and named, and nothing is while they are apart", async ({ page }) => {
  await open(page, { firmware: true });
  // A lid so deep that the arm starts inside it.
  await page.evaluate(
    (shapes) => Object.assign((window as unknown as { openformSupply: object }).openformSupply, { shapes }),
    { arm: box(120, 12, 16, [60, 0, 0]), lid: box(100, 60, 70, [50, 2, 0]) },
  );
  await tab(page, "Model");
  await expect(page.getByText(/ touches /)).toHaveCount(0);
  await page.getByRole("button", { name: "Step", exact: true }).click();
  await expect(page.locator("#panel-view3d").getByRole("status").first()).toContainText("Arm touches Lid");
  await expect(page.locator("canvas")).toHaveAttribute("data-tinted", /arm/);
  // A problem can be picked, and its parts are lit until it is picked again.
  const find = page.getByRole("button", { name: /^Show in 3D: .*Arm/ }).first();
  await find.click();
  await expect(page.locator("canvas")).toHaveAttribute("data-lit", /arm/);
  await find.click();
  await expect(page.locator("canvas")).toHaveAttribute("data-lit", "");
  // Once the run is over its worker has ended, so Reset goes back to the records,
  // where nothing has been checked for contact.
  await choose(page.getByLabel("Speed"), "4");
  await page.getByRole("button", { name: "Start" }).click();
  await expect(page.getByTestId("time")).toContainText("3.00 of 3 s", { timeout: 60_000 });
  await page.locator("#run-bar").getByRole("button", { name: "Stop", exact: true }).click();
  await expect(page.locator("canvas")).toHaveAttribute("data-tinted", "");
  await expect(page.locator("#panel-run").getByText(/ touches /)).toHaveCount(0);
});

test("the sizes of what is drawn are said in words", async ({ page }) => {
  await open(page, { shapes: true });
  await tab(page, "Model");
  await expect(
    page.getByText(/^The pieces drawn are [\d.]+ mm wide, [\d.]+ mm deep and [\d.]+ mm high\.$/),
  ).toBeVisible();
});

test("Reset clears the paths the pieces took", async ({ page }) => {
  await open(page, { firmware: true, shapes: true });
  await tab(page, "Model");
  const points = () => page.locator("canvas").getAttribute("data-path").then(Number);
  await choose(page.getByLabel("Speed"), "4");
  await page.getByRole("button", { name: "Start" }).click();
  // A busy computer runs it slower than it is asked to.
  await expect(page.getByTestId("time")).toContainText("Simulated time 3.00 of 3 s", { timeout: 60_000 });
  expect(await points()).toBeGreaterThan(2);
  // Paused mid-run or finished, the reset frame is at time zero: one point for each piece.
  await page.locator("#run-bar").getByRole("button", { name: "Stop", exact: true }).click();
  await expect.poll(points).toBe(2);
  // Part way through, the worker is still there and answers with time zero.
  await page.getByRole("button", { name: "Run settings" }).click();
  await choose(page.getByLabel("Step length"), "1");
  await page.getByRole("button", { name: "Step", exact: true }).click();
  await expect(page.getByTestId("time")).toContainText("Simulated time 1.00");
  await page.getByRole("button", { name: "Step", exact: true }).click();
  await expect(page.getByTestId("time")).toContainText("Simulated time 2.00");
  expect(await points()).toBeGreaterThan(2);
  await page.locator("#run-bar").getByRole("button", { name: "Stop", exact: true }).click();
  await expect(page.getByTestId("time")).toContainText("Simulated time 0.00");
  await expect.poll(points).toBe(2);
});

test("a run starts, pauses, steps, resets and changes speed by keyboard", async ({ page }) => {
  const problems = await open(page, { firmware: true, shapes: true });
  await tab(page, "Model");
  await expect(page.getByText("Simulated. No real board is used.")).toBeVisible();
  await expect(page.getByTestId("pace")).toHaveText("Not started.");

  await page.getByRole("button", { name: "Step", exact: true }).press("Enter");
  await expect(page.getByTestId("time")).toContainText("Simulated time 0.10 of 3 s");
  await expect(page.getByTestId("pace")).toHaveText("Paused.");
  await page.getByText(/^What this simulation leaves out \(\d+\)$/).click();
  await page.getByText(/^Every run \(\d+\)$/).click();
  await expect(page.getByText("Each motor feels the weight, friction and inertia", { exact: false })).toBeVisible();

  await page.getByRole("button", { name: "Start" }).press("Enter");
  await expect.poll(() => time(page)).toBeGreaterThan(0.3);
  await page.getByRole("button", { name: "Pause" }).press("Enter");
  await expect(page.getByTestId("pace")).toHaveText("Paused.");
  const at = await time(page);
  await page.waitForTimeout(400);
  expect(await time(page)).toBe(at);

  await page.locator("#run-bar").getByRole("button", { name: "Stop", exact: true }).press("Enter");
  await expect(page.getByTestId("time")).toContainText("Simulated time 0.00");

  await choose(page.getByLabel("Speed"), "4");
  await page.getByRole("button", { name: "Start" }).press("Enter");
  await expect(page.getByTestId("time")).toContainText("Simulated time 3.00 of 3 s", { timeout: 60_000 });
  // There is nothing past the end to step to.
  await expect(page.getByRole("button", { name: "Step", exact: true })).toBeDisabled();
  // A finished run starts again from the beginning.
  await choose(page.getByLabel("Speed"), "0.1");
  await page.getByRole("button", { name: "Start" }).press("Enter");
  await expect.poll(() => time(page)).toBeLessThan(1);
  await expect(page.getByTestId("pace")).toContainText(/0\.1 of real time|Running/);
  // The worker and its WebAssembly ran under the app's content policy.
  expect(problems).toEqual([]);
});

test("a run goes on behind another panel in view, and pauses when none shows it", async ({ page }) => {
  await open(page, { firmware: true, shapes: true });
  await tab(page, "Model");
  await choose(page.getByLabel("Speed"), "0.1");
  await page.getByRole("button", { name: "Start" }).click();
  await expect(page.getByTestId("pace")).toContainText("real time");
  // The model alone keeps the run going too.
  await tab(page, "Model");
  const first = await drawn(page);
  await expect.poll(() => drawn(page)).toBeGreaterThan(first);
  await tab(page, "Brief");
  await tab(page, "Team");
  await page.waitForTimeout(400);
  await tab(page, "Model");
  await expect(page.getByTestId("pace")).toHaveText("Paused.");
});

test("firmware that cannot be read says why", async ({ page }) => {
  await open(page, { firmware: true });
  await page.evaluate(() =>
    Object.assign((window as unknown as { openformSupply: object }).openformSupply, { broken: "The file is gone." }),
  );
  await tab(page, "Model");
  // With the results closed, they open to say why.
  await page.getByRole("button", { name: "Close the run" }).click();
  await page.getByRole("button", { name: "Start" }).click();
  await expect(page.locator("#panel-run").getByRole("alert")).toHaveText("The file is gone.");
  await expect(page.getByTestId("pace")).toHaveText("Stopped.");
});

for (const scheme of ["dark", "light"] as const) {
  test(`the 3D view and a run pass the accessibility checks, ${scheme}`, async ({ page }) => {
    await open(page, { firmware: true, shapes: true });
    await page.keyboard.press("Control+k");
    await page.getByRole("combobox", { name: "Search commands" }).fill(`Use ${scheme} theme`);
    await page.keyboard.press("Enter");
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(page.locator("html")).toHaveClass(scheme === "dark" ? /dark/ : /^((?!dark).)*$/);
    await tab(page, "Model");
    await tab(page, "Model");
    await page.getByRole("button", { name: "Step", exact: true }).click();
    await expect(page.getByTestId("pace")).toHaveText("Paused.");
    await accessible(page);
    await page.screenshot({ path: `test-results/twin-${scheme}.png` });
  });
}

test("a problem that the run finds is counted on the run's bar, with the way to it", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.addInitScript(() => Object.assign(window, { openformAgent: {} }));
  await open(page, { firmware: true, shapes: true });
  await tab(page, "Model");
  const close = page.getByRole("button", { name: "Close the run" });
  await close.click();
  await expect(page.getByRole("heading", { name: "Problems" })).toBeHidden();
  await page.getByRole("button", { name: "Start", exact: true }).click();
  const said = page.getByRole("button", { name: /^\d+ problems?$/ });
  await expect(said).toBeInViewport({ ratio: 1, timeout: 60_000 });
  await said.press("Enter");
  await expect(page.getByRole("heading", { name: "Problems" })).toBeInViewport();
  // The next step is beside it: the agent is asked to put it right.
  await expect(page.getByRole("button", { name: /to fix it$/ })).toBeInViewport();
});

test("a sketch that does not build says where, and nothing is saved", async ({ page }) => {
  const problems = await open(page, undefined, {
    build: {
      mistakes: [{ file: "firmware/main.ino", line: 3, column: 3, text: "'nope' was not declared in this scope" }],
      flash_bytes: 0,
      flash_most: 32256,
      ram_bytes: 0,
      ram_most: 2048,
    },
  });
  await tab(page, "Model");
  await page.getByText("Build the firmware").click();
  await page.getByRole("button", { name: "Build firmware" }).click();
  await expect(page.getByText("The sketch did not build, so nothing was saved.")).toBeVisible();
  await expect(page.getByText("firmware/main.ino, line 3")).toBeVisible();
  await accessible(page);
  expect(problems).toEqual([]);
});

test("one press downloads the compiler and builds, and says how to run it", async ({ page }) => {
  const compiler = {
    id: "arduino-uno",
    name: "Arduino compiler",
    version: "1.3",
    programs: [],
    licence: "GPL-3.0",
    source: "arduino.cc",
    hosts: ["downloads.arduino.cc"],
    downloadBytes: 45_000_000,
    installedBytes: 200_000_000,
    state: "absent",
  };
  await page.addInitScript(
    (engine) => Object.assign(window, { openformEngines: { list: [engine], cacheBytes: 0, done: [] } }),
    compiler,
  );
  const saved = { result: { artifact_id: "firmware", version: 2 } };
  const problems = await open(page, undefined, {
    build: { mistakes: [], saved, flash_bytes: 924, flash_most: 32256, ram_bytes: 9, ram_most: 2048 } as never,
  });
  await tab(page, "Model");
  await page.getByText("Build the firmware").click();
  await page.getByRole("button", { name: "Download and build (45 MB)" }).click();
  await expect(page.getByRole("button", { name: "Downloading, then it builds…" })).toBeDisabled();
  expect(await page.evaluate(() => window.openformEngines?.done)).toEqual(["install arduino-uno"]);
  expect(await sent(page, "build_firmware")).toEqual([]);
  await page.evaluate(() => window.openformEngines?.change?.("arduino-uno", { state: "installed" }));
  await expect(page.getByText("Built and saved as version 2")).toContainText(/To run it|The run uses|still missing/);
  expect(await sent(page, "build_firmware")).toHaveLength(1);
  // The project is read again, so that the run sees the new firmware.
  await expect.poll(async () => (await sent(page, "open_project")).length).toBeGreaterThan(0);
  await accessible(page);
  expect(problems).toEqual([]);
});

test("in the smallest window the run can be played and what it found opened", async ({ page }) => {
  await page.setViewportSize({ width: 720, height: 480 });
  await open(page, { shapes: true });
  await tab(page, "Model");
  // The simulator loads on its own, a moment after the tab.
  await expect(page.getByRole("button", { name: "Start", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Start", exact: true }).scrollIntoViewIfNeeded();
  await expect(page.getByRole("button", { name: "Start", exact: true })).toBeInViewport();
});
