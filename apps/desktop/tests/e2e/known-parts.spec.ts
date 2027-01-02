// Parts that openform knows, added by hand to an empty project.
import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import type { Instance, Part } from "../../../../crates/contracts/ts/generated";
import { choose } from "./choose";
import { type Core, fakeCore, sent } from "./fake-core";
import { openPieces, tab } from "./panel";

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
  await page.getByLabel("Name").fill("Macropad");
  await page.getByLabel("Folder for the new project", { exact: true }).fill("/work/macropad");
  await page.getByRole("button", { name: "Send message" }).press("Enter");
  await expect(page.getByRole("tab", { name: "Brief" })).toBeVisible();
  await tab(page, "Parts");
  return problems;
}
const list = (page: Page) => page.getByRole("region", { name: "Known parts" });
const entry = (page: Page, name: string) =>
  list(page)
    .getByRole("listitem")
    .filter({ has: page.getByRole("button", { name: `Add ${name}`, exact: true }) });
const parts = (page: Page) => page.getByRole("list", { name: "Parts", exact: true });

type Edits = { edit: string; record: { record: string; value: unknown } }[];
/** What was written, by kind of record, each change by itself. */
const written = async (page: Page) =>
  (await sent(page, "change_project")).map((c) => {
    const edits = (c.args as { edits: Edits }).edits.map((e) => e.record);
    return {
      parts: edits.filter((r) => r?.record === "part").map((r) => r.value as Part),
      pieces: edits.filter((r) => r?.record === "instance").map((r) => r.value as Instance),
    };
  });

test("an Uno is added with one press, with its pins, its weight, a shape and where all of it is from", async ({
  page,
}) => {
  const problems = await open(page);
  await page.getByRole("button", { name: "Add a known part" }).click();
  await expect(list(page).getByRole("heading")).toHaveText([
    "Boards",
    "To press and turn",
    "Lights",
    "Screens",
    "Motors",
    "Basic parts",
    "Screws and nuts",
  ]);
  await list(page).getByLabel("Search the known parts").fill("arduino");
  // The Uno, the Nano and the Mega.
  await expect(list(page).getByRole("button", { name: /^Add/ })).toHaveCount(3);
  const uno = entry(page, "Arduino Uno");
  await uno.getByText("What to know, and where its figures are from").click();
  await expect(uno).toContainText("https://store.arduino.cc/products/arduino-uno-rev3");
  await expect(uno).toContainText("Licence: CC-BY-SA-4.0 with the KiCad library exception.");
  const { violations } = await new AxeBuilder({ page }).include("#panel-parts").analyze();
  expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join(", ")}`)).toEqual([]);

  await uno.getByRole("button", { name: "Add Arduino Uno" }).click();
  await expect(page.getByText("Arduino Uno was added.", { exact: true })).toBeVisible({ timeout: 20_000 });
  await expect(parts(page)).toContainText("Arduino Uno × 1");
  await expect(parts(page)).toContainText("74.9 × 53.3 × 12.6 mm");
  await expect(parts(page)).toContainText("25 g");
  const [first] = await written(page);
  expect(first?.parts[0]).toMatchObject({ twin_model: "uno-r3", count: 1 });
  expect(first?.parts[0]?.pins.map((p) => p.id)).toEqual(expect.arrayContaining(["d0", "d13", "a5", "5v", "gnd-1"]));
  expect(first?.pieces.map((p) => p.place)).toEqual([
    { state: "known", at_mm: [0, 0, 0], turn: [-Math.SQRT1_2, 0, 0, Math.SQRT1_2] },
  ]);
  const files = (await sent(page, "save_result")).flatMap((s) =>
    (s.args as { result: { files: { path: string }[] } }).result.files.map((f) => f.path),
  );
  expect(files).toContain("cad/Arduino Uno/Arduino Uno.js");
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/known-uno.png` });
  expect(problems).toEqual([]);
});

test("four keys come as four pieces of one part in a row, and more of them stay the same part", async ({ page }) => {
  const problems = await open(page);
  await page.getByRole("button", { name: "Add a known part" }).click();
  const key = entry(page, "Key switch");
  await key.getByLabel("How many").fill("0");
  await expect(key.getByRole("alert")).toHaveText("How many must be between 1 and 100.");
  await expect(key.getByRole("button", { name: "Add Key switch" })).toBeDisabled();
  await key.getByLabel("How many").fill("4");
  await key.getByRole("button", { name: "Add Key switch" }).click();
  await expect(page.getByText("4 pieces of Key switch were added.")).toBeVisible({ timeout: 20_000 });
  await expect(parts(page)).toContainText("Key switch × 4");
  const [first] = await written(page);
  expect(first?.pieces.map((p) => p.name)).toEqual(["Key switch", "Key switch 2", "Key switch 3", "Key switch 4"]);
  const across = first?.pieces.map((p) => (p.place.state === "known" ? p.place.at_mm[0] : Number.NaN)) ?? [];
  // 15.6 wide with a little room between them.
  expect(across.map((x) => x - (across[0] ?? 0))).toEqual([0, 21, 42, 63]);

  const saved = (await sent(page, "save_result")).length;
  await expect(parts(page)).toContainText("15.6 × 15.6 × 18.5 mm");
  await key.getByLabel("How many").fill("2");
  await key.getByRole("button", { name: "Add Key switch" }).click();
  await expect(parts(page)).toContainText("Key switch × 6");
  // Its shape is there already, so nothing is made again.
  expect((await sent(page, "save_result")).length).toBe(saved);
  const last = (await written(page)).at(-1);
  expect(last?.pieces.map((p) => p.name)).toEqual(["Key switch 5", "Key switch 6"]);
  const right = last?.pieces.map((p) => (p.place.state === "known" ? p.place.at_mm[0] : Number.NaN)) ?? [];
  expect(right[0]).toBeGreaterThan((across[3] ?? 0) + 15.6);
  expect(problems).toEqual([]);
});

test("a resistor takes the value that is typed, and another value is another part", async ({ page }) => {
  await open(page);
  await page.getByRole("button", { name: "Add a known part" }).click();
  const resistor = entry(page, "Resistor");
  await resistor.getByLabel("Resistance in Ω").fill("lots");
  await expect(resistor.getByRole("alert")).toContainText("Resistance must be between 1 and");
  await resistor.getByLabel("Resistance in Ω").fill("4700");
  await resistor.getByRole("button", { name: "Add Resistor" }).click();
  // It is the last of the list, and what came of it is seen without scrolling back.
  await expect(page.getByText(/^Resistor 4.7 kΩ was added/)).toBeInViewport({ timeout: 20_000 });
  await expect(parts(page)).toContainText("Resistor 4.7 kΩ × 1");
  await expect(parts(page)).toContainText("10.8 × 2.3 × 5.8 mm");
  await resistor.getByLabel("Resistance in Ω").fill("220");
  await resistor.getByRole("button", { name: "Add Resistor" }).click();
  await expect(parts(page)).toContainText("Resistor 220 Ω × 1", { timeout: 20_000 });
  const ohms = (await written(page))
    .flatMap((w) => w.parts)
    .map(({ settings: { resistance } }) =>
      resistance?.kind === "measured" && resistance.value.state === "known" ? resistance.value.number : undefined,
    );
  expect(ohms).toEqual([4700, 220]);
});

test("a search for what openform does not know says what else can be done", async ({ page }) => {
  await open(page);
  await page.getByRole("button", { name: "Add a known part" }).click();
  await list(page).getByLabel("Search the known parts").fill("jet engine");
  await expect(list(page).getByRole("status")).toContainText("openform does not know such a part yet.");
  await expect(list(page).getByRole("listitem")).toHaveCount(0);
});

test("a piece is moved, turned and put on top of another by hand, and each change can be undone", async ({ page }) => {
  const problems = await open(page);
  await page.getByRole("button", { name: "Add a known part" }).click();
  await entry(page, "Arduino Uno").getByRole("button", { name: "Add Arduino Uno" }).click();
  await expect(parts(page)).toContainText("Arduino Uno × 1", { timeout: 20_000 });
  await entry(page, "Small servo").getByRole("button", { name: /^Add/ }).click();
  await expect(parts(page)).toContainText("Small servo", { timeout: 20_000 });
  await tab(page, "Model");
  const pieces = page.getByRole("list", { name: "Pieces" });
  await expect(pieces.getByText("drawn")).toHaveCount(2);
  await openPieces(page);
  await pieces.getByRole("button", { name: "Small servo", exact: true }).click();
  const picked = page.getByRole("region", { name: "Picked: Small servo" });
  await picked.getByText("Place and turn it").click();
  const height = picked.getByLabel("Its underside, upwards (y)");
  const across = picked.getByLabel("Its middle, left to right (x)");
  await expect(height).toHaveValue("0");
  const beside = await across.inputValue();
  await expect(picked.getByRole("button", { name: "Move it there" })).toBeDisabled();

  await height.fill("1e9");
  await expect(picked.getByText("Give a number from −10000 to 10000.")).toBeVisible();
  await expect(picked.getByRole("button", { name: "Move it there" })).toBeDisabled();
  await height.fill("25");
  await height.press("Enter");
  await expect(picked.getByRole("status").filter({ hasText: "was moved." })).toBeVisible();
  await expect(height).toHaveValue("25");

  await picked.getByRole("button", { name: "Tip forward" }).click();
  await expect(picked.getByRole("status").filter({ hasText: "was turned by 90°." })).toBeVisible();
  await expect(height).toHaveValue("25");
  await expect(across).toHaveValue(beside);
  await picked.getByRole("button", { name: "Undo" }).click();
  await expect(picked.getByRole("button", { name: "Undo" })).toHaveCount(0);

  await choose(picked.getByLabel("Put it on top of"), { label: "Arduino Uno" });
  await picked.getByRole("button", { name: "Put it there" }).click();
  await expect(picked.getByRole("status").filter({ hasText: "on top of Arduino Uno." })).toBeVisible();
  // It stands on the board itself, and not on the USB socket beside it.
  await expect(height).toHaveValue("1.6");
  const { violations } = await new AxeBuilder({ page }).include("[data-under]").analyze();
  expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join(", ")}`)).toEqual([]);
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/place.png` });

  // One press is one change to the project, and only this piece is in it.
  const all = (await written(page)).slice(2);
  expect(all.map((w) => [w.parts.length, w.pieces.length])).toEqual([
    [0, 1],
    [0, 1],
    [0, 1],
    [0, 1],
  ]);
  const [moved, turned, undone] = all.map((w) => w.pieces[0]?.place);
  expect(turned).not.toEqual(moved);
  expect(undone).toEqual(moved);
  expect(problems).toEqual([]);
});

test("one choice says that a piece turns on a servo, and a slider shows how before it is saved", async ({ page }) => {
  const problems = await open(page);
  await page.getByRole("button", { name: "Add a known part" }).click();
  for (const name of ["Small servo", "Knob"]) {
    await entry(page, name).getByRole("button", { name: /^Add/ }).click();
    await expect(parts(page)).toContainText(`${name} × 1`, { timeout: 20_000 });
  }
  await tab(page, "Model");
  const pieces = page.getByRole("list", { name: "Pieces" });
  await expect(pieces.getByText("drawn")).toHaveCount(2);
  await openPieces(page);
  await pieces.getByRole("button", { name: "Knob", exact: true }).click();
  const picked = page.getByRole("region", { name: "Picked: Knob" });
  await picked.getByText("Place and turn it").click();
  await picked.getByRole("button", { name: "Put it there" }).click();
  await expect(picked.getByRole("status").filter({ hasText: "on top of Small servo." })).toBeVisible();
  await picked.getByText("Place and turn it").click();

  await picked.getByText("What holds it, and how it moves").click();
  await expect(picked.getByText("Nothing says what holds it.")).toBeVisible();
  const save = picked.getByRole("button", { name: "Save how it is held" });
  await expect(save).toBeDisabled();
  await choose(picked.getByLabel("Held by"), { label: "Small servo" });
  await expect(picked.getByLabel("How")).toHaveText("Turns on it");
  await expect(picked.getByLabel("Driven by")).not.toHaveText(/^No motor/);
  await expect(picked.getByLabel("About a line that goes")).toHaveText(/^through the shaft of /);
  await expect(picked.getByLabel("Goes from, in °")).toHaveValue("-90");

  const before = (await sent(page, "change_project")).length;
  await picked.getByLabel(/^See it move/).fill("45");
  await expect(picked.getByLabel("See it move: 45°")).toBeVisible();
  await expect(page.getByText("Only to see how it would move. Nothing is changed.")).toBeVisible();
  const { violations } = await new AxeBuilder({ page }).include("[data-under]").analyze();
  expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join(", ")}`)).toEqual([]);
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/holds.png` });
  expect((await sent(page, "change_project")).length).toBe(before);

  await picked.getByLabel("Goes from, in °").fill("100");
  await expect(picked.getByText("The first end must not be higher than the second.")).toBeVisible();
  await expect(save).toBeDisabled();
  await picked.getByLabel("Goes from, in °").fill("-45");
  // What was typed stays when it could not be saved.
  const full = (on: boolean) => page.evaluate((on) => Object.assign(window, { refuseChange: on }), on);
  await full(true);
  await save.click();
  await expect(picked.getByRole("alert")).toContainText("The disk is full.");
  await expect(picked.getByLabel("Goes from, in °")).toHaveValue("-45");
  await expect(picked.getByLabel("Held by")).toHaveText("Small servo");
  await full(false);
  await save.click();
  await expect(picked.getByText("It turns on Small servo, driven by Small servo.")).toBeVisible();
  await expect(page.getByText("Only to see how it would move.")).toHaveCount(0);
  const last = async () => {
    const all = (await sent(page, "change_project")).map((c) => (c.args as { edits: Edits }).edits);
    return all.at(-1);
  };
  expect(await last()).toMatchObject([
    {
      edit: "write",
      record: {
        record: "joint",
        value: {
          name: "Knob on Small servo",
          moves: { motion: "turns", lowest: { number: -45 }, highest: { number: 90 } },
          driven_by: { ratio: 1, offset: -90 },
        },
      },
    },
  ]);
  await picked.getByRole("button", { name: "Undo" }).click();
  await expect(picked.getByText("Nothing says what holds it.")).toBeVisible();
  expect(await last()).toMatchObject([{ edit: "remove", target: { record: "joint" } }]);
  expect(problems).toEqual([]);
});

test("Undo never goes over what was changed since", async ({ page }) => {
  await open(page);
  await page.getByRole("button", { name: "Add a known part" }).click();
  for (const name of ["Small servo", "Knob"]) {
    await entry(page, name).getByRole("button", { name: /^Add/ }).click();
    await expect(parts(page)).toContainText(`${name} × 1`, { timeout: 20_000 });
  }
  await tab(page, "Model");
  const pieces = page.getByRole("list", { name: "Pieces" });
  await openPieces(page);
  await pieces.getByRole("button", { name: "Knob", exact: true }).click();
  const knob = page.getByRole("region", { name: "Picked: Knob" });
  await knob.getByText("What holds it, and how it moves").click();
  await choose(knob.getByLabel("Held by"), { label: "Small servo" });
  await knob.getByRole("button", { name: "Save how it is held" }).click();
  await expect(knob.getByText("It turns on Small servo, driven by Small servo.")).toBeVisible();

  // The servo takes the knob along, and the line that it turns about.
  await openPieces(page);
  await pieces.getByRole("button", { name: "Small servo", exact: true }).click();
  const servo = page.getByRole("region", { name: "Picked: Small servo" });
  await servo.getByText("Place and turn it").click();
  await servo.getByLabel("Its underside, upwards (y)").fill("40");
  await servo.getByRole("button", { name: "Move it there" }).click();
  await expect(servo.getByText("Small servo was moved. 1 piece on it came along.")).toBeVisible();

  await openPieces(page);
  await pieces.getByRole("button", { name: "Knob", exact: true }).click();
  const before = (await sent(page, "change_project")).length;
  await knob.getByRole("button", { name: "Undo" }).click();
  await expect(knob.getByRole("alert")).toContainText("This was changed again since, so openform did not undo it.");
  expect((await sent(page, "change_project")).length).toBe(before);
});
