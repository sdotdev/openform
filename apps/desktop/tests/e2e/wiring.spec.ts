// The wiring: what is drawn, what is joined, and the mistakes in it.
import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { example } from "../../../../crates/contracts/ts/example";
import type { Wire } from "../../../../crates/contracts/ts/generated";
import { type Core, fakeCore, sent } from "./fake-core";
import { tab } from "./panel";

async function open(page: Page, core: Core) {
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
  // While a button fades in, its colours are too weak for the check.
  await page.evaluate(() =>
    Promise.all(
      document
        .getAnimations()
        .filter((a) => a.effect?.getComputedTiming().endTime !== Number.POSITIVE_INFINITY)
        .map((a) => a.finished.catch(() => undefined)),
    ),
  );
  const { violations } = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"])
    .analyze();
  expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join(", ")}`)).toEqual([]);
}

const panel = (page: Page) => page.locator("#panel-wiring");
const nets = (page: Page) => page.getByRole("region", { name: "What is joined" });
const net = (page: Page, text: RegExp) => nets(page).locator("button[aria-pressed]").filter({ hasText: text });
const lit = async (page: Page) =>
  (
    await page.locator("[data-wire][data-lit]").evaluateAll((all) => all.map((w) => w.getAttribute("data-wire")))
  ).sort();
const without = (...ids: string[]) => example.wires.filter((w) => !ids.includes(w.id));
const shot = async (page: Page, name: string) => {
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${name}.png` });
};

test("the example is drawn and listed, with the colours of its wires in words", async ({ page }) => {
  const problems = await open(page, { example: true });
  await expect(page.getByRole("group", { name: /^5 pieces and 8 wires\./ })).toBeVisible();
  await expect(page.locator("[data-wire]")).toHaveCount(8);
  await expect(page.locator("[data-piece]")).toHaveCount(5);
  await expect(nets(page).getByRole("button")).toHaveCount(6);
  await expect(net(page, /Uno GND/)).toContainText("black");
  await expect(net(page, /Uno GND/)).toContainText("brown");
  await expect(net(page, /Uno ~9/)).toContainText("Shoulder servo");
  // Every wire has a colour in the records, so nothing is said of broken lines.
  await expect(page.locator("polyline[stroke-dasharray]")).toHaveCount(0);
  await expect(panel(page)).not.toContainText("A broken line");
  await accessible(page);
  await shot(page, "wiring");
  await page.emulateMedia({ colorScheme: "dark" });
  await shot(page, "wiring-dark");
  await accessible(page);
  expect(problems).toEqual([]);
});

test("a net is picked in the list by keyboard, and in the drawing with the mouse", async ({ page }) => {
  await open(page, { example: true });
  const signal = net(page, /Uno ~9/);
  await signal.focus();
  await page.keyboard.press("Enter");
  await expect(signal).toHaveAttribute("aria-pressed", "true");
  expect(await lit(page)).toEqual(["servo-signal"]);
  await accessible(page);
  await page.keyboard.press("Enter");
  await expect(signal).toHaveAttribute("aria-pressed", "false");
  expect(await lit(page)).toEqual([]);

  // On the first stretch of the wire, where no other lies.
  const [x, y] = await page
    .locator('[data-wire="servo-power"] polyline')
    .last()
    .evaluate((line: SVGPolylineElement) => {
      const [a, b] = [line.points.getItem(0), line.points.getItem(1)];
      const at = new DOMPoint((a.x + b.x) / 2, (a.y + b.y) / 2).matrixTransform(line.getScreenCTM() as DOMMatrix);
      return [at.x, at.y] as const;
    });
  await page.mouse.click(x, y);
  await expect(net(page, /Uno 5V/)).toHaveAttribute("aria-pressed", "true");
  expect(await lit(page)).toEqual(["servo-power"]);
});

test("a problem is named with its parts, and shown at its pins", async ({ page }) => {
  await open(page, { example: true });
  await expect(panel(page).getByRole("status")).toHaveText("1 problem found");
  const found = page.getByRole("list", { name: "Problems in the wiring" });
  await expect(found).toContainText("Shoulder servo can take 700 mA from Uno 5V at worst, and it gives 400 mA.");
  const show = found.getByRole("button", { name: /^Show in the drawing/ });
  await show.click();
  await expect(show).toHaveAttribute("aria-pressed", "true");
  expect(await lit(page)).toEqual(["servo-power"]);
  await expect(page.locator("[data-pin][data-lit]")).toHaveCount(2);
  await shot(page, "wiring-problem");
  await accessible(page);
});

test("two parts on one pin are named, and a ground that is missing", async ({ page }) => {
  const twice: Wire = {
    id: "twice",
    from: { instance_id: "board", pin_id: "d9" },
    to: { instance_id: "button", pin_id: "a2" },
  };
  await open(page, { example: true, wires: [...without("servo-ground", "button-signal"), twice] });
  const found = page.getByRole("list", { name: "Problems in the wiring" });
  await expect(found).toContainText("Uno ~9 is used by Button and Shoulder servo");
  await expect(found).toContainText("They need a shared ground");
  // The wire without a colour has a broken line, and the page says what that means.
  await expect(page.locator('[data-wire="twice"] polyline[stroke-dasharray]')).toHaveCount(1);
  await expect(panel(page)).toContainText("A broken line means");
});

test("when nothing is wrong it does not say that the wiring is right, and names what was not checked", async ({
  page,
}) => {
  await open(page, { example: true, wires: without("servo-ground", "servo-power", "servo-signal") });
  await expect(panel(page).getByRole("status")).toHaveText("No mistakes found in what was checked");
  await expect(panel(page)).not.toContainText(/correct|safe/i);
  // It can be joined in the drawing, so it is drawn.
  await expect(page.locator("[data-piece]")).toHaveCount(5);
  await panel(page).getByText("What was not checked").click();
  await expect(panel(page)).toContainText("this looks at the records only");
});

test("without wires, every pin is there to add the first one", async ({ page }) => {
  await open(page, { example: true, wires: [] });
  await expect(panel(page).getByRole("status").first()).toHaveText("No wires yet, so there is nothing to check.");
  await expect(page.locator("[data-piece]")).toHaveCount(5);
  await expect(panel(page)).toContainText("Drag from one pin to another");
  await accessible(page);
  await drag(page, "Uno GND", "Button B1");
  await expect(page.locator("[data-wire]")).toHaveCount(1);
  expect(await edits(page)).toMatchObject([{ record: { value: { colour: "black" } } }]);
});

const pin = (page: Page, name: string) => page.getByRole("button", { name, exact: true }).first();
const middle = async (page: Page, name: string) => {
  const dot = pin(page, name).locator('circle[r="4"]');
  await dot.scrollIntoViewIfNeeded();
  const box = await dot.boundingBox();
  if (!box) throw new Error(`no pin ${name}`);
  return [box.x + box.width / 2, box.y + box.height / 2] as const;
};
/** From one pin to another with the button held, ending a little beside it. */
async function drag(page: Page, from: string, to: string) {
  await page.mouse.move(...(await middle(page, from)));
  await page.mouse.down();
  const [x, y] = await middle(page, to);
  await page.mouse.move(x + 3, y + 9, { steps: 5 });
  await expect(page.locator("line[data-preview]")).toHaveCount(1);
  await page.mouse.up();
}
const card = (page: Page) => page.getByRole("region", { name: "The new wire" });

test("a wire is dragged from a pin to another, and can be coloured and undone", async ({ page }) => {
  const problems = await open(page, { example: true });
  await drag(page, "Uno GND", "Button B2");
  await expect(card(page)).toContainText("Wire added: Uno GND to Button B2");
  await expect(page.locator("[data-wire]")).toHaveCount(9);
  await accessible(page);
  await shot(page, "wiring-dragged");
  await card(page).getByLabel("Colour").selectOption("White");
  await expect(card(page).getByLabel("Colour").locator("option:checked")).toHaveText("White");
  await card(page).getByRole("button", { name: "Undo" }).click();
  await expect(page.locator("[data-wire]")).toHaveCount(8);
  await expect(card(page)).toHaveCount(0);
  expect(problems).toEqual([]);
});

test("while a wire is begun, the pins say what they would take", async ({ page }) => {
  await open(page, { example: true });
  await pin(page, "Uno 5V").click();
  await expect(pin(page, "Uno 5V")).toHaveAttribute("data-state", "from");
  await expect(pin(page, "Shoulder servo 5V")).toHaveAttribute("aria-disabled", "true");
  await expect(pin(page, "Button B1")).toHaveAttribute("data-state", "warn");
  await page.mouse.move(...(await middle(page, "Button B1")));
  await expect(page.locator("[data-beside]")).toContainText("This would bring a new problem:");
  await shot(page, "wiring-warn");
  await page.mouse.move(...(await middle(page, "Shoulder servo 5V")));
  await expect(page.locator("[data-beside]")).toContainText("There is a wire between these two already.");
  await pin(page, "Shoulder servo 5V").click({ force: true });
  await expect(page.locator("[data-wire]")).toHaveCount(8);
  await page.keyboard.press("Escape");
  await expect(page.locator("[data-beside]")).toHaveCount(0);
});

test("a wire that would bring a problem waits for a second press", async ({ page }) => {
  await open(page, { example: true });
  await pin(page, "Uno 5V").click();
  await pin(page, "Button B1").click();
  const asked = page.getByRole("region", { name: "Before this wire is added" });
  await expect(asked).toContainText("This would bring a new problem:");
  await expect(page.locator("[data-wire]")).toHaveCount(8);
  expect(await edits(page)).toBeUndefined();
  await accessible(page);
  await shot(page, "wiring-ask");
  await asked.getByRole("button", { name: "Cancel" }).click();
  await expect(asked).toHaveCount(0);
  await pin(page, "Uno 5V").click();
  await pin(page, "Button B1").click();
  await asked.getByRole("button", { name: "Add it anyway" }).press("Enter");
  await expect(page.locator("[data-wire]")).toHaveCount(9);
});

test("no second wire is begun while one is being saved", async ({ page }) => {
  await open(page, { example: true });
  await page.evaluate(() => Object.assign(window, { holdChange: true }));
  await pin(page, "Uno GND").click();
  await pin(page, "Button B2").click();
  await pin(page, "Uno GND").click();
  await expect(pin(page, "Uno GND")).not.toHaveAttribute("data-state", "from");
  await pin(page, "Button B2").click();
  expect(await sent(page, "change_project")).toHaveLength(1);
  await page.evaluate(() => (window as unknown as { releaseChange: () => void }).releaseChange());
  await expect(page.locator("[data-wire]")).toHaveCount(9);
});

test("a wire is made in the drawing with the keys alone", async ({ page }) => {
  await open(page, { example: true });
  await pin(page, "Uno 13").focus();
  await page.keyboard.press("ArrowDown");
  await expect(pin(page, "Uno 5V")).toBeFocused();
  await pin(page, "Uno GND").focus();
  await page.keyboard.press("Enter");
  await page.keyboard.press("ArrowRight");
  await expect(page.locator("line[data-preview]")).toHaveCount(1);
  await page.keyboard.press("Escape");
  await expect(page.locator("line[data-preview]")).toHaveCount(0);
  await pin(page, "Uno GND").focus();
  await page.keyboard.press("Enter");
  await pin(page, "Button B2").focus();
  await page.keyboard.press("Enter");
  await expect(card(page)).toContainText("Uno GND to Button B2");
  await expect(page.locator("[data-wire]")).toHaveCount(9);
});

test("without parts, it leads to the known parts", async ({ page }) => {
  await open(page, { example: true, empty: true });
  await expect(panel(page)).toContainText("No wires yet.");
  await accessible(page);
  await panel(page).getByRole("button", { name: "Add a known part" }).click();
  await expect(page.getByRole("tab", { name: "Parts" })).toHaveAttribute("aria-selected", "true");
  await expect(page.locator("#add-known-part")).toHaveAttribute("aria-expanded", "true");
});

test("in a narrow window the drawing scrolls to the problem", async ({ page }) => {
  await page.setViewportSize({ width: 420, height: 560 });
  await open(page, { example: true });
  const drawing = page.getByRole("region", { name: "Drawing of the wiring" });
  const pin = drawing.locator('[data-pin=\'["shoulder","power"]\']');
  await expect(pin).not.toBeInViewport();
  await page.getByRole("button", { name: /^Show in the drawing/ }).click();
  await expect(drawing.locator("[data-lit]").first()).toBeInViewport();
  await shot(page, "wiring-narrow");
});

const edits = async (page: Page) =>
  (await sent(page, "change_project")).map((c) => (c.args as { edits: unknown[] }).edits).at(-1);

test("a wire is added by keyboard, and what it would bring is said before", async ({ page }) => {
  const problems = await open(page, { example: true });
  await page.getByRole("button", { name: "Add from a list" }).press("Enter");
  const form = page.getByRole("form", { name: "Add a wire" });
  await expect(form.getByLabel("From")).toBeFocused();
  const add = form.getByRole("button", { name: "Add the wire" });
  await expect(add).toBeDisabled();
  await form.getByLabel("From").selectOption({ label: "Uno 5V" });
  await form.getByLabel("To").selectOption({ label: "Uno 5V" });
  await expect(form).toContainText("A wire needs two different pins.");
  await expect(add).toBeDisabled();
  await form.getByLabel("To").selectOption({ label: "Shoulder servo 5V" });
  await expect(form).toContainText("There is a wire between these two already.");
  await form.getByLabel("To").selectOption({ label: "Button B1" });
  await expect(form).toContainText("With this wire there would be a new problem:");
  await shot(page, "wiring-add");
  await accessible(page);

  await form.getByLabel("From").selectOption({ label: "Uno A4" });
  await form.getByLabel("To").selectOption({ label: "Resistor A" });
  await form.getByLabel("Colour").selectOption("Purple");
  await add.press("Enter");
  await expect(form).toContainText("The wire was added.");
  expect(await edits(page)).toEqual([
    {
      edit: "write",
      record: {
        record: "wire",
        value: {
          id: expect.any(String),
          from: { instance_id: "board", pin_id: "a4" },
          to: { instance_id: "resistor", pin_id: "a" },
          colour: "purple",
        },
      },
    },
  ]);
  await expect(page.locator("[data-wire]")).toHaveCount(9);
  // Uno 13 is on that leg too, and the check says so at once.
  await expect(page.getByRole("list", { name: "Problems in the wiring" })).toContainText(
    "are joined. When the firmware",
  );
  await form.getByRole("button", { name: "Close" }).click();
  await expect(page.getByRole("button", { name: "Add from a list" })).toBeFocused();
  expect(problems).toEqual([]);
});

test("what is chosen in the lists is kept, and shown in the drawing", async ({ page }) => {
  await open(page, { example: true });
  await page.getByRole("button", { name: "Add from a list" }).click();
  const form = page.getByRole("form", { name: "Add a wire" });
  await form.getByLabel("From").selectOption({ label: "Uno A4" });
  await form.getByLabel("To").selectOption({ label: "Button A2" });
  // What is chosen is still there after a look at another tab.
  await tab(page, "Parts");
  await tab(page, "Wiring");
  await expect(form.getByLabel("To").locator("option:checked")).toHaveText("Button A2");
  await form.getByRole("button", { name: "Add the wire" }).click();
  await expect(form).toContainText("The wire was added.");
  await expect(form.getByLabel("From").locator("option:checked")).toHaveText("Choose a pin");
});

test("a wire is given a colour, taken away and put back", async ({ page }) => {
  await open(page, { example: true });
  await net(page, /Uno GND.*Shoulder servo/).click();
  const wire = page.getByRole("listitem", { name: "Uno GND to Shoulder servo GND" });
  await expect(wire.getByLabel("Colour").locator("option:checked")).toHaveText("Brown");
  await wire.getByLabel("Colour").selectOption("White");
  await expect(net(page, /Uno GND.*Shoulder servo/)).toContainText("white");
  expect(await edits(page)).toMatchObject([
    { edit: "write", record: { value: { id: "servo-ground", colour: "white" } }, based_on: "wire-servo-ground" },
  ]);
  await shot(page, "wiring-wires");
  await accessible(page);

  await wire.getByRole("button", { name: /^Take away/ }).click();
  const back = page.getByRole("button", { name: "Put it back" });
  await expect(back).toBeFocused();
  await expect(panel(page)).toContainText("The wire from Uno GND to Shoulder servo GND was taken away.");
  await expect(page.getByRole("list", { name: "Problems in the wiring" })).toContainText("They need a shared ground");
  await expect(page.locator("[data-wire]")).toHaveCount(7);
  await back.press("Enter");
  await expect(page.locator("[data-wire]")).toHaveCount(8);
  await expect(back).toHaveCount(0);
  await expect(page.getByRole("list", { name: "Problems in the wiring" })).not.toContainText("shared ground");
});

test("a change that cannot be saved says so and changes nothing", async ({ page }) => {
  await open(page, { example: true, diskFull: true });
  await net(page, /Uno ~9/).click();
  await page.getByRole("button", { name: /^Take away/ }).click();
  await expect(page.getByRole("alert").filter({ hasText: "The disk is full. Free some space." })).toBeVisible();
  await expect(page.locator("[data-wire]")).toHaveCount(8);
  await page.getByRole("button", { name: "Add from a list" }).click();
  const form = page.getByRole("form", { name: "Add a wire" });
  await form.getByLabel("From").selectOption({ label: "Uno A4" });
  await form.getByLabel("To").selectOption({ label: "Button A2" });
  await form.getByRole("button", { name: "Add the wire" }).click();
  await expect(form.getByRole("alert")).toContainText("The disk is full.");
  // The choice stays, for another try.
  await expect(form.getByLabel("To").locator("option:checked")).toHaveText("Button A2");
});

test("a project that is only read shows its wiring, and offers no change", async ({ page }) => {
  await open(page, { example: true, readOnly: { reason: "open_elsewhere" } });
  await net(page, /Uno ~9/).click();
  await expect(page.locator("[data-wire]")).toHaveCount(8);
  await expect(page.getByRole("button", { name: "Add from a list" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: /^Take away/ })).toHaveCount(0);
  await expect(page.locator("[data-pin][role=button]")).toHaveCount(0);
});
