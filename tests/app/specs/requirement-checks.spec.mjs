// A run that an agent asks for is saved when it checks requirements, and the Test lab
// says what it saw. A changed run asks for another one.
import { cpSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { root } from "../../../scripts/run.mjs";
import { button, firstRequest, openProject, tab } from "../page.mjs";
import { projects } from "../running.mjs";
import { toolServer } from "../tools.mjs";

const requirement = (folder, id, text) =>
  writeFileSync(join(folder, "requirements", `${id}.json`), `${JSON.stringify({ id, text, priority: "must" })}\n`);
const row = (text) => $(`//ul[@aria-label="Requirements"]/li[contains(.,"${text}")]`);
const says = (text, result) => expect(row(text)).toHaveText(expect.stringContaining(result), { wait: 30_000 });

describe("a requirement that a run checks", () => {
  it("is passed or failed by the agent's run, and out of date once the run changes", async function () {
    this.timeout(400_000);
    writeFileSync(join(projects(), "..", "bin", "opencode.keep-tools"), "");
    const folder = join(projects(), "arm");
    cpSync(join(root, "tests/fixtures/projects/v4"), folder, { recursive: true });
    requirement(folder, "r2", "The button turns the arm");
    requirement(folder, "r3", "The arm turns all the way round");
    const file = join(folder, "simulations", "press.json");
    const run = JSON.parse(readFileSync(file, "utf8"));
    const arm = (requirement_id, at_seconds, limit) => ({
      requirement_id,
      at_seconds,
      instance_id: "shoulder",
      field: "position",
      ...limit,
    });
    run.checks = [arm("r2", 0.4, { max: 5 }), arm("r2", 1.4, { min: 30 }), arm("r3", 2.9, { min: 180 })];
    writeFileSync(file, `${JSON.stringify(run)}\n`);
    await openProject(folder);
    await tab("Tests");
    await says("The button turns the arm", "Not tested");

    await tab("Brief");
    await firstRequest("Hello");
    await button("Allow once").waitForEnabled();
    await button("Allow once").click();
    await $("#prompt").setValue("fake:approve");
    await $('button[aria-label="Send message"]').waitForEnabled();
    await $('button[aria-label="Send message"]').click();
    await $('//h2[starts-with(., "The agent asks") and contains(., "to run")]').waitForExist();
    const tools = await toolServer();
    const ran = await tools.call("run", { simulation_id: "press" });
    tools.end();
    expect(ran.text).toContain('"requirement_checks_saved":true');

    await tab("Tests");
    await says("The button turns the arm", "Passed");
    await says("The arm turns all the way round", "Failed");
    const keep = process.env.OPENFORM_KEEP_PICTURES;
    if (keep) await browser.saveScreenshot(join(keep, "checked.png"));

    // Once the agent's turn is over, or the change waits for the user to look at it.
    await tab("Brief");
    await button("Allow once").click();
    await button("Undo these changes").waitForExist({ timeout: 60_000 });
    writeFileSync(file, `${JSON.stringify({ ...run, seconds: 3.5 })}\n`);
    await tab("Tests");
    await says("The button turns the arm", "Changed since");
    if (keep) await browser.saveScreenshot(join(keep, "changed.png"));
  });
});
