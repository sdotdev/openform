import AxeBuilder from "@axe-core/playwright";
import { expect, type Locator, type Page, test } from "@playwright/test";
import { choose } from "./choose";
import { type Core, fakeCore, sent } from "./fake-core";
import { tab } from "./panel";

interface Edit {
  record: { record: string; value: Record<string, unknown> };
}

async function open(page: Page, core: Core = {}) {
  await fakeCore(page, { example: true, ...core });
  await page.goto("/");
  await expect(page.locator("#status")).toContainText("is ready.");
  await page.getByText("Name and folder").click();
  await page.getByLabel("Name").fill("Desk arm");
  await page.getByLabel("Folder for the new project", { exact: true }).fill("/work/desk-arm");
  await page.getByRole("button", { name: "Send message" }).press("Enter");
  await expect(page.getByRole("tab", { name: "Brief" })).toBeVisible();
}

const show = async (page: Page) => {
  await tab(page, "Materials");
  await expect(page.getByRole("heading", { name: "What the parts are made of" })).toBeVisible();
};

/** The library stays behind a button. */
const browse = async (page: Page) => {
  await page.getByRole("button", { name: "Browse library" }).click();
  await expect(page.getByRole("heading", { name: "Library" })).toBeVisible();
};

/** Opens one of the folded tools. */
const unfold = (page: Page, title: string) => page.getByRole("heading", { name: title }).click();

/** A card shows its buttons and figures while it is picked. */
const pick = async (card: Locator) => {
  const tile = card.locator("button[aria-expanded]");
  if ((await tile.getAttribute("aria-expanded")) === "false") await tile.click();
};

const written = async (page: Page) => {
  const all = await sent(page, "change_project");
  return (all.at(-1)?.args as { edits: Edit[] } | undefined)?.edits ?? [];
};

const loaded = (page: Page, part: string) =>
  page.evaluate((part) => performance.getEntriesByType("resource").some((e) => e.name.includes(part)), part);

test("the library is no part of the first screen, and is fetched once a project is open", async ({ page }) => {
  await fakeCore(page, { example: true });
  await page.goto("/");
  await expect(page.locator("#status")).toContainText("is ready.");
  expect(await loaded(page, "MaterialsPanel-")).toBe(false);
  await open(page);
  await expect.poll(() => loaded(page, "MaterialsPanel-")).toBe(true);
});

test("the parts come first, each with its material, and the library waits behind a button", async ({ page }) => {
  await open(page);
  await show(page);
  const parts = page.getByRole("list", { name: "Parts and their materials" }).getByRole("listitem");
  await expect(parts.first()).toBeVisible();
  await expect(parts.filter({ hasText: "Base" })).toHaveCount(1);
  await expect(page.getByRole("list", { name: "Materials found" })).toHaveCount(0);
  await browse(page);
  await page.getByRole("button", { name: "Close library" }).click();
  await expect(page.getByRole("list", { name: "Materials found" })).toHaveCount(0);
});

test("a part with no material says so, and offers the way to give it one", async ({ page }) => {
  await open(page, {
    change: (project) => ({
      ...project,
      parts: project.parts.map((p) =>
        p.name === "Lid"
          ? ({ ...p, mass: { from: "supplied", mass: { state: "unknown", reason: "Not weighed." } } } as typeof p)
          : p,
      ),
    }),
  });
  await show(page);
  const lid = page
    .getByRole("list", { name: "Parts and their materials" })
    .getByRole("listitem")
    .filter({ hasText: "Lid" });
  await expect(lid).toContainText("Not chosen yet");
  await lid.getByRole("button", { name: /^Add its shape first/ }).click();
  await expect(page.locator("#panel-parts")).toBeFocused();
});

test("a material is found by another name, compared, and added with its source", async ({ page }) => {
  await open(page);
  await show(page);
  await browse(page);
  await page.getByLabel(/^Search \d+ materials/).fill("perspex");
  const found = page.getByRole("list", { name: "Materials found" }).getByRole("listitem");
  await expect(found.first()).toContainText("g/cm³");
  await pick(found.first());
  await found.first().getByText("Figures and sources").click();
  await expect(found.first()).toContainText("Source:");
  await expect(found.first()).toContainText("Licence:");

  await page.getByLabel(/^Search \d+ materials/).fill("aluminium");
  await pick(found.nth(0));
  await found
    .nth(0)
    .getByRole("button", { name: /^Compare/ })
    .press("Enter");
  await pick(found.nth(1));
  await found
    .nth(1)
    .getByRole("button", { name: /^Compare/ })
    .press("Enter");
  await expect(page.getByRole("table", { name: "Compared" }).getByRole("columnheader")).toHaveCount(3);

  await page.getByLabel(/^Search \d+ materials/).fill("perspex");
  await pick(found.first());
  await found.first().getByRole("button", { name: /^Add/ }).press("Enter");
  await expect(found.first().getByRole("button", { name: /^Added/ })).toBeDisabled();
  const [edit] = await written(page);
  expect(edit?.record.record).toBe("material");
  await page.getByText("Sources and credits").click();
  await expect(page.locator("details[open] li").filter({ hasText: "US government work." }).first()).toBeVisible();
});

test("a weighed part is saved as the user's measurement, for the core to mark", async ({ page }) => {
  await open(page);
  await show(page);
  await unfold(page, "Correct by weighing");
  await choose(page.getByLabel("Part", { exact: true }), { label: "Arm" });
  await page.getByLabel("Grams shown").fill("12");
  await page.locator("#panel-materials").getByLabel("Pieces").fill("2");
  await page.getByRole("button", { name: "Save the weight" }).press("Enter");
  await expect(page.getByLabel("Grams shown")).toHaveValue("");
  const [edit] = await written(page);
  const mass = edit?.record.value.mass as { masses: { mass: Record<string, unknown>; made_for: string }[] };
  expect(mass.masses[0]).toMatchObject({
    made_for: "",
    mass: { number: 0.006, unit: "kg", evidence: { supplied_by: "user", obtained: "measured" } },
  });
});

test("a second weighing on the same day is the one that counts", async ({ page }) => {
  await open(page);
  await show(page);
  await unfold(page, "Correct by weighing");
  await choose(page.getByLabel("Part", { exact: true }), { label: "Arm" });
  for (const grams of ["120", "12"]) {
    await page.getByLabel("Grams shown").fill(grams);
    await page.getByRole("button", { name: "Save the weight" }).click();
    await expect(page.getByLabel("Grams shown")).toHaveValue("");
  }
  const [edit] = await written(page);
  const mass = edit?.record.value.mass as { masses: { mass: { number: number } }[] };
  // The first of equally trusted figures of one day is the one that is used.
  expect(mass.masses[0]?.mass.number).toBe(0.012);
});

test("a corrected copy of a wood asks how damp it was", async ({ page }) => {
  await open(page);
  await show(page);
  await browse(page);
  await unfold(page, "Correct by weighing");
  await page.getByLabel(/^Search \d+ materials/).fill("oak");
  const found = page.getByRole("list", { name: "Materials found" }).getByRole("listitem");
  await pick(found.first());
  await found.first().getByRole("button", { name: /^Add/ }).click();
  const made = page.getByRole("region", { name: "What the parts are made of" });
  const wood = await made.getByLabel("Base").locator("option").last().textContent();
  await choose(made.getByLabel("Base"), { label: wood ?? "" });
  await choose(page.getByLabel("Part", { exact: true }), { label: "Base" });
  await page.getByRole("checkbox", { name: /Also keep a copy/ }).check();
  // A figure that nobody gave must not become a measurement, so it starts empty and is needed.
  await expect(page.getByLabel("Moisture in the wood, %")).toHaveValue("");
  await page.getByLabel("Grams shown").fill("25");
  const before = (await sent(page, "change_project")).length;
  await page.getByRole("button", { name: "Save the weight" }).click();
  expect(await sent(page, "change_project")).toHaveLength(before);
  await page.getByLabel("Moisture in the wood, %").fill("9");
  await page.getByRole("button", { name: "Save the weight" }).click();
  await expect(page.getByRole("list", { name: "Materials in this project" })).toContainText("(weighed)");
});

test("weights that make no sense are refused in words, and nothing is written", async ({ page }) => {
  await open(page);
  await show(page);
  await unfold(page, "Correct by weighing");
  await page.getByLabel("Grams shown").fill("0.5");
  await page.getByRole("button", { name: "Save the weight" }).click();
  await expect(page.locator("#panel-materials").getByRole("alert").filter({ hasText: "scales" })).toContainText(
    "too coarse",
  );
  expect(await written(page)).toEqual([]);
});

test("nothing from a datasheet counts until it is ticked, and a doubt is settled", async ({ page }) => {
  await open(page);
  await show(page);
  await unfold(page, "Import a datasheet");
  await page.getByLabel("Text copied from the datasheet").fill("Density: 1.24 g/cm3\nTensile strength: 2,346 MPa");
  await page.getByRole("button", { name: "Find figures" }).press("Enter");
  const keep = page.getByRole("button", { name: "Keep the ticked figures" });
  await expect(keep).toBeDisabled();
  expect(await written(page)).toEqual([]);

  // Two ways to read it, and ticking one unticks the other.
  const [small, large] = [
    page.getByRole("checkbox", { name: "Tensile strength read as 2.346 MPa" }),
    page.getByRole("checkbox", { name: "Tensile strength read as 2346 MPa" }),
  ];
  await small.check();
  await large.check();
  await expect(small).not.toBeChecked();
  await page.getByLabel("Which datasheet").fill("Maker's sheet");
  await page.getByLabel("Its date").fill("2026-01-02");
  await page.getByLabel("Name", { exact: true }).fill("Shop PLA");
  await keep.click();
  await expect(page.getByRole("alert").filter({ hasText: "settle" })).toBeVisible();
  expect(await written(page)).toEqual([]);

  await page
    .getByRole("checkbox", { name: /I have checked this/ })
    .nth(1)
    .check();
  await keep.click();
  await expect(page.getByRole("list", { name: "Materials in this project" })).toContainText("Shop PLA");
  const [edit] = await written(page);
  const properties = edit?.record.value.properties as Record<string, { value: { evidence: object } }[]>;
  // Only what was ticked.
  expect(Object.keys(properties)).toEqual(["tensile_strength"]);
  expect(properties.tensile_strength?.[0]?.value.evidence).toMatchObject({
    supplied_by: "manufacturer",
    obtained: "datasheet",
    source: "Maker's sheet",
    confirmed_by_user: expect.stringMatching(/^\d{4}-\d\d-\d\d$/),
  });
});

test("a project that cannot be changed offers no way to change it", async ({ page }) => {
  await open(page, { readOnly: { reason: "open_elsewhere" } });
  await show(page);
  await browse(page);
  await expect(page.getByRole("button", { name: "Save the weight" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: /^Add / })).toHaveCount(0);
  await expect(page.getByLabel("Text copied from the datasheet")).toHaveCount(0);
});

for (const scheme of ["dark", "light"] as const) {
  test(`the materials panel passes the accessibility checks, ${scheme}`, async ({ page }) => {
    await open(page);
    await page.keyboard.press("Control+k");
    await page.getByRole("combobox", { name: "Search commands" }).fill(`Use ${scheme} theme`);
    await page.keyboard.press("Enter");
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await show(page);
    await browse(page);
    await unfold(page, "Correct by weighing");
    await unfold(page, "Import a datasheet");
    await page.getByLabel("Text copied from the datasheet").fill("Density: 1.24 g/cm3");
    await page.getByRole("button", { name: "Find figures" }).click();
    const found = page.getByRole("list", { name: "Materials found" }).getByRole("listitem");
    await pick(found.nth(0));
    await found
      .nth(0)
      .getByRole("button", { name: /^Compare/ })
      .click();
    await pick(found.nth(1));
    await found
      .nth(1)
      .getByRole("button", { name: /^Compare/ })
      .click();
    const { violations } = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"])
      .analyze();
    expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join(", ")}`)).toEqual([]);
    await page.screenshot({ path: `test-results/materials-${scheme}.png` });
  });
}

test("what was typed is still there after going to another stage and back", async ({ page }) => {
  await open(page);
  await show(page);
  await unfold(page, "Correct by weighing");
  await unfold(page, "Import a datasheet");
  await page.getByLabel("Grams shown").fill("12.5");
  const sheet = page.getByLabel("Text copied from the datasheet");
  await sheet.fill("Density 1.24 g/cm3");
  await page.getByRole("button", { name: "Find figures" }).click();
  await page.locator("#panel-materials").getByRole("checkbox").first().check();
  for (const name of ["Brief", "Team"]) await tab(page, name);
  await tab(page, "Materials");
  await expect(page.getByLabel("Grams shown")).toHaveValue("12.5");
  await expect(sheet).toHaveValue("Density 1.24 g/cm3");
  await expect(page.locator("#panel-materials").getByRole("checkbox").first()).toBeChecked();
});

test("the command to weigh a part opens the scale and takes the keyboard there", async ({ page }) => {
  await open(page);
  await page.keyboard.press("Control+k");
  await page.getByRole("combobox", { name: "Search commands" }).fill("Weigh a part");
  await page.keyboard.press("Enter");
  await expect(page.getByLabel("Grams shown")).toBeVisible();
  await expect(page.locator("#panel-materials summary").filter({ hasText: "Correct by weighing" })).toBeFocused();
});
