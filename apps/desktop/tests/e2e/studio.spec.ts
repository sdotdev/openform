// Work on the shapes in the model itself: a piece is picked there, and its sizes are changed.
import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { type Core, fakeCore } from "./fake-core";
import { tab } from "./panel";

test.setTimeout(90_000);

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
  if (shapes) await page.addInitScript((shapes) => Object.assign(window, { openformSupply: { shapes } }), shapes);
  await page.goto("/");
  await expect(page.locator("#status")).toContainText("is ready.");
  await page.getByText("Name and folder").click();
  await page.getByLabel("Name").fill("Desk arm");
  await page.getByLabel("Folder for the new project", { exact: true }).fill("/work/desk-arm");
  await page.getByRole("button", { name: "Start making", exact: true }).press("Enter");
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
  await page.mouse.click(x + 4, y + height - 4);
  await expect(picked).toHaveCount(0);
  await page.mouse.move(x + width / 2, y + height / 2);
  await page.mouse.down();
  await page.mouse.move(x + width / 2 + 30, y + height / 2, { steps: 5 });
  await page.mouse.move(x + width / 2, y + height / 2, { steps: 5 });
  await page.mouse.up();
  await expect(picked).toHaveCount(0);

  // It stays picked behind another tab, and a piece without a shape can be picked too.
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
