import { readFileSync } from "node:fs";
import AxeBuilder from "@axe-core/playwright";
import { expect, type Locator, type Page, test } from "@playwright/test";
import { type Core, fakeCore, sent } from "./fake-core";
import { tab } from "./panel";

const file = (name: string) => new URL(`../../../../packages/cad/tests/files/${name}`, import.meta.url);

// The real engines work here, and a script waits for Python to start. On a slow computer that takes a while.
test.setTimeout(120_000);

/** A box of 40 × 20 × 5 as text STL, which names no unit. */
function box(x: number, y: number, z: number) {
  const corner = (n: number) => [n & 1 ? x : 0, n & 2 ? y : 0, n & 4 ? z : 0].join(" ");
  const sides = [
    [0, 2, 3, 1],
    [4, 5, 7, 6],
    [0, 1, 5, 4],
    [2, 6, 7, 3],
    [0, 4, 6, 2],
    [1, 3, 7, 5],
  ];
  const facets = sides.flatMap(([a, b, c, d]) => [
    [a, b, c],
    [a, c, d],
  ]);
  const text = facets.map(
    (f) =>
      `facet normal 0 0 0\nouter loop\n${f.map((n) => `vertex ${corner(n as number)}`).join("\n")}\nendloop\nendfacet`,
  );
  return Buffer.from(`solid box\n${text.join("\n")}\nendsolid box\n`);
}

async function open(page: Page, core: Core = {}) {
  const problems: string[] = [];
  page.on("console", (m) => {
    if (m.type() === "error") problems.push(m.text());
  });
  page.on("pageerror", (e) => problems.push(e.message));
  await fakeCore(page, { empty: true, ...core });
  await page.goto("/");
  await expect(page.locator("#status")).toContainText("is ready.");
  await page.getByText("Name and folder").click();
  await page.getByLabel("Name").fill("Desk arm");
  await page.getByLabel("Folder for the new project", { exact: true }).fill("/work/desk-arm");
  await page.getByRole("button", { name: "Send message" }).press("Enter");
  await expect(page.getByRole("tab", { name: "Brief" })).toBeVisible();
  await tab(page, "Parts");
  return problems;
}

const choose = (page: Page, name: string, buffer: Buffer) =>
  page
    .getByLabel("Open a CAD file")
    .and(page.locator("input"))
    .setInputFiles({ name, mimeType: "application/octet-stream", buffer });

const part = (page: Page, name: string) =>
  page
    .getByRole("list", { name: "Parts" })
    .locator("> li")
    .filter({ has: page.getByText(`${name} × 1`, { exact: true }) });

const problem = (page: Page) => page.locator("#panel-parts").getByRole("alert");

async function accessible(page: Page) {
  const { violations } = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"])
    .analyze();
  expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join(", ")}`)).toEqual([]);
}

test("an STL file: its unit is asked, and it becomes a part with a size, a weight and a place in 3D", async ({
  page,
}) => {
  const problems = await open(page);
  await choose(page, "Lid <a>.stl", box(40, 20, 5));
  const ask = page.getByRole("form", { name: "About this file" });
  await expect(ask).toContainText("40 × 20 × 5 mm");
  await expect(ask).toContainText("1,016 × 508 × 127 mm");
  // Nothing is taken for granted.
  await expect(ask.getByRole("button", { name: "Add the part" })).toBeDisabled();
  await accessible(page);
  await ask.getByLabel("Centimetres").check();
  await ask.getByRole("button", { name: "Add the part" }).press("Enter");
  const lid = part(page, "Lid a");
  await expect(lid).toContainText("400 × 200 × 50 mm, 4,000 cm³", { timeout: 20_000 });
  await expect(lid).toContainText("Weight not known. Choose what it is made of below.");
  await expect(lid).not.toContainText("Contact not to be trusted");
  await lid.getByLabel("Made of").selectOption({ label: "Aluminium 6061" });
  await expect(lid).toContainText("10900 g (10800 to 10900)");
  await lid.getByText("Where this weight comes from").click();
  await expect(lid).toContainText("Source: Its volume times the density of Aluminium");
  await accessible(page);
  await tab(page, "Model");
  await expect(page.locator("canvas")).toHaveAttribute("aria-label", /3D view of 1 of 1 pieces/);
  await expect(page.locator("#panel-view3d")).toContainText("400 mm wide");
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/lid.png` });

  const saved = (await sent(page, "save_result")).map((s) => (s.args as { result: Saved }).result);
  expect(saved.map((s) => s.files.map((f) => f.path))).toEqual([
    ["cad/Lid a/Lid a.stl", "cad/Lid a/source.json"],
    ["cad/Lid a/made/view.bin", "cad/Lid a/made/part.solids.json", "cad/Lid a/made/shape.json"],
  ]);
  // So that a newer file makes the shape out of date.
  expect(saved[1]?.sources.map((s) => s.source.artifact_id)).toEqual([saved[0]?.id]);
  // The user's file as it was, to the byte.
  expect(Buffer.from(saved[0]?.files[0]?.content.content ?? "", "base64")).toEqual(box(40, 20, 5));
  expect(JSON.parse(saved[0]?.files[1]?.content.content ?? "")).toEqual({ format: 1, unit_mm: 10 });
  expect(problems).toEqual([]);
});

interface Saved {
  id: string;
  sources: { source: { artifact_id: string }; revision: string }[];
  files: { path: string; content: { content: string } }[];
}

test("a STEP file is dropped on the window, and only the chosen parts of it are taken", async ({ page }) => {
  const problems = await open(page);
  const bytes = readFileSync(file("assembly-named.step")).toString("base64");
  const files = await page.evaluateHandle((bytes) => {
    const data = new DataTransfer();
    data.items.add(new File([Uint8Array.from(atob(bytes), (c) => c.charCodeAt(0))], "servo.step"));
    return data;
  }, bytes);
  await page.dispatchEvent("#panel-parts", "dragover", { dataTransfer: files });
  await expect(page.getByText("Drop a STEP or STL file to add it as a part")).toBeVisible();
  await page.dispatchEvent("#panel-parts", "drop", { dataTransfer: files });
  const ask = page.getByRole("form", { name: "About this file" });
  await expect(ask).toBeVisible({ timeout: 20_000 });
  await expect(ask).not.toContainText("unit");
  await expect(page.getByText("Drop a STEP or STL file to add it as a part")).toBeHidden();
  await ask.getByRole("checkbox").first().uncheck();
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/ask.png` });
  await ask.getByRole("button", { name: "Add the part" }).click();
  await expect(part(page, "servo")).toContainText("mm", { timeout: 20_000 });
  const [source] = (await sent(page, "save_result")).map((s) => (s.args as { result: Saved }).result);
  const said = source?.files[1]?.content.content ?? "";
  expect(JSON.parse(said).bodies).not.toContain(0);
  expect(problems).toEqual([]);
});

test("a file that cannot be read says why, and changes nothing", async ({ page }) => {
  await open(page);
  await choose(page, "notes.stl", Buffer.from("hello"));
  await expect(problem(page)).toContainText("notes.stl could not be opened. This is not a STEP or STL file");
  expect(await sent(page, "change_project")).toEqual([]);
  expect(await sent(page, "save_result")).toEqual([]);
});

test("after a file that cannot be read, those that wait are not opened, and it says so", async ({ page }) => {
  await open(page);
  await page
    .locator("#panel-parts input[type=file]")
    .setInputFiles(["a.stl", "b.stl"].map((name) => ({ name, mimeType: "", buffer: Buffer.from("hello") })));
  await expect(problem(page)).toContainText("a.stl could not be opened.");
  await expect(problem(page)).toContainText("The other file was not opened.");
});

test("a file that is too large is refused before it is read", async ({ page }) => {
  await open(page);
  await page.evaluate(() => {
    const file = new File(["x"], "huge.step");
    Object.defineProperty(file, "size", { value: 51 * 2 ** 20 });
    const drop = new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer: new DataTransfer() });
    Object.defineProperty(drop, "dataTransfer", { value: { types: ["Files"], files: [file] } });
    document.body.dispatchEvent(drop);
  });
  await expect(problem(page)).toContainText("huge.step could not be opened. It is larger than 50 MB");
});

test("a file that is stopped leaves nothing behind", async ({ page }) => {
  await open(page);
  await choose(page, "lid.stl", box(4, 2, 1));
  await expect(page.getByRole("form", { name: "About this file" })).toBeVisible();
  await page.getByRole("button", { name: "Stop" }).click();
  await expect(page.getByRole("button", { name: "Open a CAD file" })).toBeVisible();
  await expect(problem(page)).toHaveCount(0);
  expect(await sent(page, "change_project")).toEqual([]);
});

const add = async (page: Page, name: string, buffer: Buffer) => {
  await choose(page, name, buffer);
  await page.getByLabel("Millimetres").check();
  await page.getByRole("button", { name: "Add the part" }).click();
};

test("a save that fails takes the half-made part away again", async ({ page }) => {
  await open(page);
  await page.evaluate(() => Object.assign(window, { refuseResult: "the file" }));
  await add(page, "lid.stl", box(4, 2, 1));
  await expect(problem(page)).toContainText("lid.stl could not be saved. The disk is full. Free some space.");
  await expect(page.getByText("No parts yet.")).toBeVisible();
});

test("a shape that could not be saved is made again from the kept file", async ({ page }) => {
  await open(page);
  await page.evaluate(() => Object.assign(window, { refuseResult: "the shape" }));
  await add(page, "lid.stl", box(4, 2, 1));
  await expect(problem(page)).toContainText("The disk is full.");
  await expect(part(page, "lid")).toContainText("its shape has not been made yet");
  await page.evaluate(() => Object.assign(window, { refuseResult: undefined }));
  await part(page, "lid").getByRole("button", { name: "Make its shape again" }).click();
  await expect(part(page, "lid")).toContainText("4 × 2 × 1 mm, 8 mm³");
});

test("a newer file whose shape could not be saved leaves the old shape, marked as out of date", async ({ page }) => {
  await open(page);
  await add(page, "lid.stl", box(4, 2, 1));
  await expect(part(page, "lid")).toContainText("4 × 2 × 1 mm");
  await expect(part(page, "lid")).not.toContainText("Shape out of date");
  await page.evaluate(() => Object.assign(window, { refuseResult: "the shape" }));
  await part(page, "lid")
    .locator("input[type=file]")
    .setInputFiles({ name: "new.stl", mimeType: "", buffer: box(8, 2, 1) });
  await page.getByLabel("Millimetres").check();
  await page.getByRole("button", { name: "Add the part" }).click();
  await expect(part(page, "lid")).toContainText("Shape out of date");
  await expect(part(page, "lid")).toContainText("4 × 2 × 1 mm");
  await page.evaluate(() => Object.assign(window, { refuseResult: undefined }));
  await part(page, "lid").getByRole("button", { name: "Make its shape again" }).click();
  await expect(part(page, "lid")).toContainText("8 × 2 × 1 mm");
  await expect(part(page, "lid")).not.toContainText("Shape out of date");
});

test("a second part stands beside the first, a newer file replaces one, and one can be removed", async ({ page }) => {
  await open(page);
  await add(page, "lid.stl", box(40, 20, 5));
  await expect(part(page, "lid")).toContainText("40 × 20 × 5 mm");
  await add(page, "lid.stl", box(10, 10, 10));
  await expect(page.getByRole("status").filter({ hasText: "beside" })).toContainText(
    "lid 2 was added. It stands beside the other parts, because nobody has said yet where it belongs.",
  );
  const pieces = (await sent(page, "change_project")).flatMap(
    (s) => (s.args as { edits: { record: { record: string; value: { place: { at_mm: number[] } } } }[] }).edits,
  );
  expect(pieces.flatMap((e) => (e.record?.record === "instance" ? [e.record.value.place.at_mm] : []))).toEqual([
    [0, 0, 0],
    [60, 0, 0],
  ]);

  const second = part(page, "lid 2");
  await second.getByLabel("Made of").selectOption({ label: "Aluminium 6061" });
  await expect(second).toContainText(/2\.7\d? g/);
  await second.locator("input[type=file]").setInputFiles({ name: "new.stl", mimeType: "", buffer: box(20, 10, 10) });
  await page.getByLabel("Millimetres").check();
  await page.getByRole("button", { name: "Add the part" }).click();
  // The weight follows the new shape.
  await expect(second).toContainText("20 × 10 × 10 mm");
  await expect(second).toContainText(/5\.4\d? g/);
  await expect(second).toContainText("cad/lid 2/new.stl");

  await second.getByRole("button", { name: "Remove lid 2" }).click();
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/remove.png` });
  await expect(second).toContainText("Its files stay in the folder cad/lid 2.");
  await second.getByRole("button", { name: "Remove it" }).click();
  await expect(second).toHaveCount(0);
  await expect(part(page, "lid")).toHaveCount(1);
  const last = async () => (await sent(page, "change_project")).at(-1)?.args as { edits: Edited[] };
  expect((await last()).edits.map((e) => `${e.edit} ${e.target?.record}`)).toEqual([
    "remove artifact",
    "remove artifact",
    "remove instance",
    "remove part",
  ]);

  // A material that the project has is not written again, and filament counts as printed.
  await part(page, "lid").getByLabel("Made of").selectOption({ label: "Aluminium 6061" });
  await expect(part(page, "lid")).toContainText(/10\.\d g/);
  expect((await last()).edits.map((e) => e.record?.record)).toEqual(["part"]);
  await part(page, "lid").getByLabel("Made of").selectOption({ label: "PLA" });
  // The print's estimated weight is written afterwards, so look for the write that brought the material.
  const added = async () =>
    (await sent(page, "change_project"))
      .map((c) => (c.args as { edits: Edited[] }).edits)
      .findLast((edits) => edits[0]?.record?.record === "material");
  await expect.poll(async () => (await added())?.map((e) => e.record?.record)).toEqual(["material", "part"]);
  expect((await added())?.[1]?.record?.value).toMatchObject({ mass: { process: { process: "printed" } } });

  // The same choice stands beside the part in the Materials view, with the whole library.
  await tab(page, "Materials");
  const row = page.getByRole("list", { name: "Parts and their materials" }).getByRole("listitem");
  await row.filter({ hasText: "lid" }).getByLabel("Made of").selectOption({ label: "Aluminium 7075" });
  await expect.poll(async () => (await last()).edits[0]?.record?.value).toMatchObject({ name: "Aluminium 7075" });
});

interface Edited {
  edit: string;
  target?: { record: string };
  record?: { record: string; value: unknown };
}

test("a very detailed part says that its contact is not to be trusted", async ({ page }) => {
  await open(page);
  await choose(page, "nist.stp", readFileSync(file("nist_ctc_03_asme1_rc.stp")));
  const nist = part(page, "nist");
  await expect(nist).toContainText("Contact not to be trusted", { timeout: 35_000 });
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/nist.png` });
  await expect(nist).toContainText(/a touch can seem to start up to [\d.]+ mm too early/);
});

test("a project that is read only shows its parts and opens no file", async ({ page }) => {
  await open(page, { readOnly: { reason: "open_elsewhere" }, empty: false });
  await expect(page.getByRole("list", { name: "Parts" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Open a CAD file" })).toHaveCount(0);
});

test("the CAD engine loads only when a file is opened", async ({ page }) => {
  await open(page);
  await expect(page.getByRole("button", { name: "Open a CAD file" })).toBeVisible();
  const loaded = () =>
    page.evaluate(() => performance.getEntriesByType("resource").some((e) => /worker|\.wasm/.test(e.name)));
  expect(await loaded()).toBe(false);
});

test("the same shapes are drawn once: after another save the view stays as the user turned it", async ({ page }) => {
  await open(page);
  await add(page, "lid.stl", box(40, 20, 5));
  await expect(part(page, "lid")).toContainText("40 × 20 × 5 mm");
  const canvas = page.locator("#panel-view3d canvas");
  const shown = () => canvas.evaluate((c: HTMLCanvasElement) => Number(c.dataset.shown));
  await part(page, "lid").getByLabel("Made of").selectOption({ label: "Aluminium 6061" });
  await expect(part(page, "lid")).toContainText("Where this weight comes from");
  await tab(page, "Model");
  await expect(page.locator("#panel-view3d")).toContainText("40 mm wide");
  await page.waitForTimeout(500);
  const before = await shown();
  await page.getByRole("menuitem", { name: "File" }).click();
  await page.getByRole("menuitem", { name: "Reload from the folder" }).click();
  await page.waitForTimeout(500);
  expect(await shown()).toBe(before);
});

test("a part whose triangles are damaged says so, and is made again", async ({ page }) => {
  await open(page);
  await page.evaluate(() => Object.assign(window, { damage: "view.bin" }));
  await add(page, "lid.stl", box(4, 2, 1));
  await expect(part(page, "lid")).toContainText("4 × 2 × 1 mm");
  // The triangles are read when the model is shown.
  await tab(page, "Model");
  const read = async () => JSON.stringify(await sent(page, "read_result"));
  await expect.poll(read).toContain("view.bin");
  await tab(page, "Parts");
  await expect(part(page, "lid")).toContainText("Its shape cannot be shown. The file with its triangles is damaged.");
  await page.evaluate(() => Object.assign(window, { damage: undefined }));
  await part(page, "lid").getByRole("button", { name: "Make its shape again" }).click();
  await expect(part(page, "lid")).toContainText("4 × 2 × 1 mm");
  await tab(page, "Model");
  await expect(page.locator("#panel-view3d")).toContainText("4 mm wide");
});

test("a weight that could not follow the new shape says so, and is put right", async ({ page }) => {
  await open(page);
  await add(page, "lid.stl", box(10, 10, 10));
  const lid = part(page, "lid");
  await lid.getByLabel("Made of").selectOption({ label: "Aluminium 6061" });
  await expect(lid).toContainText(/2\.7\d? g/);
  await page.evaluate(() => Object.assign(window, { refuseChange: true }));
  await lid.locator("input[type=file]").setInputFiles({ name: "new.stl", mimeType: "", buffer: box(20, 10, 10) });
  await page.getByLabel("Millimetres").check();
  await page.getByRole("button", { name: "Add the part" }).click();
  await expect(lid).toContainText("20 × 10 × 10 mm");
  await expect(lid).toContainText("Weight out of date");
  // Also where it is picked in the model, beside the new size.
  await tab(page, "Model");
  await page.getByRole("list", { name: "Pieces" }).getByRole("button", { name: "lid" }).click();
  const picked = page.getByRole("region", { name: "Picked: lid" });
  await expect(picked).toContainText("20 × 10 × 10 mm");
  await expect(picked).toContainText("Weight out of date");
  await tab(page, "Parts");
  await page.evaluate(() => Object.assign(window, { refuseChange: false }));
  await lid.getByRole("button", { name: "Make its shape again" }).click();
  await expect(lid).toContainText(/5\.4\d? g/);
  await expect(lid).not.toContainText("Weight out of date");
  await tab(page, "Model");
  await expect(picked).toContainText(/5\.4\d? g/);
  await expect(picked).not.toContainText("Weight out of date");
});

test("a part without files can be removed", async ({ page }) => {
  await open(page);
  await page.evaluate(() => Object.assign(window, { refuseResult: "the file", refuseRemove: true }));
  await add(page, "lid.stl", box(4, 2, 1));
  // As when the app ends between the two saves.
  await expect(problem(page)).toBeVisible();
  await page.evaluate(() => Object.assign(window, { refuseRemove: false }));
  await part(page, "lid").getByRole("button", { name: "Remove lid" }).click();
  await part(page, "lid").getByRole("button", { name: "Remove it" }).click();
  await expect(page.getByText("No parts yet.")).toBeVisible();
});

test("a part that a joint or a wire needs has no Remove", async ({ page }) => {
  await open(page, { example: true, empty: false });
  await expect(page.getByRole("list", { name: "Parts" })).toBeVisible();
  await expect(page.locator("#panel-parts").getByRole("button", { name: /^Remove/ })).toHaveCount(0);
});

/**
 * Types sizes and presses in one go. A typed size is used by itself after a moment, and on a slow computer that
 * moment is over before the next step of a test.
 */
const typeAndMake = (part: Locator, sizes: Record<string, string>) =>
  part.evaluate((item, sizes) => {
    const labels = [...item.querySelectorAll("label")];
    for (const [name, value] of Object.entries(sizes)) {
      const field = labels.find((label) => label.textContent === name)?.control as HTMLInputElement;
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(field, value);
      field.dispatchEvent(new InputEvent("input", { bubbles: true }));
    }
    const make = [...item.querySelectorAll("button")].find((b) => b.textContent === "Make the part from this code");
    make?.click();
  }, sizes);

async function plate(page: Page) {
  await page.getByRole("button", { name: "Make a part from code" }).click();
  await expect(part(page, "Plate")).toContainText("60 × 40 × 5 mm", { timeout: 20_000 });
  return part(page, "Plate");
}

const results = async (page: Page) =>
  (await sent(page, "save_result")).map((s) => (s.args as { result: Saved }).result.files);

test("a part made by code follows its sizes, and the old one stays until the new one is ready", async ({ page }) => {
  const problems = await open(page);
  const it = await plate(page);
  await accessible(page);
  const width = it.getByLabel("Width");
  await expect(it).toContainText("20 to 300 mm");
  const saved = (await results(page)).length;
  const top = await width.evaluate((e) => e.getBoundingClientRect().top);

  // Between its two saves it is out of date, which must not flash up.
  await page.evaluate(() => {
    const seen = { late: false };
    Object.assign(window, { seen });
    const look = () => {
      seen.late ||= document.body.textContent.includes("Shape out of date");
    };
    new MutationObserver(look).observe(document.body, { childList: true, subtree: true, characterData: true });
  });
  // Every digit is a change, and only the last one is saved.
  await width.focus();
  await width.selectText();
  await page.keyboard.type("125", { delay: 60 });
  await expect(it).toContainText("The shape shown still has the old sizes.");
  await expect(it).toContainText("60 × 40 × 5 mm");
  await expect(it).not.toContainText("Shape out of date");
  expect(await width.evaluate((e) => e.getBoundingClientRect().top)).toBe(top);
  await expect(it).toContainText("125 × 40 × 5 mm");
  await expect(it).not.toContainText("old sizes");
  await expect(it).toContainText("Plate was made again.");
  await expect(width).toBeFocused();
  await expect(width).toHaveValue("125");
  expect(await width.evaluate((e) => e.getBoundingClientRect().top)).toBe(top);

  const [source, made] = (await results(page)).slice(saved);
  expect((await results(page)).length).toBe(saved + 2);
  expect(source?.map((f) => f.path)).toEqual(["cad/Plate/Plate.js", "cad/Plate/source.json"]);
  expect(JSON.parse(source?.[1]?.content.content ?? "")).toEqual({ format: 1, sizes: { width: 125 } });
  expect(made?.map((f) => f.path.split("/").at(-1))).toContain("part.step");

  // Changed while it is being made: the newest one counts.
  await it.getByLabel("Height").fill("10");
  // `expect` looks only a few times a second, and the part can be done sooner.
  await it.getByRole("button", { name: "Stop" }).waitFor();
  await it.getByLabel("Height").fill("12");
  await expect(it).toContainText("125 × 40 × 12 mm");
  expect(await page.evaluate(() => (window as unknown as { seen: { late: boolean } }).seen.late)).toBe(false);
  expect((await results(page)).length).toBe(saved + 4);
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/code.png` });
  expect(problems).toEqual([]);
});

test("a size that is not possible is refused in words, and one that the code cannot make can be taken back", async ({
  page,
}) => {
  await open(page);
  const it = await plate(page);
  const width = it.getByLabel("Width");
  const saved = (await results(page)).length;
  await width.fill("5");
  await expect(it).toContainText("Give a number from 20 to 300 mm.");
  await expect(width).toHaveAttribute("aria-invalid", "true");
  await accessible(page);
  await page.waitForTimeout(600);
  await expect(it).not.toContainText("The shape shown still has the old sizes.");
  await expect(it.getByRole("alert")).toHaveCount(0);
  expect((await results(page)).length).toBe(saved);

  await it.getByText("Its code").click();
  const code = it.getByLabel("Code of Plate");
  await code.fill(
    (await code.inputValue()).replace("let plate", 'if (width > 200) throw new Error("Too wide.");\n  let plate'),
  );
  await it.getByRole("button", { name: "Make the part from this code" }).click();
  await expect.poll(async () => (await results(page)).length).toBe(saved + 2);
  await width.fill("250");
  await expect(it.getByRole("alert")).toContainText("Plate could not be made.");
  await expect(it.getByRole("alert")).toContainText("Too wide.");
  await expect(width).toHaveValue("250");
  await expect(it).toContainText("60 × 40 × 5 mm");
  await it.getByRole("button", { name: "Go back to the old sizes" }).click();
  await expect(width).toHaveValue("60");
  await expect(it.getByRole("alert")).toHaveCount(0);
  expect((await results(page)).length).toBe(saved + 2);
});

test("code is edited, says its mistakes by line, and keeps the changed sizes that it still has", async ({ page }) => {
  await open(page);
  const it = await plate(page);
  await it.getByLabel("Width").fill("100");
  await it.getByLabel("Height").fill("8");
  await expect(it).toContainText("100 × 40 × 8 mm");
  await it.getByText("Its code").click();
  const code = it.getByLabel("Code of Plate");
  const first = await code.inputValue();

  await code.fill(first.replace("return plate;", "return plat;"));
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/editor.png` });
  await expect(it).toContainText("Its code, with changes that are not used yet");
  await it.getByRole("button", { name: "Make the part from this code" }).click();
  await expect(it.getByRole("alert")).toContainText(/Plate could not be made\..*line \d+/s);
  await expect(it).toContainText("100 × 40 × 8 mm");
  // Typed text is still there after a look at another stage.
  await tab(page, "Brief");
  await tab(page, "Parts");
  await it.getByText("Its code").click();
  await expect(code).toHaveValue(/return plat;/);

  // Height now allows less than 8, so only the width goes on.
  await code.fill(first.replace("min: 1, max: 100", "min: 1, max: 7"));
  await it.getByRole("button", { name: "Make the part from this code" }).click();
  await expect(it).toContainText("100 × 40 × 5 mm");
  await expect(it).toContainText("1 to 7 mm");
  await expect(it.getByRole("button", { name: "Undo my changes" })).toHaveCount(0);
  await accessible(page);
});

test("a size typed just before new code is made goes in with it", async ({ page }) => {
  await open(page);
  const it = await plate(page);
  await it.getByText("Its code").click();
  const code = it.getByLabel("Code of Plate");
  const first = await code.inputValue();
  // The new code allows less height, so one of the two cannot go on, and that is said.
  await code.fill(first.replace("min: 1, max: 100", "min: 1, max: 7"));
  await typeAndMake(it, { Width: "90", Height: "8" });
  await expect(it).toContainText("90 × 40 × 5 mm");
  await expect(it).toContainText("Height 8 was not used, because the new code does not allow it.");
  await expect(it.getByLabel("Width")).toHaveValue("90");
  await expect(it.getByLabel("Height")).toHaveValue("5");
  const saved = (await sent(page, "save_result")).map((s) => (s.args as { result: Saved }).result);
  const sources = saved.flatMap((s) => s.files.filter((f) => f.path.endsWith("source.json")));
  // Once as the first part, and once with the new code.
  expect(sources.map((f) => JSON.parse(f.content.content).sizes)).toEqual([undefined, { width: 90 }]);
});

test("a size typed while new code is made comes right after it", async ({ page }) => {
  await open(page);
  const it = await plate(page);
  await it.getByText("Its code").click();
  const code = it.getByLabel("Code of Plate");
  const first = await code.inputValue();
  const slow = "for (let i = 0; i < 40; i++) cad.makeSphere(5).cut(cad.makeBaseBox(3, 3, 30));";
  const slower = first.replace("let plate =", `${slow}\n  let plate =`).replace("min: 1, max: 100", "min: 1, max: 7");
  await code.fill(slower);
  await it.getByRole("button", { name: "Make the part from this code" }).click();
  await expect(it.getByRole("button", { name: "Stop" })).toBeVisible();
  await it.getByLabel("Width").fill("111");
  await it.getByLabel("Height").fill("9");
  await expect(it).toContainText("111 × 40 × 5 mm", { timeout: 30_000 });
  await expect(it).toContainText("Height 9 was not used, because the new code does not allow it.");
  await expect(it.getByLabel("Width")).toHaveValue("111");
  await expect(it).not.toContainText("still has the old sizes");
});

test("a size typed just before code that fails stays in its field, and the reason stays on screen", async ({
  page,
}) => {
  await open(page);
  const it = await plate(page);
  await it.getByText("Its code").click();
  const code = it.getByLabel("Code of Plate");
  const first = await code.inputValue();
  await code.fill(first.replace("return plate;", "return plat;"));
  await typeAndMake(it, { Width: "90" });
  await expect(it.getByRole("alert")).toContainText("Plate could not be made.");
  await page.waitForTimeout(1500);
  await expect(it.getByRole("alert")).toContainText("Plate could not be made.");
  await expect(it).toContainText("The shape shown still has the old sizes.");
  await expect(it.getByRole("button", { name: "Go back to the old sizes" })).toBeVisible();
  // It goes in with the code that works.
  await code.fill(`${first}\n// Mended.`);
  await it.getByRole("button", { name: "Make the part from this code" }).click();
  await expect(it).toContainText("90 × 40 × 5 mm");
  await expect(it).not.toContainText("still has the old sizes");
});

test("code whose part takes too long or too much memory is stopped, and the part stays", async ({ page }) => {
  await page.clock.install();
  await open(page);
  const it = await plate(page);
  await it.getByText("Its code").click();
  const code = it.getByLabel("Code of Plate");
  const make = it.getByRole("button", { name: "Make the part from this code" });
  // The code takes a second or two. The triangles of a ball this large take many minutes.
  const work = "for (let i = 0; i < 80; i++) cad.makeSphere(5).cut(cad.makeBaseBox(3, 3, 30));";
  await code.fill(`function main(cad) { ${work} return cad.makeSphere(1e5); }`);
  await make.click();
  await expect(it.getByRole("button", { name: "Stop" })).toBeVisible();
  await page.clock.fastForward(100_000);
  await page.waitForTimeout(5000);
  await expect(it.getByRole("button", { name: "Stop" })).toBeVisible();
  // Both steps together have 3 minutes, and not each of them.
  await page.clock.fastForward(80_000);
  await expect(it.getByRole("alert")).toContainText("Plate could not be made. This took longer than 3 minutes");
  const lines = "let p = cad.draw([0, 0]); for (let i = 1; i < 3000; i++) p = p.lineTo([i, i % 2]); p = p.close();";
  await code.fill(`function main(cad) { ${lines} for (;;) p.translate(1, 0); }`);
  await make.click();
  await expect(it.getByRole("alert")).toContainText("makes too many lines and shapes", { timeout: 30_000 });
  await expect(it).toContainText("60 × 40 × 5 mm");
  await it.getByLabel("Width").fill("90");
  await expect(it).toContainText("90 × 40 × 5 mm", { timeout: 20_000 });
});

test("stopping a changed size puts the old one back in its field", async ({ page }) => {
  await open(page);
  const it = await plate(page);
  await it.getByText("Its code").click();
  const code = it.getByLabel("Code of Plate");
  const first = await code.inputValue();
  const slow = "if (width > 80) for (;;) cad.makeSphere(5).cut(cad.makeBaseBox(3, 3, 30));";
  await code.fill(first.replace("let plate =", `${slow}\n  let plate =`));
  await it.getByRole("button", { name: "Make the part from this code" }).click();
  await expect(it).toContainText("Plate was made again.");
  await it.getByLabel("Width").fill("90");
  await it.getByRole("button", { name: "Stop" }).click();
  await expect(it.getByLabel("Width")).toHaveValue("60");
  await expect(it).toContainText("60 × 40 × 5 mm");
  await expect(it).not.toContainText("still has the old sizes");
});

test("code that never ends is stopped, and the part stays", async ({ page }) => {
  await open(page);
  const it = await plate(page);
  await it.getByText("Its code").click();
  await it.getByLabel("Code of Plate").fill("const sizes = {}; function main() { for (;;); }");
  await it.getByRole("button", { name: "Make the part from this code" }).click();
  await expect(it.getByRole("alert")).toContainText("Plate could not be made.", { timeout: 20_000 });
  await expect(it).toContainText("60 × 40 × 5 mm");
});

test("a part made by a build123d script has its sizes, and new code and its mistakes", async ({ page }) => {
  const problems = await open(page);
  await page.getByRole("button", { name: "Make a part from a Python script" }).click();
  const it = part(page, "Plate");
  await expect(it).toContainText("60 × 40 × 5 mm", { timeout: 60_000 });
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/script.png` });
  await expect(it).toContainText("20 to 300 mm");
  await it.getByLabel("Width").fill("100");
  await expect(it).toContainText("100 × 40 × 5 mm");
  await it.getByText("Its code").click();
  const code = it.getByLabel("Code of Plate");
  const first = await code.inputValue();
  await code.fill(first.replace("Hole(hole / 2)", "Hole(hole / 2, wide=2)"));
  await it.getByRole("button", { name: "Make the part from this code" }).click();
  await expect(it.getByRole("alert")).toContainText(/Plate could not be made\..*line 14.*wide/s);
  await expect(it).toContainText("100 × 40 × 5 mm");
  // A form that part code cannot make at all.
  await code.fill(`from build123d import *
wide = 30  # [10:50] Wide
with BuildPart() as part:
    with BuildSketch():
        Rectangle(wide, wide)
    with BuildSketch(Plane.XY.offset(40)):
        Circle(8)
    loft()
`);
  await it.getByRole("button", { name: "Make the part from this code" }).click();
  await expect(it).toContainText("30 × 30 × 40 mm", { timeout: 20_000 });
  await expect(it).toContainText("Width 100 was not used, because the new code does not allow it.");
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/script-loft.png` });
  const files = (await results(page)).flat().map((f) => f.path);
  expect(files).toContain("cad/Plate/Plate.py");
  await accessible(page);
  // It goes by itself, with the memory that it holds.
  await expect(page.locator("iframe")).toHaveCount(0, { timeout: 25_000 });
  expect(problems).toEqual([]);
});
