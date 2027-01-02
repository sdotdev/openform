// Work on the shapes in the model itself: a piece is picked there, and its sizes are changed.
import { readFileSync } from "node:fs";
import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { choose } from "./choose";
import { deskArm } from "./desk-arm";
import { type Core, fakeCore, sent } from "./fake-core";
import { openPieces, tab } from "./panel";

test.setTimeout(90_000);

const hex = readFileSync(new URL("../../../../tests/fixtures/projects/v4/firmware/arm.hex", import.meta.url), "utf8");

const box = (x: number, y: number, z: number, at = [0, 0, 0]) => [
  { solid: "box", half_mm: [x / 2, y / 2, z / 2], at_mm: at },
];

async function open(page: Page, core: Core, shapes?: object) {
  const problems: string[] = [];
  page.on("console", (m) => {
    if (m.type() === "error") problems.push(m.text());
  });
  page.on("pageerror", (e) => problems.push(e.message));
  await fakeCore(page, core);
  if (shapes) await page.addInitScript((supply) => Object.assign(window, { openformSupply: supply }), { hex, shapes });
  await page.goto("/");
  await expect(page.locator("#status")).toContainText("is ready.");
  await page.getByText("Name and folder").click();
  await page.getByLabel("Name").fill("Desk arm");
  await page.getByLabel("Folder for the new project", { exact: true }).fill("/work/desk-arm");
  await page.getByRole("button", { name: "Send message" }).press("Enter");
  await expect(page.getByRole("tab", { name: "Brief" })).toBeVisible();
  return problems;
}

async function accessible(page: Page) {
  const { violations } = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"])
    .analyze();
  expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join(", ")}`)).toEqual([]);
}

const pieces = (page: Page) => page.getByRole("list", { name: "Pieces" });
const canvas = (page: Page) => page.locator("canvas");
const lit = (page: Page) => canvas(page).getAttribute("data-lit");

test("a piece is picked in the list and in the picture, and turning the view picks nothing", async ({ page }) => {
  const problems = await open(page, { example: true }, { base: box(40, 20, 40) });
  await tab(page, "Model");
  await expect(canvas(page)).toHaveAttribute("aria-label", /1 of 8 pieces/);
  const base = pieces(page).getByRole("button", { name: "Base", exact: true });
  await expect(base).toHaveAttribute("aria-pressed", "false");

  // By keyboard.
  await base.focus();
  await page.keyboard.press("Enter");
  await expect(base).toHaveAttribute("aria-pressed", "true");
  const picked = page.getByRole("region", { name: "Picked: Base" });
  await expect(picked).toBeVisible();
  const id = await lit(page);
  expect(id).toBeTruthy();
  await accessible(page);
  await picked.getByRole("button", { name: "Pick nothing" }).click();
  await expect(picked).toHaveCount(0);
  await expect.poll(() => lit(page)).toBe("");

  // By mouse. The only piece that is drawn stands in the middle.
  await canvas(page).click();
  await expect(picked).toBeVisible();
  expect(await lit(page)).toBe(id);
  const { x, y, width, height } = (await canvas(page).boundingBox()) ?? { x: 0, y: 0, width: 0, height: 0 };
  // Past every piece.
  await page.mouse.click(x + 24, y + height - 24);
  await expect(picked).toHaveCount(0);
  await page.mouse.move(x + width / 2, y + height / 2);
  await page.mouse.down();
  await page.mouse.move(x + width / 2 + 30, y + height / 2, { steps: 5 });
  await page.mouse.move(x + width / 2, y + height / 2, { steps: 5 });
  await page.mouse.up();
  await expect(picked).toHaveCount(0);

  // It stays picked behind another tab, and a piece without a shape can be picked too.
  await openPieces(page);
  await pieces(page).getByRole("button", { name: "Uno" }).click();
  await tab(page, "Brief");
  await tab(page, "Model");
  await expect(page.getByRole("region", { name: "Picked: Uno" })).toBeVisible();
  expect(problems).toEqual([]);
});

for (const [outer, inner] of [
  ["Base", "Arm"],
  ["Arm", "Base"],
] as const) {
  test(`a click picks the piece in front: ${outer} around ${inner}`, async ({ page }) => {
    const [big, small] = [box(800, 800, 800), box(200, 200, 200)];
    await open(page, { example: true }, { base: outer === "Base" ? big : small, arm: outer === "Arm" ? big : small });
    await tab(page, "Model");
    await expect(canvas(page)).toHaveAttribute("aria-label", /2 of 8 pieces/);
    await canvas(page).click();
    await expect(page.getByRole("region", { name: `Picked: ${outer}` })).toBeVisible();
  });
}

test("the sizes of a picked piece are changed under the model, and the model follows", async ({ page }) => {
  const problems = await open(page, { empty: true });
  await tab(page, "Parts");
  await page.getByRole("button", { name: "Make a part from code" }).click();
  await expect(page.getByRole("list", { name: "Parts" })).toContainText("60 × 40 × 5 mm", { timeout: 20_000 });
  await tab(page, "Model");
  await expect(canvas(page)).toHaveAttribute("aria-label", /1 of 1 pieces/);
  await canvas(page).click();
  const picked = page.getByRole("region", { name: "Picked: Plate" });
  await expect(picked).toContainText("60 × 40 × 5 mm");
  await expect(picked).toContainText("Weight not known. Choose what it is made of in Parts.");
  await picked.getByLabel("Width").fill("90");
  await expect(picked).toContainText("The shape shown still has the old sizes.");
  await expect(picked).toContainText("90 × 40 × 5 mm", { timeout: 20_000 });
  await expect(picked).toContainText("Plate was made again.");
  await expect(page.getByText("The product is 90 mm wide", { exact: false })).toBeVisible();
  // The new shape is still the picked one.
  await expect.poll(() => lit(page)).toBeTruthy();
  await picked.getByLabel("Width").fill("900");
  await expect(picked).toContainText("Give a number from 20 to 300 mm.");
  await accessible(page);
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/picked.png` });
  await picked.getByRole("button", { name: "Go to Parts" }).click();
  await expect(page.getByRole("tab", { name: "Parts" })).toHaveAttribute("aria-selected", "true");
  expect(problems).toEqual([]);
});

/** How many pixels of the picture have just this colour. Only the filled face of a cut is drawn without light and shade. */
async function pixels(page: Page, [r, g, b]: [number, number, number]) {
  const png = (await canvas(page).screenshot()).toString("base64");
  return page.evaluate(
    async ([png, r, g, b]) => {
      const bytes = Uint8Array.from(atob(png), (c) => c.charCodeAt(0));
      const image = await createImageBitmap(new Blob([bytes]));
      const context = new OffscreenCanvas(image.width, image.height).getContext("2d");
      context?.drawImage(image, 0, 0);
      const { data } = context?.getImageData(0, 0, image.width, image.height) ?? { data: [] };
      let count = 0;
      for (let at = 0; at < data.length; at += 4) {
        if (data[at] === r && data[at + 1] === g && data[at + 2] === b) count += 1;
      }
      return count;
    },
    [png, r, g, b] as const,
  );
}
/** The colour of a picked piece. */
const BLUE: [number, number, number] = [0x3b, 0x82, 0xf6];

test("a cut shows where the inside is, on the side and at the place that was asked for", async ({ page }) => {
  // A tube of 40 mm with a block of 20 mm in it, so that the cut face is a ring.
  const wall = (x: number, z: number, at: number[]) => ({ solid: "box", half_mm: [x / 2, 20, z / 2], at_mm: at });
  const tube = [wall(40, 4, [0, 0, 18]), wall(40, 4, [0, 0, -18]), wall(4, 32, [18, 0, 0]), wall(4, 32, [-18, 0, 0])];
  const problems = await open(page, { example: true }, { base: tube });
  await tab(page, "Model");
  await expect(canvas(page)).toHaveAttribute("aria-label", /1 of 8 pieces/);
  await openPieces(page);
  await pieces(page).getByRole("button", { name: "Base", exact: true }).click();
  await expect.poll(() => lit(page)).toBeTruthy();
  expect(await pixels(page, BLUE)).toBe(0);

  const section = page.getByRole("button", { name: "Section" });
  await section.click();
  await expect(section).toHaveAttribute("aria-pressed", "true");
  await choose(page.getByLabel("Cut across"), "height");
  await expect(page.getByText("Cut open at 20 mm of 40 mm across the height.")).toBeVisible();
  const ring = await pixels(page, BLUE);
  expect(ring).toBeGreaterThan(200);
  await accessible(page);
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/section.png` });

  // The sizes of the product stay those of the whole.
  await expect(page.getByText("40 mm wide, 40 mm deep and 40 mm high", { exact: false })).toBeVisible();

  // Through a wall along its length there is more to see than across the hollow.
  await choose(page.getByLabel("Cut across"), "depth");
  const middle = await pixels(page, BLUE);
  const where = page.getByRole("slider", { name: "Where" });
  await where.focus();
  await page.keyboard.press("End");
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("ArrowLeft");
  await expect(where).toHaveAttribute("aria-valuetext", "39.2 mm of 40 mm");
  await expect.poll(() => pixels(page, BLUE)).toBeGreaterThan(2 * middle);

  // From this side of the picture, what is left hides the face of the cut.
  await page.getByRole("button", { name: "Show the other side" }).click();
  await expect.poll(() => pixels(page, BLUE)).toBeLessThan(middle);

  // Closed again, also after another tab was open.
  await tab(page, "Brief");
  await tab(page, "Model");
  await expect(section).toHaveAttribute("aria-pressed", "true");
  await section.click();
  await expect(page.getByText("Cut open at")).toHaveCount(0);
  await expect.poll(() => pixels(page, BLUE)).toBe(0);
  expect(problems).toEqual([]);
});

test("a click into a cut picks what is seen there, and not what was taken away", async ({ page }) => {
  // Two blocks, one before the other, that meet in the middle.
  const [front, back] = [box(800, 800, 400, [0, 0, 200]), box(800, 800, 400, [0, 0, -200])];
  await open(page, { example: true }, { base: front, arm: back });
  await tab(page, "Model");
  await expect(canvas(page)).toHaveAttribute("aria-label", /2 of 8 pieces/);
  await canvas(page).click();
  await expect(page.getByRole("region", { name: "Picked: Base" })).toBeVisible();
  await page.getByRole("button", { name: "Section" }).click();
  await choose(page.getByLabel("Cut across"), "depth");
  const where = page.getByRole("slider", { name: "Where" });
  await where.focus();
  for (let i = 0; i < 20; i++) await page.keyboard.press("ArrowLeft");
  await expect(where).toHaveValue("30");
  await canvas(page).click();
  await expect(page.getByRole("region", { name: "Picked: Arm" })).toBeVisible();
});

test("bodies that overlap are filled once, and one cut piece does not colour another", async ({ page }) => {
  // The same block of 40 mm, once whole and once as two that overlap, each with a block of the arm behind it.
  const area = async (shapes: object, name: string) => {
    await open(page, { example: true }, shapes);
    await tab(page, "Model");
    await expect(canvas(page)).toHaveAttribute("aria-label", / of 8 pieces/);
    await pieces(page).getByRole("button", { name, exact: true }).click();
    await page.getByRole("button", { name: "Section" }).click();
    await choose(page.getByLabel("Cut across"), "height");
    await expect(page.getByText("Cut open at", { exact: false })).toBeVisible();
    return pixels(page, BLUE);
  };
  const other = box(300, 300, 300, [0, 0, -400]);
  const whole = await area({ base: box(200, 200, 200), arm: other }, "Base");
  expect(whole).toBeGreaterThan(200);
  const both = [...box(150, 200, 200, [-25, 0, 0]), ...box(150, 200, 200, [25, 0, 0])];
  const two = await area({ base: both, arm: other }, "Base");
  expect(Math.abs(two - whole)).toBeLessThan(whole * 0.03);
  // In whatever order they are drawn.
  expect(await area({ arm: box(200, 200, 200), base: other }, "Arm")).toBeGreaterThan(whole / 2);
  // The cut goes through a piece where it stands, and not where its own file has it.
  expect(await area({ arm: box(40, 2, 40) }, "Arm")).toBeGreaterThan(200);
});

test("a press outside the list of pieces puts it away", async ({ page }) => {
  await open(page, { example: true }, { base: box(40, 20, 40) });
  await tab(page, "Model");
  await expect(pieces(page)).toBeVisible();
  await canvas(page).click({ position: { x: 20, y: 200 } });
  await expect(pieces(page)).toBeHidden();
});

test("pieces are moved apart in the picture alone, and not while a run has them", async ({ page }) => {
  const problems = await open(page, { example: true }, { base: box(40, 20, 40), arm: box(120, 12, 16, [60, 0, 0]) });
  await tab(page, "Model");
  await expect(canvas(page)).toHaveAttribute("aria-label", /2 of 8 pieces/);
  const wide = page.getByText(/mm wide, .* mm deep and .* mm high/);
  await expect(wide).toBeVisible();
  const before = await wide.textContent();
  const explode = page.getByRole("button", { name: "Explode" });
  await explode.click();
  await expect(page.getByText("This is not how they go together.", { exact: false })).toBeVisible();
  // A size of the picture would be no size of the product.
  await expect(wide).toHaveCount(0);
  await expect(canvas(page)).toHaveAttribute("data-apart", "0.5");
  const how = page.getByRole("slider", { name: "How far apart" });
  await how.focus();
  await page.keyboard.press("End");
  await expect(how).toHaveAttribute("aria-valuetext", "100 percent");
  await expect(canvas(page)).toHaveAttribute("data-apart", "1");
  await accessible(page);
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/explode.png` });

  // One way to look at a time.
  await page.getByRole("button", { name: "Section" }).click();
  await expect(explode).toHaveAttribute("aria-pressed", "false");
  await expect(canvas(page)).toHaveAttribute("data-apart", "0");
  await page.getByRole("button", { name: "Section" }).click();
  await expect(wide).toHaveText(before ?? "");
  expect((await sent(page, "write")).length).toBe(0);
  await explode.click();
  await expect(canvas(page)).toHaveAttribute("data-apart", "1");
  await page.getByRole("button", { name: "Step", exact: true }).click();
  await expect(page.getByText("The pieces are not moved apart now", { exact: false })).toBeVisible();
  await expect(canvas(page)).toHaveAttribute("data-apart", "0");
  await expect(page.getByText("This is not how they go together.", { exact: false })).toHaveCount(0);
  await page.locator("#run-bar").getByRole("button", { name: "Stop", exact: true }).click();
  await expect(canvas(page)).toHaveAttribute("data-apart", "1");
  expect(problems).toEqual([]);
});

/** The part of the core's answer that `move` needs. */
interface Got {
  answer: { value: { project: { instances: { name: string }[] } } };
}

/** Puts a piece somewhere else, as an agent or another program would. The app sees it when it reads the project again. */
const move = (page: Page, name: string, at_mm: [number, number, number]) =>
  page.evaluate(
    async ({ name, at_mm }) => {
      const { invoke } = (
        window as unknown as { __TAURI_INTERNALS__: { invoke: (n: string, a: object) => Promise<Got> } }
      ).__TAURI_INTERNALS__;
      const ask = (command: string, args: object) =>
        invoke("request", { request: { command_id: "test", command, args } });
      const { answer } = await ask("open_project", {});
      const piece = answer.value.project.instances.find((i) => i.name === name);
      const value = { ...piece, place: { state: "known", at_mm, turn: [0, 0, 0, 1] } };
      await ask("change_project", { edits: [{ edit: "put", record: { record: "instance", value } }] });
    },
    { name, at_mm },
  );

/** Two plates of 60 × 40 × 5 mm made by code, the second to the right of the first. */
async function plates(page: Page, core: Core = {}) {
  const problems = await open(page, { empty: true, ...core });
  await tab(page, "Parts");
  const list = page.getByRole("list", { name: "Parts" });
  for (const name of ["Plate", "Plate 2"]) {
    await page.getByRole("button", { name: "Make a part from code" }).click();
    const one = list.getByRole("listitem").filter({ hasText: `${name} × 1` });
    await expect(one).toContainText("60 × 40 × 5 mm", { timeout: 20_000 });
  }
  return problems;
}

const fit = (page: Page) => page.getByRole("region", { name: "How the pieces fit" });
const pairs = (page: Page) => fit(page).getByRole("list", { name: "Pairs of pieces" }).getByRole("listitem");

/** Changes the height of the picked plate, which also makes the app read the project again. */
async function height(page: Page, plate: string, mm: number) {
  // The fit check and the export close the list.
  await openPieces(page);
  await pieces(page).getByRole("button", { name: plate, exact: true }).click();
  const picked = page.getByRole("region", { name: `Picked: ${plate}` });
  await picked.getByLabel("Height").fill(String(mm));
  await expect(picked).toContainText(`60 × 40 × ${mm} mm`, { timeout: 20_000 });
}

test("the fit is checked on the exact shapes, and says what it did not check", async ({ page }) => {
  const problems = await plates(page);
  await tab(page, "Model");
  const button = page.getByRole("button", { name: "Check fit" });
  await expect(button).toHaveAttribute("aria-expanded", "false");
  await button.press("Enter");
  await expect(button).toHaveAttribute("aria-expanded", "true");
  await fit(page).getByRole("button", { name: "Check now" }).press("Enter");
  await expect(fit(page)).toContainText("1 is apart.", { timeout: 30_000 });
  await expect(fit(page)).toContainText("1 pair is more than 5 mm apart, so the gap was not measured.");
  await expect(fit(page)).toContainText("How far a printer or a cutter is off.");
  await expect(fit(page)).toContainText(
    "Pieces less than 0.001 mm apart, or in each other by less, count as touching.",
  );
  await expect(fit(page)).toContainText("saved as version 1");

  // One on the other, and 0.1 mm into it. The plate is 60 × 40 mm with round corners of 3 mm and four holes of 4 mm.
  await move(page, "Plate 2", [0, 0, 4.9]);
  await height(page, "Plate 2", 6);
  // Only one of the two is under the picture.
  await expect(fit(page)).toHaveCount(0);
  await button.click();
  await expect(page.getByRole("region", { name: "Picked: Plate 2" })).toHaveCount(0);
  await expect(fit(page)).toContainText(
    "This is about an earlier design. Changed since: where Plate 2 is, Plate 2, the shape.",
  );
  // The old results are folded away, so that they are not read as true now.
  await expect(fit(page).getByText("1 is apart.", { exact: false })).toBeHidden();
  await fit(page).getByText("Results for the earlier design").click();
  await expect(fit(page).getByText("1 is apart.", { exact: false })).toBeVisible();
  await fit(page).getByRole("button", { name: "Check again" }).click();
  await expect(pairs(page)).toContainText(["OverlapPlate and Plate 2"], { timeout: 30_000 });
  const area = 60 * 40 - (4 - Math.PI) * 9 - 4 * Math.PI * 4;
  await expect(pairs(page)).toContainText("About 0.099 mm into each other.");
  // The rest of the numbers are one press away.
  await pairs(page).getByText("Numbers").click();
  await expect(pairs(page)).toContainText(
    `They share ${Math.round(area / 10)} mm³, about 0.099 mm thick, around 0, 0, 4.95 mm.`,
  );
  await expect(fit(page)).toContainText("1 pair of pieces overlaps.");
  await expect(fit(page)).toContainText("An overlap can be meant");
  await expect(fit(page)).not.toContainText("earlier design");
  await accessible(page);

  // The pair is lit in the model, until it is pressed again or a piece is picked.
  const pair = pairs(page).getByRole("button", { name: "Plate and Plate 2" });
  await pair.press("Enter");
  await expect(pair).toHaveAttribute("aria-pressed", "true");
  await expect.poll(async () => (await lit(page))?.split(" ").length).toBe(2);
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/fit.png` });
  await pair.press("Enter");
  await expect.poll(() => lit(page)).toBe("");
  await pair.press("Enter");
  await openPieces(page);
  await pieces(page).getByRole("button", { name: "Plate", exact: true }).click();
  await expect(fit(page)).toHaveCount(0);
  await expect.poll(async () => (await lit(page))?.split(" ").length).toBe(1);

  // Saved with what it was made from, so that it can say when it is out of date.
  const saved = (await sent(page, "save_result")).map(
    (s) => (s.args as { result: { kind: string; sources: object[]; files: { path: string }[] } }).result,
  );
  const reports = saved.filter((s) => s.kind === "test_report");
  expect(reports.map((r) => r.files.map((f) => f.path))).toEqual([["checks/fit.json"], ["checks/fit.json"]]);
  expect(reports[0]?.sources).toHaveLength(4);
  expect(problems).toEqual([]);
});

test("plates that touch, and plates with a gap that no eye sees", async ({ page }) => {
  await plates(page);
  await move(page, "Plate 2", [0, 0, 5]);
  await tab(page, "Model");
  await height(page, "Plate 2", 6);
  await page.getByRole("button", { name: "Check fit" }).click();
  await fit(page).getByRole("button", { name: "Check now" }).click();
  await expect(pairs(page)).toContainText(["TouchPlate and Plate 2They touch."], { timeout: 30_000 });
  await expect(fit(page)).not.toContainText("An overlap can be meant");
  await move(page, "Plate 2", [0, 0, 5.05]);
  await height(page, "Plate 2", 7);
  await page.getByRole("button", { name: "Check fit" }).click();
  await fit(page).getByRole("button", { name: "Check again" }).click();
  await expect(pairs(page)).toContainText(["ApartPlate and Plate 20.05 mm apart."], { timeout: 30_000 });
});

test("pieces without an exact shape are named, and a check that is not saved says so", async ({ page }) => {
  await open(page, { example: true }, { base: box(40, 20, 40) });
  await tab(page, "Model");
  await page.getByRole("button", { name: "Check fit" }).click();
  await page.evaluate(() => Object.assign(window, { refuseResult: "How the pieces fit" }));
  await fit(page).getByRole("button", { name: "Check now" }).click();
  await expect(fit(page).getByRole("alert")).toHaveText("The fit was not checked. The disk is full. Free some space.", {
    timeout: 30_000,
  });
  // A damaged file is not believed.
  await page.evaluate(() => Object.assign(window, { refuseResult: undefined, damage: "fit.json" }));
  await fit(page).getByRole("button", { name: "Check now" }).click();
  await expect(fit(page)).toContainText("The file of the last check is damaged. Check again.", { timeout: 30_000 });
  await page.evaluate(() => Object.assign(window, { damage: undefined }));
  await fit(page).getByRole("button", { name: "Check again" }).click();
  await expect(fit(page)).toContainText("No two pieces could be compared.", { timeout: 30_000 });
  await expect(fit(page)).toContainText(/Base, .*Uno.*: No 3D shape yet\./);
  await expect(fit(page)).toContainText("Joints were looked at here only as they are drawn.");
  await accessible(page);
});

test("in a project that is only read, the fit is checked and not saved", async ({ page }) => {
  await open(page, { example: true, readOnly: { reason: "open_elsewhere" } }, { base: box(40, 20, 40) });
  await tab(page, "Model");
  await page.getByRole("button", { name: "Check fit" }).click();
  await fit(page).getByRole("button", { name: "Check now" }).click();
  await expect(fit(page)).toContainText("Not saved, because this project is open for reading only.", {
    timeout: 30_000,
  });
  expect(await sent(page, "save_result")).toEqual([]);
  await fit(page).getByRole("button", { name: "Close" }).click();
  await expect(fit(page)).toHaveCount(0);
});

test("a click on the face of a cut picks the piece that fills it, not one hidden behind it", async ({ page }) => {
  // The small block is within the large one, all of it behind the cut.
  await open(page, { example: true }, { base: box(800, 800, 800), arm: box(600, 600, 300, [0, 0, -210]) });
  await tab(page, "Model");
  await expect(canvas(page)).toHaveAttribute("aria-label", /2 of 8 pieces/);
  await page.getByRole("button", { name: "Section" }).click();
  await choose(page.getByLabel("Cut across"), "depth");
  await expect(page.getByText("Cut open at", { exact: false })).toBeVisible();
  await canvas(page).click();
  await expect(page.getByRole("region", { name: "Picked: Base" })).toBeVisible();
  // Further back the cut goes through both in the same place. The base is drawn over the arm there.
  const where = page.getByRole("slider", { name: "Where" });
  await where.focus();
  for (let i = 0; i < 15; i++) await page.keyboard.press("ArrowLeft");
  await expect(where).toHaveValue("35");
  await openPieces(page);
  await pieces(page).getByRole("button", { name: "Arm", exact: true }).click();
  await expect(page.getByRole("region", { name: "Picked: Arm" })).toBeVisible();
  expect(await pixels(page, BLUE)).toBe(0);
  await canvas(page).click();
  await expect(page.getByRole("region", { name: "Picked: Base" })).toBeVisible();
});

test("a cut stays where it is when the view is opened again in the middle of a run", async ({ page }) => {
  await open(page, { example: true }, { base: box(40, 20, 40), arm: box(120, 12, 16, [60, 0, 0]) });
  await tab(page, "Model");
  await expect(canvas(page)).toHaveAttribute("aria-label", /2 of 8 pieces/);
  await page.getByRole("button", { name: "Section" }).click();
  await choose(page.getByLabel("Cut across"), "height");
  const at = page.getByText(/Cut open at .* mm across the height\./);
  const words = async () => (await at.textContent())?.match(/Cut open.*/)?.[0];
  const before = await words();
  const sizes = page.getByText(/mm wide, .* mm deep and .* mm high/);
  const designed = await sizes.textContent();
  await expect(async () => {
    await page.getByRole("button", { name: "Step", exact: true }).click();
    await expect(sizes).toBeVisible();
    expect(await sizes.textContent()).not.toBe(designed);
  }).toPass({ timeout: 40_000 });
  await tab(page, "Brief");
  await tab(page, "Model");
  await expect(at).toBeVisible();
  // The run has moved the arm, so that the product takes another room now.
  await expect(sizes).not.toHaveText(designed ?? "");
  expect(await words()).toBe(before);
});

const files = (page: Page) => page.getByRole("region", { name: "Export" });

interface Written {
  name: string;
  tool?: { name: string };
  about?: { id: string };
  files: { path: string; content: { content: string } }[];
}
const written = async (page: Page) =>
  (await sent(page, "save_result"))
    .map((s) => (s.args as { result: Written }).result)
    .filter((r) => r.tool?.name === "openform export");

test("a part and the product are written as each kind of file, and an old file says so", async ({ page }) => {
  const problems = await plates(page, { up: [0, 0, 1] });
  await tab(page, "Model");
  const button = page.getByRole("button", { name: "Export" });
  await button.press("Enter");
  await expect(button).toHaveAttribute("aria-expanded", "true");
  await expect(files(page)).toContainText("openform does not check whether a part can be printed or cut.");
  const write = files(page).getByRole("button", { name: "Write the file" });
  // The second plate stands 20 mm beside the first: 60 + 20 + 60. For a printer the two lie on the bed,
  // with the 6 mm that a slicer leaves between them.
  for (const [kind, size] of [
    ["STEP", "140 × 40 × 5 mm"],
    ["3MF", "126 × 40 × 5 mm"],
    ["STL", "126 × 40 × 5 mm"],
    // This one has y up, whatever the project has.
    ["GLB", "140 × 5 × 40 mm"],
  ] as const) {
    await files(page)
      .getByRole("radio", { name: new RegExp(`^${kind} `) })
      .check();
    await write.press("Enter");
    await expect(files(page).getByRole("status")).toHaveText(
      `exports/Desk arm.${kind.toLowerCase()} was written. Read back, it measures ${size}.`,
      { timeout: 30_000 },
    );
  }
  await choose(files(page).getByLabel("What"), { label: "Plate 2" });
  await files(page).getByRole("radio", { name: /^STL / }).check();
  await write.click();
  await expect(files(page)).toContainText("exports/Plate 2.stl was written. Read back, it measures 60 × 40 × 5 mm.", {
    timeout: 30_000,
  });
  const list = files(page).getByRole("list", { name: "Files in the project" }).getByRole("listitem");
  await expect(list).toHaveCount(5);
  await expect(files(page)).not.toContainText("Out of date");
  await accessible(page);
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/export.png` });

  const made = await written(page);
  expect(made.map((m) => m.files.map((f) => f.path))).toEqual([
    ["exports/Desk arm.step"],
    ["exports/Desk arm.3mf"],
    ["exports/Desk arm.stl"],
    ["exports/Desk arm.glb"],
    ["exports/Plate 2.stl"],
  ]);
  const start = (at: number) =>
    Buffer.from(made[at]?.files[0]?.content.content ?? "", "base64")
      .subarray(0, 12)
      .toString("latin1");
  expect(start(0)).toMatch(/^ISO-10303-21/);
  expect(start(1)).toMatch(/^PK/);
  expect(start(2)).toMatch(/^Made by open/);
  expect(start(3)).toMatch(/^glTF/);
  expect(made[4]?.about?.id).toBeTruthy();

  // Another height of the first plate: the product is out of date, and the file of the second plate is not.
  await page.keyboard.press("Escape");
  await expect(files(page)).toHaveCount(0);
  await height(page, "Plate", 8);
  await button.click();
  await expect(list.filter({ hasText: "Out of date. Changed since: Plate, the shape." })).toHaveCount(4);
  await expect(list.filter({ hasText: "exports/Plate 2.stl" })).not.toContainText("Out of date");
  // Written again, it is the same file in a new version.
  await choose(files(page).getByLabel("What"), { label: "The whole product, as designed" });
  await write.click();
  await expect(files(page)).toContainText("exports/Desk arm.stl was written. Read back, it measures 126 × 40 × 8 mm.", {
    timeout: 30_000,
  });
  await expect(list).toHaveCount(5);
  await expect(list.filter({ hasText: "Out of date" })).toHaveCount(3);
  expect(problems).toEqual([]);
});

test("pieces that are not in the file are named, and a file that cannot be kept is no file", async ({ page }) => {
  await plates(page, { empty: false });
  await tab(page, "Model");
  await page.getByRole("button", { name: "Export" }).click();
  await page.evaluate(() => Object.assign(window, { refuseResult: "as STEP" }));
  const write = files(page).getByRole("button", { name: "Write the file" });
  await write.click();
  await expect(files(page).getByRole("alert")).toHaveText(
    /^.* as STEP could not be saved\. The disk is full\. Free some space\.$/,
    { timeout: 30_000 },
  );
  await expect(files(page).getByRole("list", { name: "Files in the project" })).toHaveCount(0);
  await page.evaluate(() => Object.assign(window, { refuseResult: undefined }));
  await write.click();
  await expect(files(page).getByRole("status")).toContainText(
    "Not in it: Lid (No 3D shape yet), Shoulder (No 3D shape yet), Wrist (No 3D shape yet).",
    { timeout: 30_000 },
  );
  // So that it is still said after a restart.
  await expect(files(page).getByRole("list", { name: "Files in the project" })).toContainText(/, without 3 pieces/);
});

test("without an exact shape, or in a project that is only read, no file is offered", async ({ page }) => {
  await open(page, { example: true }, { base: box(40, 20, 40) });
  await tab(page, "Model");
  await page.getByRole("button", { name: "Export" }).click();
  await expect(files(page)).toContainText("No part has an exact shape yet.");
  await expect(files(page).getByRole("button", { name: "Write the file" })).toHaveCount(0);

  await open(page, { example: true, readOnly: { reason: "open_elsewhere" } }, { base: box(40, 20, 40) });
  await tab(page, "Model");
  await page.getByRole("button", { name: "Export" }).click();
  await expect(files(page)).toContainText("This project is open for reading only, so no file can be written.");
  await expect(files(page).getByRole("button", { name: "Write the file" })).toHaveCount(0);
});

test("a part can be written to a file without a 3D view, and before it has a place", async ({ page }) => {
  const writes = async () => {
    await page.getByRole("button", { name: "Export" }).click();
    await choose(files(page).getByLabel("What"), { label: "Plate" });
    await files(page).getByRole("button", { name: "Write the file" }).click();
    await expect(files(page)).toContainText("exports/Plate.step was written. Read back, it measures 60 × 40 × 5 mm.", {
      timeout: 30_000,
    });
  };
  await plates(page, { unplaced: true });
  await tab(page, "Model");
  await expect(page.locator("#panel-view3d")).toContainText("2 pieces are not drawn");
  await expect(page.getByRole("button", { name: "Check fit" })).toHaveCount(0);
  await writes();
  await accessible(page);
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/export-unplaced.png` });

  await page.addInitScript(() => {
    HTMLCanvasElement.prototype.getContext = () => null;
  });
  await plates(page);
  await tab(page, "Model");
  await expect(page.locator("#panel-view3d")).toContainText("This computer cannot draw the 3D view.");
  await expect(page.getByRole("button", { name: "Show all" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Check fit" })).toBeVisible();
  await writes();
});

test("the printable parts are looked at alone, without the bought ones", async ({ page }) => {
  const problems = await open(page, { example: true, extra: deskArm() });
  await tab(page, "Model");
  const full = page.getByRole("button", { name: "Full assembly" });
  const printable = page.getByRole("button", { name: "Printable parts" });
  await expect(full).toHaveAttribute("aria-pressed", "true");
  await openPieces(page);
  await expect(pieces(page).getByRole("button", { name: "Uno", exact: true })).toBeVisible();

  const picture = () =>
    page.evaluate(() => Object.entries(localStorage).find(([key]) => key.startsWith("openform.picture:"))?.[1]);
  await expect.poll(picture).toBeTruthy();
  const whole = await picture();

  await printable.click();
  await expect(printable).toHaveAttribute("aria-pressed", "true");
  // The card on Home keeps the whole product. A picture is taken at most every 2 s, so wait and draw again.
  await page.waitForTimeout(2100);
  await page.getByRole("button", { name: "Turn and zoom" }).click();
  await page.getByRole("button", { name: "Turn left" }).click();
  expect(await picture()).toBe(whole);
  await openPieces(page);
  await expect(pieces(page).getByRole("button", { name: "Base", exact: true })).toBeVisible();
  await openPieces(page);
  await expect(pieces(page).getByRole("button", { name: "Uno", exact: true })).toHaveCount(0);
  await expect(canvas(page)).not.toHaveAttribute("aria-label", /of 8 pieces/);
  await expect(page.getByText(/Only the .* to print\. .* hidden\./)).toBeVisible();
  await accessible(page);
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/printable.png` });

  await page.getByRole("button", { name: "Explode" }).click();
  await expect(canvas(page)).toHaveAttribute("data-apart", "0.5");
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/printable-exploded.png` });

  await full.click();
  await expect(canvas(page)).toHaveAttribute("aria-label", /of 8 pieces/);
  expect((await sent(page, "write")).length).toBe(0);
  expect(problems).toEqual([]);
});

test("the printable parts and the sketch open in the programs that are there", async ({ page }) => {
  const problems = await open(page, { example: true, extra: deskArm(), programs: ["bambu", "arduino"] });
  await tab(page, "Model");
  const other = page.getByRole("group", { name: "Open in another program" });
  const said = page.getByRole("status").filter({ hasText: "Sent" });
  await page.getByRole("button", { name: "Open in", exact: true }).click();
  // One that is not here leads to where to get it.
  await other.getByRole("button", { name: "Get Fusion" }).click();
  await expect.poll(async () => (await sent(page, "get_program")).length).toBe(1);

  await other.getByRole("button", { name: "Open in Bambu Studio" }).click();
  await expect(said).toHaveText("Sent to the program.", { timeout: 30_000 });
  await accessible(page);
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/open-in.png` });
  const [made] = await written(page);
  expect(made?.files.map((f) => f.path)).toEqual([expect.stringMatching(/^exports\/printable\/.+\.3mf$/)]);
  await other.getByRole("button", { name: "Open in Arduino IDE" }).click();
  await expect.poll(async () => (await sent(page, "open_in")).length).toBe(2);
  expect((await sent(page, "open_in")).map((c) => (c.args as { program: string }).program)).toEqual([
    "bambu",
    "arduino",
  ]);
  expect(problems).toEqual([]);
});
