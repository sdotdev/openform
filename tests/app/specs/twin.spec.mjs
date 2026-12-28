// The example desk arm with its own shapes, read from disk: what is drawn, and how a
// size changes what a run finds. That the firmware turns the servo is in run.spec.mjs.
import { cpSync } from "node:fs";
import { join } from "node:path";
import { root } from "../../../scripts/run.mjs";
import { button, openProject } from "../page.mjs";
import { projects } from "../running.mjs";

const tab = (name) => $(`[role="tab"][aria-label="${name}"]`).click();
const run = () => $("#panel-run");
const time = () => $("[data-testid=time]");
const over = () => expect(time()).toHaveText(expect.stringContaining("3.00 of 3 s"), { wait: 60_000 });

describe("a project with parts", () => {
  before(async () => {
    const folder = join(projects(), "arm");
    // The example, and then the shapes for it on top.
    for (const from of ["v2", "v2-shapes"])
      cpSync(join(root, "tests/fixtures/projects", from), folder, { recursive: true });
    await openProject(folder);
  });

  it("has a Model panel with something to draw on, and no error", async () => {
    await tab("Model");
    await expect($("#panel-view3d canvas")).toBeDisplayed();
    await expect($("#panel-view3d [role=alert]")).not.toBeDisplayed();
  });

  it("draws its parts from their code", async () => {
    await expect($("#panel-view3d")).toHaveText(expect.stringContaining("60 mm deep"));
    await tab("Parts");
    await expect($("#panel-parts")).toHaveText(expect.stringContaining("60 × 60 × 60 mm"));
  });

  it("checks the wiring before any run, and lights a problem in the drawing", async () => {
    await tab("Wiring");
    const wiring = $("#panel-wiring");
    await expect(wiring).toHaveText(expect.stringContaining("Shoulder servo can take 700 mA from Uno 5V"));
    await button("Show in the drawing").click();
    await expect($$("#panel-wiring [data-pin][data-lit]")).toBeElementsArrayOfSize(2);
    await expect($$("#panel-wiring [data-wire]")).toBeElementsArrayOfSize(8);
  });

  it("finds in a run that the arm hits the lid", async function () {
    this.timeout(120_000);
    await tab("Model");
    await button("Start").click();
    await expect(run()).toHaveText(expect.stringMatching(/Arm hits Lid/), { wait: 60_000 });
    await over();
  });

  it("finds that a higher lid is free", async function () {
    this.timeout(180_000);
    await tab("Parts");
    await $('//label[text()="Height above the base"]/following::input[1]').setValue("108");
    await expect($("#panel-parts")).toHaveText(expect.stringContaining("60 × 108 × 60 mm"), { wait: 60_000 });
    await tab("Model");
    await button("Start").click();
    await expect(time()).not.toHaveText(expect.stringContaining("3.00 of 3 s"));
    await over();
    await expect(run()).not.toHaveText(expect.stringMatching(/Arm hits Lid/));
  });
});
