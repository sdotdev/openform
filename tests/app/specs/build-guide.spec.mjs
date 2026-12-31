// Steps that another program wrote are read by the real core, drawn with the real shapes, and
// ticked without a trace in the project folder.
import { mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { button, createProject, tab } from "../page.mjs";

describe("the build guide", () => {
  it("shows the steps with a picture and keeps the tick outside the project", async function () {
    this.timeout(300_000);
    const folder = await createProject("Guide");
    await tab("Parts");
    await button("Add a known part").click();
    const add = $("button=Add Small servo");
    await add.waitForEnabled({ timeout: 60_000 });
    await add.click();
    await expect($("#panel-parts")).toHaveText(expect.stringContaining("Small servo was added."), { wait: 60_000 });
    const [piece] = readdirSync(join(folder, "instances"));
    mkdirSync(join(folder, "steps"));
    const step = {
      title: "Set down the servo",
      instruction: "Put the servo flat on the table.",
      pieces: [piece.replace(".json", "")],
      tools: ["Soldering iron"],
    };
    writeFileSync(join(folder, "steps", "first.json"), JSON.stringify(step));

    await $('[role="tab"]=Assembly').click();
    const panel = $("#panel-guide");
    await expect(panel).toHaveText(expect.stringContaining("Step 1 of 1 · 0 done"), { wait: 30_000 });
    // openform's own warning, which the file did not give.
    await expect(panel).toHaveText(expect.stringContaining("Hot tool"));
    await expect(panel.$('canvas[role="img"]')).toHaveAttribute("data-shown", expect.stringMatching(/\d/), {
      wait: 60_000,
    });
    await browser.saveScreenshot(join(import.meta.dirname, "../results/build-guide.png"));
    const files = () => readdirSync(folder, { recursive: true }).filter((f) => !String(f).startsWith(".openform"));
    const before = files();
    await button("Mark as done").click();
    await expect(panel).toHaveText(expect.stringContaining("1 done"));
    expect(files()).toEqual(before);
  });
});
