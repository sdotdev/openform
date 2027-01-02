// Learning mode: its arrows end on what they name, and a step of the user is checked by a whole run.
import { readFileSync } from "node:fs";
import AxeBuilder from "@axe-core/playwright";
import type { Evidence, Part, Project } from "@openform/contracts";
import { expect, type Page, test } from "@playwright/test";
import { choose } from "./choose";
import { deskArm } from "./desk-arm";
import { type Core, fakeCore, sent } from "./fake-core";
import { openPieces, runSettings, tab } from "./panel";

const hex = readFileSync(new URL("../../../../tests/fixtures/projects/v4/firmware/arm.hex", import.meta.url), "utf8");
const run = (page: Page) => page.locator("#panel-run");
const picked = (page: Page) => page.getByRole("region", { name: /^Picked: / });
const yourself = (page: Page) => page.getByRole("region", { name: "Do it yourself" });
const piece = (page: Page, name: string) =>
  page.getByRole("list", { name: "Pieces" }).getByRole("button", { name, exact: true });
const box = (x: number, y: number, z: number) => [{ solid: "box", half_mm: [x / 2, y / 2, z / 2], at_mm: [0, 0, 0] }];

/** The same, after the list is opened: a press anywhere else closes it. */
const listed = async (page: Page, name: string) => {
  await openPieces(page);
  return piece(page, name);
};

async function open(page: Page, core: Core = { extra: deskArm() }, supply: object = {}) {
  const problems: string[] = [];
  page.on("console", (m) => {
    if (m.type() === "error") problems.push(m.text());
  });
  page.on("pageerror", (e) => problems.push(e.message));
  await fakeCore(page, { example: true, ...core });
  await page.addInitScript((it) => Object.assign(window, { openformSupply: it }), { hex, ...supply });
  await page.goto("/");
  await page.getByText("Name and folder").click();
  await page.getByLabel("Name").fill("Desk arm");
  await page.getByLabel("Folder for the new project", { exact: true }).fill("/work/desk-arm");
  await page.getByRole("button", { name: "Send message" }).press("Enter");
  await tab(page, "Model");
  await expect((await listed(page, "Lid")).locator("xpath=..")).toContainText("drawn", { timeout: 60_000 });
  return problems;
}

/** "Do it yourself" is behind "More", on the card of the clash. */
async function doItYourself(page: Page) {
  const card = run(page).getByRole("listitem").filter({ hasText: "Arm hits Lid" });
  await card.getByRole("button", { name: "More" }).click({ timeout: 60_000 });
  await page.getByRole("button", { name: "Do it yourself: Arm and Lid" }).click();
}

async function step(page: Page, seconds = "1") {
  await runSettings(page);
  await choose(page.getByLabel("Step length"), seconds);
  await page.getByRole("button", { name: "Step", exact: true }).click();
}

/** Where the arrow to this ends, in pixels of the picture, or nothing when there is none. */
const tip = (page: Page, key: string) =>
  page.evaluate((wanted) => {
    const head = document.querySelector<SVGElement>(`.view-arrows polygon[data-arrow="${wanted}"]:not([hidden])`);
    const [x, y] = (head?.getAttribute("points")?.split(" ")[0] ?? "").split(",").map(Number);
    return x === undefined || y === undefined || !head ? undefined : { x, y };
  }, key);

/** The arrow once the picture has come to rest. */
async function rest(page: Page, key: string) {
  await page.waitForTimeout(700);
  const at = await tip(page, key);
  if (!at) throw new Error(`There is no arrow to ${key}.`);
  return at;
}

/**
 * Records the colour of the drawing at the end of an arrow, in the very frame that it was drawn for,
 * and of the five by five pixels around it.
 */
const record = (page: Page, key: string) =>
  page.evaluate((wanted) => {
    const canvas = document.querySelector("canvas");
    const small = new OffscreenCanvas(5, 5).getContext("2d", { willReadFrequently: true });
    const seen: { x: number; y: number; colour: number[]; around: number[][] }[] = [];
    Object.assign(window, { seen });
    if (!canvas || !small) return;
    new MutationObserver(() => {
      const head = document.querySelector<SVGElement>(`.view-arrows polygon[data-arrow="${wanted}"]:not([hidden])`);
      const [x, y] = (head?.getAttribute("points")?.split(" ")[0] ?? "").split(",").map(Number);
      if (x === undefined || y === undefined || !head) return;
      // The picture can still be of the size from before the page around it changed. It is then stretched.
      const [across, down] = [canvas.width / canvas.clientWidth, canvas.height / canvas.clientHeight];
      small.clearRect(0, 0, 5, 5);
      small.drawImage(canvas, Math.floor(x * across) - 2, Math.floor(y * down) - 2, 5, 5, 0, 0, 5, 5);
      const { data } = small.getImageData(0, 0, 5, 5);
      const pixels = Array.from({ length: 25 }, (_, i) => [...data.slice(4 * i, 4 * i + 4)]);
      seen.push({ x, y, colour: pixels[12] ?? [], around: pixels });
    }).observe(canvas, { attributeFilter: ["data-drawn"] });
  }, key);
const recorded = (page: Page) =>
  page.evaluate(
    () => (window as unknown as { seen: { x: number; y: number; colour: number[]; around: number[][] }[] }).seen,
  );
/** A picked piece is lit in blue. */
const blue = ([r = 0, , b = 0]: number[]) => b > r + 50;

const turn = async (page: Page, key: string, times: number) => {
  await page.locator("canvas").focus();
  for (let i = 0; i < times; i++) await page.keyboard.press(key);
};

/** Another height of the lid, as the user would make it. */
async function height(page: Page, mm: string) {
  await (await listed(page, "Lid")).click();
  await picked(page).getByLabel("Height above the base").fill(mm);
  await expect(page.getByTestId("time")).toContainText("0.00 of 3", { timeout: 60_000 });
  await (await listed(page, "Lid")).click();
  await expect(yourself(page)).toContainText("Something is changed. Run it to the end to check it.", {
    timeout: 60_000,
  });
  await expect((await listed(page, "Lid")).locator("xpath=..")).toContainText("drawn", { timeout: 60_000 });
}

async function accessible(page: Page) {
  const { violations } = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"])
    .analyze();
  expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join(", ")}`)).toEqual([]);
}

test.setTimeout(240_000);

/** Turns learning mode on. Its button stands in a piece's card, so a piece is picked for it and let go. */
async function explaining(page: Page) {
  await (await listed(page, "Arm")).click();
  await page.getByRole("button", { name: "Explain" }).click();
  await page.getByRole("button", { name: "Pick nothing" }).click();
}

test("learning mode is off until it is asked for, and then explains the piece that is picked", async ({ page }) => {
  const problems = await open(page);
  const explain = page.getByRole("button", { name: "Explain" });
  await (await listed(page, "Arm")).click();
  await expect(explain).toHaveAttribute("aria-pressed", "false");
  await expect(picked(page)).not.toContainText("What it does here");
  await expect(page.locator(".view-arrows b")).toHaveCount(0);

  await explain.click();
  await expect(explain).toHaveAttribute("aria-pressed", "true");
  await expect(picked(page)).toContainText("It turns on Shoulder servo, at the joint Shoulder.");
  await expect(picked(page)).toContainText("Nothing has run yet.");
  await expect(picked(page)).toContainText("The friction of Shoulder: not measured yet.");
  await expect(page.locator(".view-arrows b:not([hidden])")).toHaveText(["Arm", "Shoulder servo, holds it, moves it"]);
  await step(page);
  await expect(picked(page)).toContainText("Shoulder is at 135°.", { timeout: 60_000 });
  await expect(picked(page)).toContainText("It touched Lid before.");
  await accessible(page);

  await (await listed(page, "Shoulder servo")).click();
  await expect(picked(page)).toContainText("Signal by the orange wire to Uno ~9");
  // Its own plug is on a loose lead, so nothing says where that is.
  await expect(picked(page)).toContainText("Look for the printed name.");
  await expect(page.locator(".view-arrows b:not([hidden])")).toHaveText([
    "Shoulder servo",
    "Uno GND",
    "Uno 5V",
    "Uno ~9",
    "Base, holds it",
    "Arm, held by it, moved by it",
  ]);
  const problemsKey = run(page).getByRole("button", { name: "2 problems" });
  await problemsKey.click();
  await run(page)
    .getByRole("listitem")
    .filter({ hasText: "Too much current" })
    .getByRole("button", { name: "More" })
    .click();
  await expect(page.getByRole("dialog", { name: /^More about:/ })).toContainText("In general:");
  await page.keyboard.press("Escape");
  await problemsKey.click();

  await explain.click();
  await expect(page.locator(".view-arrows b")).toHaveCount(0);
  await expect(page.getByText("In general:")).toHaveCount(0);
  expect(problems).toEqual([]);
});

test("an arrow ends on the piece that it names, from every side", async ({ page }) => {
  await open(page);
  await explaining(page);
  await step(page);
  await expect(run(page)).toContainText("Arm hits Lid", { timeout: 60_000 });
  const arm = piece(page, "Arm");
  // Near enough that what is seen of it from below is wider than the whole pixels of a click.
  await turn(page, "+", 4);
  let seen = 0;
  for (const [key, times] of [
    ["ArrowLeft", 0],
    ["ArrowLeft", 7],
    ["ArrowLeft", 8],
    ["ArrowLeft", 8],
    ["ArrowUp", 4],
    ["ArrowDown", 9],
  ] as const) {
    await turn(page, key, times);
    await openPieces(page);
    if ((await arm.getAttribute("aria-pressed")) !== "true") await arm.click();
    await page.waitForTimeout(700);
    const at = await tip(page, "arm");
    if (!at) {
      // In a narrower picture the piece that holds it can be out of sight too.
      await expect(picked(page)).toContainText(/No arrow to Arm[^.]*: not in sight from here\./);
      continue;
    }
    seen++;
    // What is in front there is found by the click of the user, which asks the picture itself.
    await clickAfterLettingGo(page, "Arm", at);
    await openPieces(page);
    await expect(arm).toHaveAttribute("aria-pressed", "true");
  }
  expect(seen).toBeGreaterThan(3);
});

test("each wired pin of the example's Uno has its own arrow", async ({ page }) => {
  await open(page);
  await (await listed(page, "Uno")).click();
  await page.getByRole("button", { name: "Explain" }).click();
  await expect(picked(page)).not.toContainText("Look for the printed name");
  const names = await page.locator(".view-arrows b:not([hidden])").allTextContents();
  expect(names.sort()).toEqual(["Uno", "Base, holds it", "5V", "GND", "GND", "2", "13", "~9"].sort());
});

test("an arrow stays on its piece while the piece moves", async ({ page }) => {
  await open(page);
  await (await listed(page, "Arm")).click();
  await page.getByRole("button", { name: "Explain" }).click();
  // From above, where the arm comes out of the lid and goes over it.
  await turn(page, "ArrowUp", 4);
  await rest(page, "arm");
  await record(page, "arm");
  await choose(page.getByLabel("Speed", { exact: true }), "0.1");
  await page.getByRole("button", { name: "Start", exact: true }).click();
  await expect(page.getByTestId("time")).toContainText(/Simulated time (1|2|3)/, { timeout: 60_000 });
  await page.getByRole("button", { name: "Pause", exact: true }).click();
  const seen = await recorded(page);
  expect(new Set(seen.map(({ x, y }) => `${Math.round(x)} ${Math.round(y)}`)).size).toBeGreaterThan(6);
  // It may end on one of the thin light lines along the arm's edges, with the lit arm beside it.
  const off = seen.filter((s) => !blue(s.colour) && s.around.filter(blue).length < 5);
  expect(off.map(({ x, y, colour }) => ({ x, y, colour }))).toEqual([]);
});

const measured: Evidence = { supplied_by: "user", obtained: "measured", date: "2026-12-27" };
/** Gives pins a place, and puts a small cube at two of them that says where they are. */
function withPins(project: Project): Project {
  const place = (at_mm: [number, number, number]) => ({ state: "known" as const, at_mm, evidence: measured });
  const nine: [number, number, number] = [20, 5, 18];
  // On the side that is seen all the while that the arm turns.
  const end: [number, number, number] = [55, 0, 8];
  const board = project.instances.find((i) => i.id === "board");
  const arm = project.instances.find((i) => i.id === "arm");
  const wire = project.wires[0];
  const pin = project.parts.find((p) => p.id === "resistor")?.pins[0];
  if (board?.place.state !== "known" || arm?.place.state !== "known" || !wire || !pin) throw new Error("no such piece");
  const add = (a: readonly number[], b: readonly number[]) =>
    a.map((n, i) => n + (b[i] ?? 0)) as [number, number, number];
  const massOf = (id: string) => (project.parts.find((p) => p.id === id) as Part).mass;
  const sits: Record<string, [number, number, number]> = {
    button: add(board.place.at_mm, nine),
    light: add(arm.place.at_mm, end),
  };
  return {
    ...project,
    // Of a material, so that nothing is seen through them.
    parts: project.parts.map((p) => {
      const mass = massOf(p.id === "light" ? "arm" : "base");
      if (p.id === "board")
        return { ...p, mass, pins: p.pins.map((it) => (it.label === "~9" ? { ...it, place: place(nine) } : it)) };
      if (p.id === "light") return { ...p, mass };
      return p.id === "arm" ? { ...p, pins: [{ ...pin, id: "end", label: "End", place: place(end) }] } : p;
    }),
    instances: project.instances.map((i) => {
      const at_mm = sits[i.id];
      return at_mm ? { ...i, place: { state: "known", at_mm, turn: [0, 0, 0, 1] } } : i;
    }),
    joints: [
      ...project.joints,
      { id: "mark", name: "Mark on arm", parent: "arm", child: "light", moves: { motion: "fixed" } },
    ],
    wires: [
      ...project.wires,
      {
        ...wire,
        id: "extra",
        from: { instance_id: "arm", pin_id: "end" },
        to: { instance_id: "resistor", pin_id: pin.id },
      },
    ],
  };
}
const shapes = {
  arm: box(120, 12, 16),
  lid: box(20, 4, 20),
  base: box(40, 20, 40),
  board: box(70, 10, 50),
  button: box(5, 5, 5),
  light: box(6, 6, 6),
};

test("an arrow to a pin ends at the place that the project gives, and says when it is hidden", async ({ page }) => {
  await open(page, { change: withPins }, { shapes });
  await (await listed(page, "Shoulder servo")).click();
  await page.getByRole("button", { name: "Explain" }).click();
  const label = page.locator(".view-arrows b:not([hidden])");
  await expect(label.filter({ hasText: "Uno ~9" })).toHaveCount(1);
  // Of its other pins nobody knows the place, so none has an arrow.
  await expect(label.filter({ hasText: /GND|5V|Signal/ })).toHaveCount(0);
  const nine = "board d9";
  for (const [key, times] of [
    ["ArrowLeft", 0],
    ["ArrowRight", 4],
    ["ArrowUp", 3],
  ] as const) {
    await turn(page, key, times);
    const at = await rest(page, nine);
    // The cube that sits there is what the user would click.
    await page.locator("canvas").click({ position: at });
    await expect(await listed(page, "Button")).toHaveAttribute("aria-pressed", "true");
    await (await listed(page, "Shoulder servo")).click();
  }
  // Once the words have come, or there would be none to look at.
  await rest(page, nine);
  await expect(picked(page)).toContainText("Signal by the orange wire");
  await expect(picked(page)).not.toContainText("Dashed arrow");
  // From below the board is in front of it.
  await turn(page, "ArrowDown", 14);
  await rest(page, nine);
  await expect(picked(page)).toContainText("Dashed arrow to Uno ~9: something is in front of it.");
});

test("an arrow to a pin goes along with its piece", async ({ page }) => {
  await open(page, { change: withPins }, { shapes });
  await (await listed(page, "Arm")).click();
  await page.getByRole("button", { name: "Explain" }).click();
  await rest(page, "arm end");
  await record(page, "arm end");
  await choose(page.getByLabel("Speed", { exact: true }), "0.1");
  await page.getByRole("button", { name: "Start", exact: true }).click();
  await expect(page.getByTestId("time")).toContainText(/Simulated time (1|2|3)/, { timeout: 60_000 });
  await page.getByRole("button", { name: "Pause", exact: true }).click();
  const seen = await recorded(page);
  expect(new Set(seen.map(({ x, y }) => `${Math.round(x)} ${Math.round(y)}`)).size).toBeGreaterThan(6);
  // The arm is lit, and the cube at the pin is not.
  const off = seen.filter((s) => blue(s.colour) || s.colour[3] === 0);
  expect(off.length).toBe(0);
});

test("a step that the user does is checked: not yet, and then done", async ({ page }) => {
  const problems = await open(page);
  await step(page);
  await doItYourself(page);
  const it = yourself(page);
  await expect(it).toBeFocused();
  await expect(it).toContainText("Do it yourself: keep Arm and Lid apart");
  await expect(it).toContainText("change a size of Arm or Lid.");
  // The answer is not given away.
  await expect(it).not.toContainText(/height|107|higher/i);
  await expect(it).toContainText("Nothing is changed yet.");
  // The end of the run that began it says nothing of the user's step.
  await step(page);
  await step(page);
  await expect(page.getByTestId("time")).toContainText("3.00 of 3", { timeout: 60_000 });
  await expect(it).toContainText("Nothing is changed yet.");

  await height(page, "80");
  await step(page);
  await expect(page.getByTestId("time")).toContainText("1.00 of 3", { timeout: 60_000 });
  await expect(page.getByRole("button", { name: "Find a fix: Arm and Lid" })).toBeVisible();
  // Not before the end of the run, whatever it has shown.
  await expect(it).toContainText("Run it to the end to check it.");
  await step(page);
  await step(page);
  await expect(it).toContainText("Not yet. Arm hits Lid", { timeout: 60_000 });
  await accessible(page);

  await height(page, "120");
  await page.getByRole("button", { name: "Start", exact: true }).click();
  await expect(it).toContainText("Done, in the simulation. Arm and Lid stay apart over the whole run", {
    timeout: 60_000,
  });
  await expect(it).toContainText("This does not test the real thing.");
  await expect(it.getByRole("button", { name: "Show me a fix" })).toHaveCount(0);
  await accessible(page);
  await it.getByRole("button", { name: "Close" }).click();
  await expect(it).toHaveCount(0);
  expect(problems).toEqual([]);
});

test("a step is not called done when a shape is too rough to tell", async ({ page }) => {
  await open(page, undefined, { rough: ["lid"] });
  await step(page);
  await doItYourself(page);
  await height(page, "120");
  await page.getByRole("button", { name: "Start", exact: true }).click();
  await expect(yourself(page)).toContainText("openform cannot tell. Lid has no shape or place, or a shape that is", {
    timeout: 60_000,
  });
  await expect(yourself(page).getByRole("button", { name: "Show me a fix" })).toBeVisible();
});

test("a fix is shown when it is asked for, also when nothing has run since", async ({ page }) => {
  await open(page);
  await step(page);
  await doItYourself(page);
  await page.locator("#run-bar").getByRole("button", { name: "Stop", exact: true }).click();
  await yourself(page).getByRole("button", { name: "Show me a fix" }).click();
  await expect(yourself(page)).toHaveCount(0);
  await expect(page.getByRole("region", { name: "Changes for the clash" })).toContainText(
    "Move Lid 47.5 mm in the +y direction",
    {
      timeout: 150_000,
    },
  );
  expect(await sent(page, "save_result")).toEqual([]);
});

/** Lets go of a piece, so that only a click in the picture can pick it, and clicks where `at` was. When the
 * panel of the piece closes with it, the picture is wider and its middle has moved. */
async function clickAfterLettingGo(page: Page, name: string, at: { x: number; y: number }) {
  const canvas = page.locator("canvas");
  const width = async () => (await canvas.boundingBox())?.width ?? 0;
  const before = await width();
  await (await listed(page, name)).click();
  await expect(await listed(page, name)).toHaveAttribute("aria-pressed", "false");
  // The panel closes, or gives way to another, a moment after.
  await page.waitForTimeout(300);
  // The buttons and the list lie over parts of the picture. A user would turn the model out from under
  // them; here they step aside, so that the click asks the picture itself.
  const floating = (shown: boolean) =>
    page.locator("#panel-view3d .pointer-events-auto").evaluateAll((all, shown) => {
      for (const one of all as HTMLElement[]) one.style.visibility = shown ? "" : "hidden";
    }, shown);
  await floating(false);
  await canvas.click({ position: { x: at.x + ((await width()) - before) / 2, y: at.y } });
  await floating(true);
}

/** Clicks where each arrow ends, and says of which pieces there was one, as the picture stands. */
async function pointedAt(page: Page, names: Record<string, string>) {
  const right: string[] = [];
  for (const [key, name] of Object.entries(names)) {
    if ((await (await listed(page, name)).getAttribute("aria-pressed")) !== "true")
      await (await listed(page, name)).click();
    await page.waitForTimeout(700);
    const at = await tip(page, key);
    if (!at) {
      await expect(picked(page)).toContainText(new RegExp(`No arrow to [^.]*${name}`));
      continue;
    }
    await clickAfterLettingGo(page, name, at);
    await expect(await listed(page, name), `${name} at ${at.x}, ${at.y}`).toHaveAttribute("aria-pressed", "true");
    right.push(name);
  }
  return right;
}
const PARTS = { arm: "Arm", lid: "Lid", base: "Base" };

test("in a picture that is cut open, an arrow ends on what the cut shows", async ({ page }) => {
  await open(page);
  await explaining(page);
  await turn(page, "+", 3);
  await page.getByRole("button", { name: "Section" }).click();
  const where = page.getByRole("slider", { name: "Where" });
  const found: string[] = [];
  for (const [across, share] of [
    ["depth", "50"],
    ["depth", "30"],
    ["height", "60"],
    ["width", "40"],
    ["height", "10"],
  ] as const) {
    await choose(page.getByLabel("Cut across"), across);
    await where.fill(share);
    await expect(where).toHaveValue(share);
    found.push(...(await pointedAt(page, PARTS)).map((name) => `${across} ${share} ${name}`));
  }
  expect(found.length).toBeGreaterThan(9);
  // Low down the cut takes the whole arm and lid away, and turning the picture brings neither back.
  expect(found.filter((it) => it.startsWith("height 10"))).toEqual(["height 10 Base"]);
  await (await listed(page, "Arm")).click();
  await expect(picked(page)).toContainText("Turn the picture, or move the cut, to see more.");
});

test("an arrow to a pin is gone when the cut takes its place away, and comes back", async ({ page }) => {
  await open(page, { change: withPins }, { shapes });
  await (await listed(page, "Shoulder servo")).click();
  await page.getByRole("button", { name: "Explain" }).click();
  await rest(page, "board d9");
  await page.getByRole("button", { name: "Section" }).click();
  await choose(page.getByLabel("Cut across"), "depth");
  const where = page.getByRole("slider", { name: "Where" });
  await where.fill("20");
  await expect(picked(page)).toContainText(/No arrow to [^.]*Uno ~9/);
  expect(await tip(page, "board d9")).toBeUndefined();
  await where.fill("100");
  await expect(picked(page)).not.toContainText(/No arrow to [^.]*Uno ~9/);
  await rest(page, "board d9");
});

test("what the cut takes away hides no pin, and the face of the cut does", async ({ page }) => {
  // A lid over all of it, thick enough to be cut through.
  await open(page, { change: withPins }, { shapes: { ...shapes, lid: box(300, 60, 300) } });
  await turn(page, "ArrowUp", 4);
  await (await listed(page, "Shoulder servo")).click();
  await page.getByRole("button", { name: "Explain" }).click();
  const hidden = picked(page).getByText(/Dashed arrow to [^.]*Uno ~9/);
  await expect(hidden).toBeVisible();
  await page.getByRole("button", { name: "Section" }).click();
  await choose(page.getByLabel("Cut across"), "height");
  const where = page.getByRole("slider", { name: "Where" });
  await where.fill("70");
  await expect(page.getByText("Cut open at", { exact: false })).toBeVisible();
  await rest(page, "board d9");
  await expect(hidden).toBeVisible();
  // Under the lid, and over the pin.
  await where.fill("30");
  await expect(hidden).toHaveCount(0);
  await rest(page, "board d9");
});

/** A lid that is seen through, as one of which nobody said what it is made of. */
const clearLid = (project: Project): Project => {
  const lid = project.parts.find((p) => p.id === "light")?.mass;
  if (!lid) throw new Error("no such part");
  const pinned = withPins(project);
  return { ...pinned, parts: pinned.parts.map((p) => (p.id === "lid" ? { ...p, mass: lid } : p)) };
};

test("a lid that is seen through hides a pin only where it is cut", async ({ page }) => {
  await open(page, { change: clearLid }, { shapes: { ...shapes, lid: box(300, 60, 300) } });
  await turn(page, "ArrowUp", 4);
  await (await listed(page, "Shoulder servo")).click();
  await page.getByRole("button", { name: "Explain" }).click();
  const hidden = picked(page).getByText(/Dashed arrow to [^.]*Uno ~9/);
  await rest(page, "board d9");
  await expect(hidden).toHaveCount(0);
  await page.getByRole("button", { name: "Section" }).click();
  await choose(page.getByLabel("Cut across"), "height");
  await page.getByRole("slider", { name: "Where" }).fill("70");
  await expect(hidden).toBeVisible();
});

test("the face of a cut belongs to its piece, hides what is behind it and keeps its colour", async ({ page }) => {
  // A large block, cut in the middle, and a small one behind it.
  const [front, behind] = [
    [{ solid: "box", half_mm: [400, 400, 200], at_mm: [0, 0, 200] }],
    [{ solid: "box", half_mm: [60, 60, 60], at_mm: [0, 0, -100] }],
  ];
  await open(page, {}, { shapes: { base: front, arm: behind, lid: box(2, 2, 2) } });
  await explaining(page);
  await page.getByRole("button", { name: "Section" }).click();
  await choose(page.getByLabel("Cut across"), "depth");
  await page.getByRole("slider", { name: "Where" }).fill("70");
  expect(await pointedAt(page, { arm: "Arm", base: "Base" })).toEqual(["Base"]);
  await rest(page, "base");
  await record(page, "base");
  // One at a time, so that each has a drawing of its own to be looked at.
  for (let i = 0; i < 3; i++) {
    await turn(page, "ArrowUp", 1);
    await page.waitForTimeout(100);
  }
  await page.waitForTimeout(700);
  const seen = await recorded(page);
  expect(seen.length).toBeGreaterThan(1);
  expect(seen.filter((s) => !blue(s.colour))).toEqual([]);
});

test("arrows go along when the pieces are moved apart", async ({ page }) => {
  await open(page);
  await (await listed(page, "Lid")).click();
  await page.getByRole("button", { name: "Explain" }).click();
  const before = await rest(page, "lid");
  await (await listed(page, "Lid")).click();
  await page.getByRole("button", { name: "Explode" }).click();
  await page.getByRole("slider", { name: "How far apart" }).fill("100");
  await expect(page.locator("canvas")).toHaveAttribute("data-apart", "1");
  expect(await pointedAt(page, PARTS)).toEqual(["Arm", "Lid", "Base"]);
  await (await listed(page, "Lid")).click();
  const after = await rest(page, "lid");
  expect(Math.hypot(after.x - before.x, after.y - before.y)).toBeGreaterThan(10);
});

test("a label has room again in a picture that became narrower", async ({ page }) => {
  const long = "Arm with a name that is much longer than most of them";
  const change = (project: Project): Project => ({
    ...project,
    instances: project.instances.map((i) => (i.id === "arm" ? { ...i, name: long } : i)),
  });
  await open(page, { extra: deskArm(), change });
  const explain = page.getByRole("button", { name: "Explain" });
  await (await listed(page, long)).click();
  await explain.click();
  const labels = page.locator(".view-arrows b:not([hidden])");
  await rest(page, "arm");
  const width = () => page.locator("canvas").evaluate((canvas) => canvas.clientWidth);
  const wide = await width();
  await page.setViewportSize({ width: 700, height: 800 });
  await expect.poll(width).toBeLessThan(wide * 0.8);
  await page.waitForTimeout(700);
  const after = await labels.evaluateAll((all) => all.map((b) => [b.textContent, b.style.left]));
  // Made again in the same picture, they stand in the same places.
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/narrow.png` });
  await explain.click();
  await explain.click();
  await page.waitForTimeout(700);
  expect(after).toEqual(await labels.evaluateAll((all) => all.map((b) => [b.textContent, b.style.left])));
  expect(after.map(([text]) => text)).toContain(long);
});

test("Check fit and an explained piece take turns", async ({ page }) => {
  const problems = await open(page);
  await explaining(page);
  await (await listed(page, "Arm")).click();
  await rest(page, "arm");
  const fit = page.getByRole("button", { name: "Check fit" });
  await fit.click();
  await expect(fit).toHaveAttribute("aria-expanded", "true");
  await expect(picked(page)).toHaveCount(0);
  await expect(page.locator(".view-arrows b")).toHaveCount(0);
  await openPieces(page);
  await expect(await listed(page, "Arm")).toHaveAttribute("aria-pressed", "false");
  // Learning mode is still on, for the next piece.
  await (await listed(page, "Lid")).click();
  await expect(fit).toHaveAttribute("aria-expanded", "false");
  await expect(picked(page)).toContainText("What it does here");
  await rest(page, "lid");
  expect(problems).toEqual([]);
});
