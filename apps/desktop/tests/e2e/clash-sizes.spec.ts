// The example as a person sees it first: its own shapes, a run, and a fix that is another size.
import { readFileSync } from "node:fs";
import { expect, type Page, test } from "@playwright/test";
import { choose } from "./choose";
import { deskArm } from "./desk-arm";
import { type Core, fakeCore, sent } from "./fake-core";
import { runSettings, tab } from "./panel";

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

const hex = readFileSync(new URL("../../../../tests/fixtures/projects/v4/firmware/arm.hex", import.meta.url), "utf8");
const run = (page: Page) => page.locator("#panel-run");
const changes = (page: Page) => page.getByRole("list", { name: "Changes that were tried" }).locator("> li");

async function clash(page: Page, core: Core = {}) {
  const problems: string[] = [];
  page.on("console", (m) => {
    if (m.type() === "error") problems.push(m.text());
  });
  page.on("pageerror", (e) => problems.push(e.message));
  await fakeCore(page, { example: true, extra: deskArm(), ...core });
  await page.addInitScript((supply) => Object.assign(window, { openformSupply: supply }), { hex });
  await page.goto("/");
  await page.getByText("Name and folder").click();
  await page.getByLabel("Name").fill("Desk arm");
  await page.getByLabel("Folder for the new project", { exact: true }).fill("/work/desk-arm");
  await page.getByRole("button", { name: "Send message" }).press("Enter");
  await tab(page, "Model");
  await runSettings(page);
  await choose(page.getByLabel("Step length"), "1");
  await page.getByRole("button", { name: "Step", exact: true }).click();
  await clashSays(page, "Arm hits Lid after 0.58 s, when Shoulder is at 41 degrees.");
  return problems;
}

test.setTimeout(240_000);

test("a higher lid is found, shown, made and tested, and taken back", async ({ page }) => {
  const problems = await clash(page);
  await page.getByRole("button", { name: "Find a fix: Arm and Lid" }).click();
  await expect(run(page)).toContainText(/Looking at Lid with "Height above the base" at \d+(\.5)? mm\./, {
    timeout: 60_000,
  });
  const higher = 'Change "Height above the base" of Lid from 60 mm to 107.5 mm.';
  const [lid, arm] = [changes(page).nth(0), changes(page).nth(1)];
  await expect(lid).toContainText(higher, { timeout: 150_000 });
  await expect(lid).toContainText("the two stay apart, and there is no new problem");
  await expect(arm).toContainText('Change "Length" of Arm from 80 mm to 32 mm.');
  await expect(arm).toContainText("check that it still reaches what it has to");
  // Only looked at so far.
  const view = page.locator("#panel-view3d");
  await lid.getByRole("button", { name: /^Show after in 3D/ }).click();
  await expect(view).toContainText(`Not applied: ${higher}`);
  await expect(view).toContainText("117.5 mm high");
  await expect(page.locator("canvas")).toHaveAttribute("data-lit", "lid");
  await page.screenshot({ path: "test-results/lid-after.png" });
  await lid.getByRole("button", { name: /^Show after in 3D/ }).click();
  await expect(page.locator("canvas")).toHaveAttribute("data-lit", "");
  await expect(view).not.toContainText("117.5 mm high");
  await lid.getByRole("button", { name: /^Show after in 3D/ }).click();
  await expect(view).toContainText("117.5 mm high");
  // openform puts the weight of each print on record by itself. Looking writes nothing else.
  const written = await sent(page, "change_project");
  expect(written.filter((c) => !JSON.stringify(c.args).includes("openform's print estimate"))).toEqual([]);
  expect(await sent(page, "save_result")).toEqual([]);

  await lid.getByRole("button", { name: /^Apply and run again/ }).click();
  const applied = page.getByRole("region", { name: "Applied change" });
  await expect(applied).toContainText(`Applied: ${higher}`, { timeout: 60_000 });
  await expect(applied).toContainText("The new run found no contact between the two.", { timeout: 60_000 });
  const saved = page.getByRole("region", { name: "Saved result" });
  await expect(saved).toContainText("It is about the project as it is now.");
  await expect(view).toContainText("117.5 mm high");
  const sizes = async () => {
    const all = (await sent(page, "save_result")) as {
      args: { result: { files: { path: string; content: { content: string } }[] } };
    }[];
    return all.flatMap(({ args }) =>
      args.result.files.filter((f) => f.path === "cad/Lid/source.json").map((f) => JSON.parse(f.content.content)),
    );
  };
  expect(await sizes()).toEqual([{ format: 1, sizes: { height: 107.5 } }]);

  await applied.getByRole("button", { name: "Undo this change" }).click();
  await expect(applied).toHaveCount(0, { timeout: 60_000 });
  await expect(view).toContainText("70 mm high");
  // As it was: the code's own size, and not a changed one that is the same.
  expect((await sizes())[1]).toEqual({ format: 1 });
  await expect(saved).toContainText("is out of date");
  expect(problems).toEqual([]);
});

test("a size that was changed meanwhile is not undone, and one that cannot be saved is not called applied", async ({
  page,
}) => {
  await clash(page);
  await page.getByRole("button", { name: "Find a fix: Arm and Lid" }).click();
  const apply = changes(page)
    .nth(0)
    .getByRole("button", { name: /^Apply and run again/ });
  await expect(apply).toBeVisible({ timeout: 150_000 });
  await page.evaluate(() => Object.assign(window, { refuseResult: "Lid" }));
  await apply.click();
  await expect(run(page).getByRole("alert")).toContainText("The disk is full.");
  const applied = page.getByRole("region", { name: "Applied change" });
  await expect(applied).toHaveCount(0);
  await page.evaluate(() => Object.assign(window, { refuseResult: undefined }));
  await apply.click();
  await expect(applied).toContainText("The new run found no contact between the two.", { timeout: 60_000 });
  await tab(page, "Parts");
  await page.locator("#panel-parts summary").filter({ hasText: /^Lid/ }).click();
  const height = page.getByRole("group", { name: "Sizes of Lid" }).getByLabel("Height above the base");
  await expect(height).toHaveValue("107.5");
  await height.fill("120");
  await expect(page.locator("#panel-parts")).toContainText("60 × 120 × 80 mm", { timeout: 60_000 });
  await tab(page, "Model");
  await applied.getByRole("button", { name: "Undo this change" }).click();
  await expect(applied.getByRole("alert")).toContainText("changed again since, so openform did not undo it");
});

test("a size whose part is never done is stopped after 3 minutes, and the other changes are still offered", async ({
  page,
}) => {
  await page.clock.install();
  const extra = deskArm();
  const lid = Object.values(extra.contents).find((file) => file.content.startsWith("// The lid:"));
  if (!lid) throw new Error("The example has no code for its lid.");
  // The code itself has a limit of 5 seconds. The triangles of a ball this large take many minutes.
  lid.content = lid.content.replace("const floor", "if (height !== 60) return cad.makeSphere(1e5);\n  const floor");
  await clash(page, { extra });
  await page.getByRole("button", { name: "Find a fix: Arm and Lid" }).click();
  await expect(run(page)).toContainText("Looking at Lid with", { timeout: 60_000 });
  // The engine has loaded and the code has begun before time goes on.
  await page.waitForTimeout(10_000);
  await page.clock.fastForward(100_000);
  await page.waitForTimeout(1000);
  await expect(page.getByRole("button", { name: "Stop looking" })).toBeVisible();
  await page.clock.fastForward(80_000);
  await expect(run(page)).toContainText("openform could not try other sizes. This took longer than 3 minutes");
  await expect(changes(page).first()).toContainText("Move Lid 47.5 mm in the +y direction.");
});
