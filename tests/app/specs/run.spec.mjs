// Run, pressed in the real window: the project's own firmware, read through the
// core, drives a simulated Uno, which turns the servo.
import { cpSync } from "node:fs";
import { join } from "node:path";
import { root } from "../../../scripts/run.mjs";
import { key, openProject, results, tab } from "../page.mjs";
import { closeAndRestart, projects } from "../running.mjs";

/** The angle the Run panel reads for the servo, or nothing before the first reading. */
async function servoAngle() {
  // The readings are folded away under the problems.
  const folded = $('//*[@id="panel-run"]//details[not(@open)]/summary[normalize-space()="Simulated readings"]');
  if (await folded.isExisting()) await folded.click();
  const shown = await $("#panel-run").getText();
  const found = /Shoulder servo\s*At (-?[\d.]+)°/.exec(shown);
  return found ? Number(found[1]) : undefined;
}

const saved = () => $('section[aria-label="Saved result"]');
const shows = (text, seconds = 10) =>
  expect(saved()).toHaveText(expect.stringContaining(text), { wait: seconds * 1000 });

describe("a saved run", () => {
  let folder;

  before(async () => {
    folder = join(projects(), "arm");
    cpSync(join(root, "tests/fixtures/projects/v3"), folder, { recursive: true });
    await openProject(folder);
    // The run stands under the model.
    await tab("Model");
  });

  it("starts, and the servo moves when the firmware sees the button", async () => {
    await key("Start").click();
    await results();
    // The button is pressed at 0.5 s. A test build runs far slower than real time.
    await browser.waitUntil(async () => (await servoAngle()) > 30, {
      timeout: 60_000,
      interval: 500,
      timeoutMsg: "the servo never turned past 30°",
    });
    // No error from the run. The panel also has an empty region that speaks of clashes.
    await expect($("#panel-run p[role=alert]")).not.toBeExisting();
  });

  it("keeps its result, which is there after a restart", async function () {
    this.timeout(200_000);
    // It runs to its end, and the result is saved by itself.
    await results();
    await shows("Result saved as version 1", 150);
    await closeAndRestart();
    await openProject(folder);
    await tab("Model");
    await results();
    await shows("version 1");
    await shows("It is about the project as it is now.");
  });
});
