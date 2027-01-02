// What the example is for: opened from disk, a run finds that the arm hits the
// lid, "Find a fix" finds a higher lid, one yes makes it, and the new run is clean and saved.
import { cpSync } from "node:fs";
import { join } from "node:path";
import { root } from "../../../scripts/run.mjs";
import { key, more, onDisk, openProject, results, tab } from "../page.mjs";
import { projects } from "../running.mjs";

const run = () => $("#panel-run");
const says = (text, wait) => expect(run()).toHaveText(expect.stringContaining(text), { wait });

describe("the example's clash", () => {
  let folder;
  before(async () => {
    folder = join(projects(), "fix");
    // The example, and then the shapes for it on top.
    for (const from of ["v4", "v3-shapes"])
      cpSync(join(root, "tests/fixtures/projects", from), folder, { recursive: true });
    await openProject(folder);
    await tab("Model");
  });

  it("is found in a run, and the run is saved with the version that it tested", async function () {
    this.timeout(150_000);
    await key("Start").click();
    await results();
    const words = await more("Arm hits Lid");
    await expect(words).toHaveText(
      expect.stringContaining("Arm hits Lid after 0.58 s, when Shoulder is at 41 degrees."),
    );
    await browser.keys("Escape");
    await says("Result saved as version 1,", 60_000);
    await says("It is about the project as it is now.");
    expect(JSON.parse(onDisk(folder, "runs/press.json")).clashes[0]).toContain("Arm hits Lid after 0.58 s");
  });

  it("is fixed by a higher lid with one yes, and the new run is clean and saved", async function () {
    this.timeout(400_000);
    await $('button[aria-label="Find a fix: Arm and Lid"]').click();
    const higher = 'Change "Height above the base" of Lid from 60 mm to 107.5 mm.';
    const apply = $(`button[aria-label='Apply and run again: ${higher}']`);
    const started = Date.now();
    await apply.waitForExist({ timeout: 240_000, timeoutMsg: "no higher lid was found" });
    console.log(`The search took ${((Date.now() - started) / 1000).toFixed(0)} s.`);
    await apply.click();
    await expect($('[aria-label="Applied change"]')).toHaveText(
      expect.stringContaining("The new run found no contact between the two."),
      { wait: 90_000 },
    );
    await says("Result saved as version 2,", 30_000);
    expect(JSON.parse(onDisk(folder, "cad/Lid/source.json"))).toEqual({ format: 1, sizes: { height: 107.5 } });
  });
});
