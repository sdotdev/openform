// The wiring: what is drawn, what is joined, and the mistakes in it.
import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { example } from "../../../../crates/contracts/ts/example";
import type { Wire } from "../../../../crates/contracts/ts/generated";
import { type Core, fakeCore } from "./fake-core";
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
  await page.getByRole("button", { name: "Start making", exact: true }).press("Enter");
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

const panel = (page: Page) => page.locator("#panel-wiring");
const nets = (page: Page) => page.getByRole("region", { name: "What is joined" });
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
  await expect(page.getByRole("img", { name: /^5 pieces and 8 wires\./ })).toBeVisible();
  await expect(page.locator("[data-wire]")).toHaveCount(8);
  await expect(page.locator("[data-piece]")).toHaveCount(5);
  await expect(nets(page).getByRole("button")).toHaveCount(6);
  await expect(nets(page).getByRole("button", { name: /Uno GND/ })).toContainText("black");
  await expect(nets(page).getByRole("button", { name: /Uno GND/ })).toContainText("brown");
  await expect(nets(page).getByRole("button", { name: /Uno ~9/ })).toContainText("Shoulder servo");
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
  const signal = nets(page).getByRole("button", { name: /Uno ~9/ });
  await signal.focus();
  await page.keyboard.press("Enter");
  await expect(signal).toHaveAttribute("aria-pressed", "true");
  expect(await lit(page)).toEqual(["servo-signal"]);
  await accessible(page);
  await page.keyboard.press("Enter");
  await expect(signal).toHaveAttribute("aria-pressed", "false");
  expect(await lit(page)).toEqual([]);

  // The words of a pin, which are easier to hit than its wire.
  await page.locator("[data-pin]", { hasText: "Uno 5V" }).click();
  await expect(nets(page).getByRole("button", { name: /Uno 5V/ })).toHaveAttribute("aria-pressed", "true");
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
  await expect(panel(page)).toContainText("nothing is wired to it: Shoulder servo.");
  await panel(page).getByText("What was not checked").click();
  await expect(panel(page)).toContainText("this looks at the records only");
});

test("without wires, it says which parts wait for them", async ({ page }) => {
  await open(page, { example: true, wires: [] });
  await expect(panel(page)).toContainText(/No wires yet\. .*Shoulder servo.* have pins/);
  await accessible(page);
  await panel(page).getByRole("button", { name: "Go to the Brief" }).click();
  await expect(page.getByRole("tab", { name: "Brief" })).toHaveAttribute("aria-selected", "true");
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
