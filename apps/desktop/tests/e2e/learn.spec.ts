// Learning mode: its arrows end on what they name, and a step of the user is checked by a whole run.
import { readFileSync } from "node:fs";
import AxeBuilder from "@axe-core/playwright";
import type { Evidence, Part, Project } from "@openform/contracts";
import { expect, type Page, test } from "@playwright/test";
import { deskArm } from "./desk-arm";
import { type Core, fakeCore, sent } from "./fake-core";
import { tab } from "./panel";

const hex = readFileSync(new URL("../../../../tests/fixtures/projects/v2/firmware/arm.hex", import.meta.url), "utf8");
const run = (page: Page) => page.locator("#panel-run");
const picked = (page: Page) => page.locator("[data-picked]");
const yourself = (page: Page) => page.getByRole("region", { name: "Do it yourself" });
const piece = (page: Page, name: string) =>
  page.getByRole("list", { name: "Pieces" }).getByRole("button", { name, exact: true });
const box = (x: number, y: number, z: number) => [{ solid: "box", half_mm: [x / 2, y / 2, z / 2], at_mm: [0, 0, 0] }];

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
  await page.getByRole("button", { name: "Start making" }).press("Enter");
  await tab(page, "Model");
  await expect(piece(page, "Lid").locator("xpath=..")).toContainText("drawn", { timeout: 60_000 });
  return problems;
}

async function step(page: Page, seconds = "1") {
  await page.getByLabel("Step length").selectOption(seconds);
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

/** Records the colour of the drawing at the end of an arrow, in the very frame that it was drawn for. */
const record = (page: Page, key: string) =>
  page.evaluate((wanted) => {
    const canvas = document.querySelector("canvas");
    const small = new OffscreenCanvas(1, 1).getContext("2d", { willReadFrequently: true });
    const seen: { x: number; y: number; colour: number[] }[] = [];
    Object.assign(window, { seen });
    if (!canvas || !small) return;
    new MutationObserver(() => {
      const head = document.querySelector<SVGElement>(`.view-arrows polygon[data-arrow="${wanted}"]:not([hidden])`);
      const [x, y] = (head?.getAttribute("points")?.split(" ")[0] ?? "").split(",").map(Number);
      if (x === undefined || y === undefined || !head) return;
      const by = canvas.width / canvas.clientWidth;
      small.clearRect(0, 0, 1, 1);
      small.drawImage(canvas, x * by, y * by, 1, 1, 0, 0, 1, 1);
      seen.push({ x, y, colour: [...small.getImageData(0, 0, 1, 1).data] });
    }).observe(canvas, { attributeFilter: ["data-drawn"] });
  }, key);
const recorded = (page: Page) =>
  page.evaluate(() => (window as unknown as { seen: { x: number; y: number; colour: number[] }[] }).seen);
/** A picked piece is lit in blue. */
const blue = ([r = 0, , b = 0]: number[]) => b > r + 50;

const turn = async (page: Page, key: string, times: number) => {
  await page.locator("canvas").focus();
  for (let i = 0; i < times; i++) await page.keyboard.press(key);
};

/** Another height of the lid, as the user would make it. */
async function height(page: Page, mm: string) {
  await piece(page, "Lid").click();
  await picked(page).getByLabel("Height above the base").fill(mm);
  await expect(page.getByTestId("time")).toContainText("0.00 of 3", { timeout: 60_000 });
  await piece(page, "Lid").click();
  await expect(yourself(page)).toContainText("Something is changed. Run it to the end to check it.", {
    timeout: 60_000,
  });
  await expect(piece(page, "Lid").locator("xpath=..")).toContainText("drawn", { timeout: 60_000 });
}

async function accessible(page: Page) {
  const { violations } = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"])
    .analyze();
  expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join(", ")}`)).toEqual([]);
}

test.setTimeout(240_000);

test("learning mode is off until it is asked for, and then explains the piece that is picked", async ({ page }) => {
  const problems = await open(page);
  const explain = page.getByRole("button", { name: "Explain" });
  await expect(explain).toHaveAttribute("aria-pressed", "false");
  await piece(page, "Arm").click();
  await expect(picked(page)).not.toContainText("What it does here");
  await expect(page.locator(".view-arrows b")).toHaveCount(0);

  await explain.click();
  await expect(explain).toHaveAttribute("aria-pressed", "true");
  await expect(picked(page)).toContainText("It turns on Shoulder servo, at the joint Shoulder.");
  await expect(picked(page)).toContainText("Nothing has run yet.");
  await expect(picked(page)).toContainText("The friction of Shoulder: not measured yet.");
  await expect(page.locator(".view-arrows b:not([hidden])")).toHaveText(["Arm"]);
  await step(page);
  await expect(picked(page)).toContainText("Shoulder is at 135°.", { timeout: 60_000 });
  await expect(picked(page)).toContainText("It touched Lid before.");
  await accessible(page);

  // It has no shape, so nothing can point at it, and the words say so.
  await piece(page, "Shoulder servo").click();
  await expect(picked(page)).toContainText("No arrow, because this piece has no 3D shape yet.");
  await expect(picked(page)).toContainText("Signal by the orange wire to Uno ~9");
  await expect(picked(page)).toContainText("Look for the printed name.");
  await expect(page.locator(".view-arrows b:not([hidden])")).toHaveText([
    "Base, holds it",
    "Arm, held by it, moved by it",
  ]);
  await expect(run(page)).toContainText("In general:");

  await page.getByRole("button", { name: "Pick nothing" }).click();
  await expect(page.locator("#panel-view3d")).toContainText("Pick a piece in the picture or the list.");
  await explain.click();
  await expect(page.locator(".view-arrows b")).toHaveCount(0);
  await expect(run(page)).not.toContainText("In general:");
  expect(problems).toEqual([]);
});

test("an arrow ends on the piece that it names, from every side", async ({ page }) => {
  await open(page);
  await page.getByRole("button", { name: "Explain" }).click();
  await step(page);
  await expect(run(page)).toContainText("Arm hits Lid", { timeout: 60_000 });
  const canvas = page.locator("canvas");
  const arm = piece(page, "Arm");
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
    if ((await arm.getAttribute("aria-pressed")) !== "true") await arm.click();
    await page.waitForTimeout(700);
    const at = await tip(page, "arm");
    if (!at) {
      await expect(picked(page)).toContainText("No arrow to Arm: not in sight from here.");
      continue;
    }
    seen++;
    // What is in front there is found by the click of the user, which asks the picture itself.
    await piece(page, "Arm").click();
    await expect(arm).toHaveAttribute("aria-pressed", "false");
    await canvas.click({ position: at });
    await expect(arm).toHaveAttribute("aria-pressed", "true");
  }
  expect(seen).toBeGreaterThan(3);
});

test("an arrow stays on its piece while the piece moves", async ({ page }) => {
  await open(page);
  await page.getByRole("button", { name: "Explain" }).click();
  await piece(page, "Arm").click();
  // From above, where the arm comes out of the lid and goes over it.
  await turn(page, "ArrowUp", 4);
  await rest(page, "arm");
  await record(page, "arm");
  await page.getByLabel("Speed", { exact: true }).selectOption("0.1");
  await page.getByRole("button", { name: "Start", exact: true }).click();
  await expect(page.getByTestId("time")).toContainText(/Simulated time (1|2|3)/, { timeout: 60_000 });
  await page.getByRole("button", { name: "Pause", exact: true }).click();
  const seen = await recorded(page);
  expect(new Set(seen.map(({ x, y }) => `${Math.round(x)} ${Math.round(y)}`)).size).toBeGreaterThan(6);
  const off = seen.filter((s) => !blue(s.colour));
  expect(off).toEqual([]);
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
  await page.getByRole("button", { name: "Explain" }).click();
  await piece(page, "Shoulder servo").click();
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
    await expect(piece(page, "Button")).toHaveAttribute("aria-pressed", "true");
    await piece(page, "Shoulder servo").click();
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
  await page.getByRole("button", { name: "Explain" }).click();
  await piece(page, "Arm").click();
  await rest(page, "arm end");
  await record(page, "arm end");
  await page.getByLabel("Speed", { exact: true }).selectOption("0.1");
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
  await page.getByRole("button", { name: "Do it yourself: Arm and Lid" }).click({ timeout: 60_000 });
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
  await page.getByRole("button", { name: "Do it yourself: Arm and Lid" }).click({ timeout: 60_000 });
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
  await page.getByRole("button", { name: "Do it yourself: Arm and Lid" }).click({ timeout: 60_000 });
  await page.getByRole("button", { name: "Reset" }).click();
  await yourself(page).getByRole("button", { name: "Show me a fix" }).click();
  await expect(yourself(page)).toHaveCount(0);
  await expect(page.getByRole("region", { name: "Changes for the clash" })).toContainText("Move Lid 37.5 mm", {
    timeout: 150_000,
  });
  expect(await sent(page, "save_result")).toEqual([]);
});
