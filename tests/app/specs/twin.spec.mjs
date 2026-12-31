// The example desk arm with its own shapes, read from disk: what is drawn, and how a
// size changes what a run finds. That the firmware turns the servo is in run.spec.mjs.
import { cpSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { root } from "../../../scripts/run.mjs";
import { button, key, openProject, results, tab } from "../page.mjs";
import { projects } from "../running.mjs";

const run = () => $("#panel-run");
const time = () => $("[data-testid=time]");
const over = () => expect(time()).toHaveText(expect.stringContaining("3.00 of 3 s"), { wait: 60_000 });

describe("a project with parts", () => {
  let folder;
  before(async () => {
    folder = join(projects(), "arm");
    // The example, and then the shapes for it on top.
    for (const from of ["v4", "v3-shapes"])
      cpSync(join(root, "tests/fixtures/projects", from), folder, { recursive: true });
    await openProject(folder);
  });

  it("has a Model panel with something to draw on, and no error", async () => {
    await tab("Model");
    await expect($("#panel-view3d canvas")).toBeDisplayed();
    await expect($("#panel-view3d [role=alert]")).not.toBeDisplayed();
  });

  it("draws its parts from their code", async () => {
    await expect($("#panel-view3d")).toHaveText(expect.stringContaining("180 mm deep"));
    await tab("Parts");
    await expect($("#panel-parts")).toHaveText(expect.stringContaining("60 × 60 × 80 mm"));
  });

  it("checks the wiring before any run, and lights a problem in the drawing", async () => {
    await tab("Wiring");
    const wiring = $("#panel-wiring");
    await expect(wiring).toHaveText(expect.stringContaining("Shoulder servo can take 700 mA from Uno 5V"));
    await button("Show in the drawing").click();
    await expect($$("#panel-wiring [data-pin][data-lit]")).toBeElementsArrayOfSize(2);
    await expect($$("#panel-wiring [data-wire]")).toBeElementsArrayOfSize(8);
  });

  it("adds a wire to the folder, and takes it away again", async () => {
    const files = () => readdirSync(join(folder, "wires"));
    const before = files();
    await button("Add from a list").click();
    // The driver cannot open the list of the system.
    const choose = (id, text) =>
      browser.execute(
        (id, text) => {
          const list = document.getElementById(id);
          list.value = [...list.options].find((o) => o.text === text).value;
          list.dispatchEvent(new Event("change", { bubbles: true }));
        },
        id,
        text,
      );
    await choose("wire-from", "Uno A4");
    await choose("wire-to", "Button A2");
    await button("Add the wire").click();
    await expect($("#panel-wiring")).toHaveText(expect.stringContaining("The wire was added."));
    const [added, ...more] = files().filter((f) => !before.includes(f));
    expect(more).toEqual([]);
    expect(JSON.parse(readFileSync(join(folder, "wires", added), "utf8"))).toMatchObject({
      from: { instance_id: "board", pin_id: "a4" },
      to: { instance_id: "button", pin_id: "a2" },
    });
    await $('//section[@aria-labelledby="wiring-nets"]//button[contains(., "Uno A4")]').click();
    await $('button[aria-label="Take away: Uno A4 to Button A2"]').click();
    await expect(button("Put it back")).toBeFocused();
    expect(files()).toEqual(before);
  });

  it("finds in a run that the arm hits the lid", async function () {
    this.timeout(120_000);
    await tab("Model");
    await key("Start").click();
    await results();
    await expect(run()).toHaveText(expect.stringMatching(/Arm hits Lid/), { wait: 60_000 });
    await over();
  });

  it("finds that a higher lid is free", async function () {
    this.timeout(180_000);
    await tab("Parts");
    // A part with a shape shows its sizes once it is opened.
    await $('//*[@id="panel-parts"]//summary[starts-with(normalize-space(.), "Lid ×")]').click();
    await $('//label[text()="Height above the base"]/following::input[1]').setValue("108");
    await expect($("#panel-parts")).toHaveText(expect.stringContaining("60 × 108 × 80 mm"), { wait: 60_000 });
    await tab("Model");
    await key("Start").click();
    await expect(time()).not.toHaveText(expect.stringContaining("3.00 of 3 s"));
    await over();
    await results();
    await expect(run()).not.toHaveText(expect.stringMatching(/Arm hits Lid/));
  });
});
