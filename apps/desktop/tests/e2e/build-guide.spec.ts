// The build guide under Build: one step at a time, with a picture, and the user's ticks.
import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { fakeCore, sent } from "./fake-core";
import { tab } from "./panel";

const box = (x: number, y: number, z: number) => [{ solid: "box", half_mm: [x / 2, y / 2, z / 2], at_mm: [0, 0, 0] }];

const step = (id: string, title: string, instruction: string, rest: object = {}) => ({
  id,
  step: { title, instruction, ...rest },
  revision: id,
  cautions: [] as string[],
  done: false,
  changed: false,
  note: "",
});

const STEPS = {
  steps: [
    step("a", "Set down the base", "Put the base flat on the table.", { pieces: ["base"] }),
    {
      ...step("b", "Fit the arm", "Press the arm onto the shaft.", {
        pieces: ["arm"],
        tools: ["Screwdriver"],
        check: "The arm turns freely.",
        more: "Line up the flat of the shaft.",
      }),
      cautions: ["Sharp blade: cut away from yourself."],
    },
  ],
  gaps: ['No step puts in the piece "Lid".'],
};

async function open(page: Page, steps?: object) {
  await fakeCore(page, { example: true, events: "live" });
  await page.addInitScript(() => Object.assign(window, { openformAgent: {} }));
  await page.addInitScript(
    ({ steps, supply }) => Object.assign(window, { openformSteps: steps, openformSupply: supply }),
    { steps, supply: { hex: "", shapes: { base: box(60, 10, 60), arm: box(80, 8, 12) } } },
  );
  await page.goto("/");
  await expect(page.locator("#status")).toContainText("is ready.");
  await page.getByText("Name and folder").click();
  await page.getByLabel("Name").fill("Desk arm");
  await page.getByLabel("Folder for the new project", { exact: true }).fill("/work/desk-arm");
  await page.getByRole("button", { name: "Send message" }).press("Enter");
  await expect(page.getByRole("tab", { name: "Brief" })).toBeVisible();
  await tab(page, "Build");
  await page.getByRole("tab", { name: "Assembly", exact: true }).click();
}

async function accessible(page: Page) {
  const { violations } = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"])
    .analyze();
  expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join(", ")}`)).toEqual([]);
}

test("with no steps, the request for them goes to the chat's box and is not sent", async ({ page }) => {
  await open(page);
  await page.getByRole("button", { name: "Write the steps" }).click();
  await expect(page.getByRole("region", { name: "Chat" }).getByRole("textbox")).toHaveValue(/assembly instructions/);
  expect(await sent(page, "send_prompt")).toHaveLength(0);
});

test("steps are gone through one at a time, ticked and noted", async ({ page }, info) => {
  await open(page, STEPS);
  const panel = page.locator("#panel-guide");
  await expect(panel.getByText("Step 1 of 2 · 0 done")).toBeVisible();
  await expect(panel.getByRole("img", { name: "The product after this step: 1 piece, 1 of them new." })).toBeVisible();

  await panel.getByRole("button", { name: "Mark as done" }).click();
  // The next one that is not done comes by itself.
  await expect(panel.getByRole("heading", { name: "Fit the arm" })).toBeVisible();
  await expect(panel.getByRole("img", { name: "The product after this step: 2 pieces, 1 of them new." })).toBeVisible();
  await expect(panel.getByText("Sharp blade: cut away from yourself.")).toBeVisible();
  await panel.getByText("What you need (2)").click();
  await panel.getByText("Your note and photo").click();
  await panel.getByLabel("Note").fill("Tight fit.");
  await panel.getByLabel("Note").blur();
  await panel.getByLabel("Photo of this step").setInputFiles({
    name: "p.png",
    mimeType: "image/png",
    buffer: await page.screenshot({ clip: { x: 0, y: 0, width: 40, height: 30 } }),
  });
  await expect(panel.getByRole("img", { name: "Your own, of this step" })).toBeVisible();
  await expect.poll(async () => (await sent(page, "mark_step")).length).toBeGreaterThan(1);
  const marks = (await sent(page, "mark_step")).map((m) => m.args as { note?: string; done?: boolean });
  expect(marks.find((m) => m.note === "Tight fit.")).toBeDefined();
  // A note or a photo never carries a tick with it.
  expect(marks.filter((m) => m.done !== undefined)).toHaveLength(1);
  await expect(panel.locator("canvas")).toHaveAttribute("data-shown", /\d/);
  // The photo is asked for when its step is shown, and never comes with the list.
  const asked = async () => (await sent(page, "read_step_photo")).map((m) => (m.args as { step_id: string }).step_id);
  expect(await asked()).toEqual(["b"]);
  await panel.getByRole("button", { name: "Back" }).click();
  await expect(panel.getByRole("heading", { name: "Set down the base" })).toBeVisible();
  await panel.getByRole("button", { name: "Next" }).click();
  await expect(panel.getByRole("img", { name: "Your own, of this step" })).toBeVisible();
  expect(await asked()).toEqual(["b", "b"]);
  await page.screenshot({ path: info.outputPath("guide.png") });
  await panel.getByText("1 gap in the steps").click();
  await accessible(page);
});
