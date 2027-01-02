// Learning mode in the real app: an arrow ends on the piece that it names, and a
// step that the user does themselves is checked by a whole run.
import { cpSync } from "node:fs";
import { join } from "node:path";
import { root } from "../../../scripts/run.mjs";
import { button, key, more, onDisk, openProject, pieces, results, tab } from "../page.mjs";
import { projects } from "../running.mjs";

const run = () => $("#panel-run");
const yourself = () => $('section[aria-label="Do it yourself"]');
const says = (what, text, wait = 60_000) => expect(what()).toHaveText(expect.stringContaining(text), { wait });
const piece = (name) => $(`//ul[@aria-label="Pieces"]//button[normalize-space()="${name}"]`);

/** Waits until the picture has its size, because panels under it load later and move it. Gives how large it draws. */
async function still() {
  await $("#panel-run").waitForExist({ timeout: 60_000 });
  const box = () =>
    browser.execute(() => {
      const { top, width, height } = document.querySelector("canvas").getBoundingClientRect();
      return `${width} ${height} ${top}`;
    });
  let last;
  await browser.waitUntil(
    async () => {
      const [before, now] = [last, await box()];
      last = now;
      return before === now;
    },
    { interval: 500, timeout: 30_000, timeoutMsg: "the picture did not come to rest" },
  );
  const [width, height] = last.split(" ").map(Number);
  // What is drawn grows with the height. A picture taller than wide also steps back, so that
  // nothing is cut off at its sides: `narrow` and the camera's 40 degrees, in twin/scene.ts.
  const half = Math.tan((20 * Math.PI) / 180);
  return height / Math.max(1, Math.sin(Math.atan(half)) / Math.sin(Math.atan((half * width) / height)));
}

/** Where the arrow to a piece ends, in pixels from the middle of the picture. */
const tip = (key) =>
  browser.execute((wanted) => {
    const head = document.querySelector(`.view-arrows polygon[data-arrow="${wanted}"]:not([hidden])`);
    const [x, y] = (head?.getAttribute("points")?.split(" ")[0] ?? "").split(",").map(Number);
    const { clientWidth, clientHeight } = document.querySelector("canvas");
    return head ? { x: Math.round(x - clientWidth / 2), y: Math.round(y - clientHeight / 2) } : null;
  }, key);

describe("learning mode", () => {
  let folder;
  before(async () => {
    folder = join(projects(), "learn");
    for (const from of ["v4", "v3-shapes"])
      cpSync(join(root, "tests/fixtures/projects", from), folder, { recursive: true });
    await openProject(folder);
    await tab("Model");
  });

  it("points at the piece that is picked, and says what it does", async () => {
    await pieces();
    await piece("Arm").click();
    await button("Explain").click();
    await says(() => $('section[aria-label^="Picked: "]'), "It turns on Shoulder servo, at the joint Shoulder.");
    await browser.waitUntil(async () => (await tip("arm")) !== null, { timeoutMsg: "there is no arrow to Arm" });
    const size = await still();
    const at = await tip("arm");
    await pieces();
    await piece("Arm").click();
    await expect(piece("Arm")).toHaveAttribute("aria-pressed", "false");
    // What is drawn where the arrow ended, by a click there.
    // Without the panel and the words under it the picture has another size.
    const by = (await still()) / size;
    await $("canvas").click({ x: Math.round(at.x * by), y: Math.round(at.y * by) });
    await pieces();
    await expect(piece("Arm")).toHaveAttribute("aria-pressed", "true");
    await key("Pick nothing").click();
  });

  it("checks a step of the user by a whole run", async function () {
    this.timeout(300_000);
    await key("Start").click();
    await results();
    await more("Arm hits Lid");
    const begin = $('button[aria-label="Do it yourself: Arm and Lid"]');
    await begin.waitForExist({ timeout: 60_000 });
    await begin.click();
    await says(yourself, "Nothing is changed yet.");
    for (const [height, answer] of [
      ["80", "Not yet. Arm hits Lid"],
      ["120", "Done, in the simulation."],
    ]) {
      await pieces();
      await piece("Lid").click();
      await $(
        '//section[starts-with(@aria-label, "Picked: ")]//label[text()="Height above the base"]/following::input[1]',
      ).setValue(height);
      await says(() => $('section[aria-label^="Picked: "]'), `60 × ${height} × 80 mm`);
      await results();
      await says(yourself, "Run it to the end to check it.");
      await key("Start").click();
      await results();
      await says(yourself, answer, 90_000);
      // Put down again, so that the next round picks it up.
      await pieces();
      await piece("Lid").click();
    }
    await says(run, "This does not test the real thing.");
    expect(JSON.parse(onDisk(folder, "cad/Lid/source.json"))).toEqual({ format: 1, sizes: { height: 120 } });
  });
});
