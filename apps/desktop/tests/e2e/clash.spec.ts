// The arm hits the lid in a run, a change is tried and applied, and the new run is clean.
import { readFileSync } from "node:fs";
import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { choose } from "./choose";
import { type Core, fakeCore, sent, set } from "./fake-core";
import { openPieces, runSettings, tab } from "./panel";

const hex = readFileSync(new URL("../../../../tests/fixtures/projects/v4/firmware/arm.hex", import.meta.url), "utf8");
const box = (x: number, y: number, z: number, at = [0, 0, 0]) => [
  { solid: "box", half_mm: [x / 2, y / 2, z / 2], at_mm: at },
];
const shapes = { arm: box(120, 12, 16, [60, 0, 0]), lid: box(100, 4, 70, [0, 20, 0]), base: box(40, 20, 40) };

/** Opens the example, and runs it until the arm has hit the lid. */
/** What a clash has to say stands in a popover behind "More". */
async function clashSays(page: Page, ...texts: (string | RegExp)[]) {
  const card = page.locator("#panel-run").getByRole("listitem").filter({ hasText: "Arm hits Lid" });
  const more = card.getByRole("button", { name: "More" });
  await more.click({ timeout: 60_000 });
  const said = page.getByRole("dialog", { name: /^More about:/ });
  for (const text of texts) await expect(said).toContainText(text, { timeout: 60_000 });
  await page.keyboard.press("Escape");
  await expect(said).toBeHidden();
}

async function clash(page: Page, core: Core = {}, rough: string[] = []) {
  const problems: string[] = [];
  page.on("console", (m) => {
    if (m.type() === "error") problems.push(m.text());
  });
  page.on("pageerror", (e) => problems.push(e.message));
  await fakeCore(page, { example: true, ...core });
  await page.addInitScript((supply) => Object.assign(window, { openformSupply: supply }), { hex, shapes, rough });
  await page.goto("/");
  await page.getByText("Name and folder").click();
  await page.getByLabel("Name").fill("Desk arm");
  await page.getByLabel("Folder for the new project", { exact: true }).fill("/work/desk-arm");
  await page.getByRole("button", { name: "Send message" }).press("Enter");
  await tab(page, "Model");
  await tab(page, "Model");
  await runSettings(page);
  await choose(page.getByLabel("Step length"), "1");
  await page.getByRole("button", { name: "Step", exact: true }).click();
  await clashSays(page, /Arm hits Lid after 0\.5\d* s, when Shoulder is at 36\.\d degrees\./);
  return problems;
}
const run = (page: Page) => page.locator("#panel-run");
const look = async (page: Page) => {
  await page.getByRole("button", { name: "Find a fix: Arm and Lid" }).click();
  await expect(page.getByRole("list", { name: "Changes that were tried" })).toBeVisible({ timeout: 60_000 });
};
const changes = (page: Page) => page.getByRole("list", { name: "Changes that were tried" }).locator("> li");

async function accessible(page: Page) {
  const { violations } = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"])
    .analyze();
  expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join(", ")}`)).toEqual([]);
}

// Each run of the example takes a while on a slow machine, and a search takes several.
test.setTimeout(150_000);

test("a clash is explained, fixed with one yes, and tested again", async ({ page }) => {
  const problems = await clash(page);
  await clashSays(page, /They meet at x [\d.-]+, y 7\d(\.\d)?, z [\d.-]+ mm\./);
  await look(page);
  const [move, stop] = [changes(page).nth(0), changes(page).nth(1)];
  await expect(move).toContainText("Move Lid 44.5 mm in the +z direction.");
  await expect(move).toContainText("x 0, y 60, z 0 mm");
  await expect(move).toContainText("x 0, y 60, z 44.5 mm");
  await expect(move).toContainText("the two stay apart, and there is no new problem");
  await expect(move).toContainText("does not check whether it still fits there");
  // A stop that the servo pushes against is not offered.
  await expect(stop).toContainText("Not enough by itself.");
  await expect(stop.getByRole("button", { name: /Apply/ })).toHaveCount(0);
  await accessible(page);
  // Nothing is written before the yes, also when it is looked at.
  // The run stands under the model, in the same tab.
  const view = page.locator("#panel-view3d");
  await move.getByRole("button", { name: /^Show after in 3D/ }).click();
  await expect(view).toContainText("Not applied: Move Lid 44.5 mm in the +z direction.");
  // From the bottom of the base at -20 mm to the top of the moved lid at 79.5 mm.
  await expect(view).toContainText("99.5 mm");
  await expect(page.locator("canvas")).toHaveAttribute("data-lit", "lid");
  await expect(page.locator("canvas")).toHaveAttribute("data-tinted", "");
  expect(await sent(page, "change_project")).toEqual([]);

  await move.getByRole("button", { name: /^Apply and run again/ }).click();
  const applied = page.getByRole("region", { name: "Applied change" });
  // The key that was pressed is gone, and a keyboard goes on from what came of it.
  await expect(applied).toBeFocused();
  await expect(applied).toContainText("Applied: Move Lid 44.5 mm in the +z direction.");
  await expect(view).not.toContainText("Not applied");
  // The new run starts by itself and goes to its end.
  await expect(applied).toContainText("The new run found no contact between the two.", { timeout: 60_000 });
  await expect(page.getByTestId("time")).toContainText("3.00 of 3 s");
  await expect(run(page)).not.toContainText("Arm hits Lid");
  // The result is saved by itself, with what it tested. That is not a change that ends the run.
  const saved = page.getByRole("region", { name: "Saved result" });
  await expect(saved).toContainText("Result saved as version 1,");
  await expect(saved).toContainText("It is about the project as it is now.");
  await expect(page.getByTestId("time")).toContainText("3.00 of 3 s");
  // The 3D view goes on drawing with the project that was read again.
  await openPieces(page);
  await expect(
    view.getByRole("list", { name: "Pieces" }).getByRole("listitem").filter({ hasText: "Lid" }),
  ).toContainText("drawn");
  const written = (await sent(page, "change_project")) as { args: { edits: { record: unknown }[] } }[];
  expect(written).toHaveLength(1);
  expect(written[0]?.args.edits).toMatchObject([
    { edit: "write", record: { record: "instance", value: { id: "lid", place: { at_mm: [0, 60, 44.5] } } } },
  ]);
  await accessible(page);

  await applied.getByRole("button", { name: "Undo this change" }).click();
  await expect(applied).toHaveCount(0);
  const undone = (await sent(page, "change_project")) as typeof written;
  await expect(saved).toContainText("version 1 of");
  await expect(saved).toContainText("is out of date. Changed since: where Lid is. Run it again");
  await accessible(page);
  expect(undone[1]?.args.edits).toMatchObject([{ record: { value: { place: { at_mm: [0, 60, 0] } } } }]);
  expect(problems).toEqual([]);
});

test("a change that is looked at is lit alone, and what was picked comes back after it", async ({ page }) => {
  await clash(page);
  const lit = (ids: string) => expect(page.locator("canvas")).toHaveAttribute("data-lit", ids);
  const pieces = page.getByRole("list", { name: "Pieces" });
  // A piece and the problem were picked: both are lit.
  await openPieces(page);
  await pieces.getByRole("button", { name: "Base", exact: true }).click();
  await lit("base");
  // The problems are read with the piece still picked.
  await run(page)
    .getByRole("button", { name: /problems?$/ })
    .click();
  await openPieces(page);
  const problem = run(page).getByRole("button", { name: /^Show in 3D: Arm and Lid/ });
  await problem.click();
  await lit("arm lid base");
  await look(page);
  const show = changes(page)
    .nth(0)
    .getByRole("button", { name: /^Show after in 3D/ });
  await show.click();
  await lit("lid");
  // Another piece can be picked meanwhile, and is lit once the change is no longer looked at.
  await openPieces(page);
  await pieces.getByRole("button", { name: "Lid", exact: true }).click();
  await lit("lid");
  // The picked piece's panel stands there now, so the problems are asked for again.
  await run(page)
    .getByRole("button", { name: /problems?$/ })
    .click();
  await openPieces(page);
  await show.click();
  await lit("arm lid");
  await problem.click();
  await lit("lid");
  // Lid is still picked. It is put down in the list.
  await openPieces(page);
  await pieces.getByRole("button", { name: "Lid", exact: true }).click();
  await lit("");
});

test("a search can be stopped, and a change that cannot be saved is not called applied", async ({ page }) => {
  await clash(page, {}, ["lid"]);
  await clashSays(page, "This may be wrong, because the shape that openform uses for Lid");
  await page.getByRole("button", { name: "Find a fix: Arm and Lid" }).click();
  // Getting the run ready is slower than the 5 s default on a busy CI machine.
  await expect(run(page)).toContainText("Trying in a run: Move Lid", { timeout: 60_000 });
  await expect(run(page)).toContainText(/[1-9]\d* s so far\./);
  await page.getByRole("button", { name: "Stop looking" }).click();
  await expect(run(page)).not.toContainText("s so far");
  await look(page);
  await set(page, { locked: true });
  await changes(page)
    .nth(0)
    .getByRole("button", { name: /^Apply and run again/ })
    .click();
  await expect(run(page).getByRole("alert")).toContainText("Another window has this project.");
  await expect(page.getByRole("region", { name: "Applied change" })).toHaveCount(0);
});

for (const when of ["is still going", "has only just begun"])
  test(`closing the project ends a search that ${when}`, async ({ page }) => {
    // Every worker that openform starts, and whether openform has ended it.
    await page.addInitScript(() => {
      const workers: { ended: boolean }[] = [];
      window.Worker = class extends Worker {
        readonly kept = { ended: false };
        constructor(...args: ConstructorParameters<typeof Worker>) {
          super(...args);
          workers.push(this.kept);
        }
        override terminate() {
          this.kept.ended = true;
          super.terminate();
        }
      };
      Object.assign(window, { workers });
    });
    const workers = () => page.evaluate(() => (window as unknown as { workers: { ended: boolean }[] }).workers);
    await clash(page);
    const before = (await workers()).length;
    await page.getByRole("button", { name: "Find a fix: Arm and Lid" }).click();
    if (when === "is still going") await expect.poll(async () => (await workers()).length).toBe(before + 1);
    await page.getByRole("button", { name: "Close project" }).click();
    await expect(page.getByText("Name and folder")).toBeVisible();
    const left = await workers();
    expect(left.filter((worker) => !worker.ended)).toEqual([]);
    // Chromium lets a worker that is busy go on for up to 2 seconds after it was ended.
    await expect.poll(() => page.workers().length, { timeout: 10_000 }).toBe(0);
    // And none was started after the project was closed.
    expect(await workers()).toHaveLength(left.length);
  });

test("a project that is open for reading only offers no yes", async ({ page }) => {
  await clash(page, { readOnly: { reason: "open_elsewhere" } });
  await look(page);
  await expect(changes(page).getByRole("button", { name: /^Apply and run again/ })).toBeDisabled();
  await expect(run(page)).toContainText("open for reading only");
});
