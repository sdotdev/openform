// The wiring from a script, with the real Python in the real frame.
import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { example } from "../../../../crates/contracts/ts/example";
import { choose } from "./choose";
import { type Core, fakeCore, sent } from "./fake-core";
import { tab } from "./panel";

async function open(page: Page, core: Core = { example: true }) {
  const problems: string[] = [];
  page.on("console", (m) => {
    if (m.type() === "error") problems.push(m.text());
  });
  page.on("pageerror", (e) => problems.push(e.message));
  await fakeCore(page, core);
  await page.goto("/");
  await expect(page.locator("#status")).toContainText("is ready.");
  await page.getByText("Name and folder").click();
  await page.getByLabel("Name").fill("Desk arm");
  await page.getByLabel("Folder for the new project", { exact: true }).fill("/work/desk-arm");
  await page.getByRole("button", { name: "Send message" }).press("Enter");
  await expect(page.getByRole("tab", { name: "Brief" })).toBeVisible();
  await tab(page, "Wiring");
  return problems;
}

async function accessible(page: Page) {
  const { violations } = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"])
    .analyze();
  expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join(", ")}`)).toEqual([]);
}
const shot = async (page: Page, name: string) => {
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${name}.png` });
};
const form = (page: Page) => page.getByRole("region", { name: "Wiring from a script" });
const found = (page: Page) => page.getByRole("region", { name: "What the script would change" });
const code = (page: Page) => form(page).getByLabel("Script in SKiDL");
const readIt = (page: Page) => form(page).getByRole("button", { name: "Read the script" }).click();
const wires = (page: Page) => page.locator("[data-wire]");
const SLOW = { timeout: 40_000 };

test("the wiring is a script to go on from, and only a press changes the project", async ({ page }) => {
  const problems = await open(page);
  await page.getByRole("button", { name: "Use a script" }).press("Enter");
  await expect(code(page)).toHaveValue(/uno = Part\("project", "Uno"\)/);
  await readIt(page);
  await expect(found(page)).toContainText("There is nothing to change.", SLOW);
  await accessible(page);

  // The light goes from pin 13 to pin 2 by a resistor of its own.
  const now = await code(page).inputValue();
  const next = now.replace(
    'uno["13"] += resistor["A"]',
    'extra = Part("Device", "R", value="330", ref="R2")\nuno["13"] += extra[1]\nextra[2] += light["Long leg"]',
  );
  expect(next).not.toBe(now);
  await code(page).fill(next);
  // What was read is not what is written any more.
  await expect(found(page)).toHaveCount(0);
  await readIt(page);
  await expect(found(page)).toContainText("Nothing is changed yet.", SLOW);
  await expect(found(page)).toContainText("Resistor 330: R2");
  await expect(found(page)).toContainText("Uno 13 to R2 1");
  await expect(found(page)).toContainText("1 wire that you have and the script does not");
  await expect(found(page)).toContainText("Uno 13 to Resistor A");
  expect(await sent(page, "change_project")).toEqual([]);
  await shot(page, "circuit");
  await accessible(page);

  await found(page).getByLabel("Take it away").check();
  await found(page).getByRole("button", { name: "Change the wiring" }).click();
  await expect(form(page)).toContainText("The wiring was changed.");
  const [change] = (await sent(page, "change_project")).map((c) => c.args);
  const { edits } = change as unknown as { edits: { edit: string; record?: { record: string }; target?: object }[] };
  expect(edits.map((e) => (e.record ? e.record.record : e.target))).toEqual([
    { record: "wire", id: expect.any(String) },
    "part",
    "instance",
    "wire",
    "wire",
  ]);
  await expect(wires(page)).toHaveCount(example.wires.length + 1);
  await expect(page.getByRole("region", { name: "What is joined" })).toContainText("R2 1");
  await shot(page, "circuit-after");

  await form(page).getByRole("button", { name: "Undo" }).click();
  await expect(wires(page)).toHaveCount(example.wires.length);
  await expect(page.getByRole("region", { name: "What is joined" })).not.toContainText("R2 1");
  expect(problems).toEqual([]);
});

test("Undo asks before it deletes what was changed since", async ({ page }) => {
  const problems = await open(page);
  await page.getByRole("button", { name: "Use a script" }).click();
  await code(page).fill(
    'from skidl import *\nuno = Part("project", "Uno")\nr = Part("Device", "R", value="330", ref="R2")\nd = Part("Device", "LED", ref="D2")\nuno["13"] += r[1]\nr[2] += d["A"]',
  );
  await readIt(page);
  await found(page).getByRole("button", { name: "Add to my project" }).click(SLOW);
  await expect(wires(page)).toHaveCount(example.wires.length + 2);
  const colour = async (net: RegExp, wire: string, to: string) => {
    await page.getByRole("region", { name: "What is joined" }).getByRole("button", { name: net }).click();
    await choose(page.getByRole("listitem", { name: wire }).getByLabel("Colour"), to);
  };
  await colour(/R2 1/, "Uno 13 to R2 1", "White");
  await expect(page.getByRole("listitem", { name: "Uno 13 to R2 1" }).getByLabel("Colour")).toHaveValue("white");

  const undo = form(page).getByRole("button", { name: "Undo", exact: true });
  const asks = form(page).getByRole("alert");
  const changes = (await sent(page, "change_project")).length;
  await undo.click();
  await expect(asks).toContainText("Undo deletes those changes:");
  await expect(asks.getByRole("listitem")).toHaveText(["the wire from Uno 13 to R2 1"]);
  await shot(page, "circuit-undo");
  await accessible(page);
  await asks.getByRole("button", { name: "Keep it" }).press("Enter");
  await expect(asks).toHaveCount(0);
  expect((await sent(page, "change_project")).length).toBe(changes);
  await expect(wires(page)).toHaveCount(example.wires.length + 2);

  // A yes is for what was on screen. What is changed after the question is asked about as well.
  await undo.click();
  await expect(asks.getByRole("listitem")).toHaveCount(1);
  await colour(/D2 A/, "R2 2 to D2 A", "Black");
  await expect(page.getByRole("listitem", { name: "R2 2 to D2 A" }).getByLabel("Colour")).toHaveValue("black");
  await asks.getByRole("button", { name: "Undo anyway" }).click();
  await expect(asks.getByRole("listitem")).toHaveText(["the wire from Uno 13 to R2 1", "the wire from R2 2 to D2 A"]);
  expect((await sent(page, "change_project")).length).toBe(changes + 1);
  await asks.getByRole("button", { name: "Undo anyway" }).click();
  await expect(wires(page)).toHaveCount(example.wires.length);
  await expect(asks).toHaveCount(0);
  await expect(undo).toHaveCount(0);
  expect(problems).toEqual([]);
});

test("a mistake has its line, and an endless script can be stopped", async ({ page }) => {
  const problems = await open(page);
  await page.getByRole("button", { name: "Use a script" }).click();
  await code(page).fill('from skidl import *\nuno = Part("project", "Uno")\nuno["D99"] += uno["2"]');
  await readIt(page);
  await expect(form(page).getByRole("alert").first()).toContainText(
    "The script of this circuit has an error in line 3. Python says: “Uno has no pin D99.",
    SLOW,
  );
  await accessible(page);
  await code(page).fill("while True:\n    pass");
  await readIt(page);
  await expect(form(page)).toContainText("Reading the script…");
  await page.waitForTimeout(1000);
  await form(page).getByRole("button", { name: "Stop" }).click();
  await expect(form(page)).toContainText("The script was stopped.");
  await expect(page.locator("iframe")).toHaveCount(0);
  // The next one gets a Python of its own.
  await form(page).getByRole("button", { name: "Start from my wiring" }).click();
  await readIt(page);
  await expect(found(page)).toContainText("There is nothing to change.", SLOW);
  expect(problems).toEqual([]);
});

test("new problems are said before, and a file can be opened", async ({ page }) => {
  await open(page);
  await page.getByRole("button", { name: "Use a script" }).click();
  await form(page)
    .getByLabel("Open a file")
    .setInputFiles({
      name: "short.py",
      mimeType: "text/x-python",
      buffer: Buffer.from('from skidl import *\nuno = Part("project", "Uno")\nuno["5V"] += uno["gnd-1"]\n'),
    });
  await expect(code(page)).toHaveValue(/uno\["5V"\] \+= uno\["gnd-1"\]/);
  await readIt(page);
  await expect(found(page)).toContainText(/There would be \d new problem/, SLOW);
  await shot(page, "circuit-short");
  // It is still there after a look at another tab.
  await tab(page, "Parts");
  await tab(page, "Wiring");
  await expect(found(page)).toContainText("There would be");
  // What is worked out for the product as it was is not written over a newer one.
  await tab(page, "Brief");
  await page.locator("#panel-brief").getByRole("button", { name: "Edit" }).press("Enter");
  await page.getByLabel("New requirement").fill("Runs for a day.");
  await page.getByRole("button", { name: "Add", exact: true }).click();
  await expect(page.getByText("Runs for a day.")).toBeVisible();
  await tab(page, "Wiring");
  await expect(found(page)).toContainText("The project has changed since the script was read. Read it again.");
  await expect(found(page).getByRole("button", { name: "Add to my project" })).toBeDisabled();
  await found(page).getByRole("button", { name: "Do not use it" }).click();
  await expect(found(page)).toHaveCount(0);
  expect(await sent(page, "change_project")).toHaveLength(1);
});

test("a change that cannot be saved says so", async ({ page }) => {
  await open(page, { example: true, diskFull: true });
  await page.getByRole("button", { name: "Use a script" }).click();
  await code(page).fill(
    'from skidl import *\nuno, light = Part("project", "Uno"), Part("project", "Light")\nuno["A4"] += light["Long leg"]',
  );
  await readIt(page);
  await found(page).getByRole("button", { name: "Add to my project" }).click(SLOW);
  await expect(found(page).getByRole("alert")).toContainText("The disk is full.");
  await expect(wires(page)).toHaveCount(example.wires.length);
});
