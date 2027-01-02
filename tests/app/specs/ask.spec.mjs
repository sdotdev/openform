// "Point at it and ask", with a clash: the example's clash is handed to the agent in the
// chat, its change is tried in a run, one yes makes it, and the new run is clean. The
// agent is the fake one. The core, the CAD engine and the simulation are the real ones.
import { cpSync } from "node:fs";
import { join } from "node:path";
import { root } from "../../../scripts/run.mjs";
import { button, firstRequest, key, more, onDisk, openProject, results, tab } from "../page.mjs";
import { projects } from "../running.mjs";

const wait = 60_000;
const says = (id, text) => expect($(id)).toHaveText(expect.stringContaining(text), { wait });

describe("a clash that is handed to the agent", () => {
  it("comes back as a change that is tried, applied and clean", async function () {
    this.timeout(400_000);
    const folder = join(projects(), "ask");
    for (const from of ["v4", "v3-shapes"])
      cpSync(join(root, "tests/fixtures/projects", from), folder, { recursive: true });
    await openProject(folder);
    await firstRequest("Hello");
    // It is asked where no sandbox holds the agent.
    await browser.waitUntil(
      async () => {
        const allow = button("Allow once");
        if ((await allow.isExisting()) && (await allow.isEnabled())) await allow.click();
        return (await $("#panel-session").getText()).includes("Your turn.");
      },
      { timeout: wait, timeoutMsg: "The agent never answered." },
    );
    await tab("Model");
    await key("Start").click();
    await results();
    const words = await more("Arm hits Lid");
    await expect(words).toHaveText(
      expect.stringContaining("Arm hits Lid after 0.58 s, when Shoulder is at 41 degrees."),
    );
    await browser.keys("Escape");
    await says("#panel-run", "Result saved as version 1,");

    await $('button[aria-label$="to fix it: Arm and Lid"]').click();
    const request = () => $("#prompt").getValue();
    await browser.waitUntil(async () => (await request()).includes("Please fix this clash."), {
      timeout: wait,
      timeoutMsg: "The request never came into the chat.",
    });
    expect(await request()).toContain('"height": Height above the base, now 60, from');
    await $("#prompt").addValue(" fake:clash");
    const send = $('button[aria-label="Send message"]');
    await send.waitForEnabled();
    await send.click();
    await says("#panel-session", 'Set the size "height" of Lid to 110.');
    await button("Try it in a run").click();
    const change = 'Change "Height above the base" of Lid from 60 mm to 110 mm.';
    const apply = $(`button[aria-label='Apply and run again: ${change}']`);
    await apply.waitForExist({ timeout: 120_000, timeoutMsg: "The change never came out of its run." });
    await apply.click();
    await expect($('[aria-label="Applied change"]')).toHaveText(
      expect.stringContaining("The new run found no contact between the two."),
      { wait: 90_000 },
    );
    await says("#panel-run", "Result saved as version 2,");
    expect(JSON.parse(onDisk(folder, "cad/Lid/source.json"))).toEqual({ format: 1, sizes: { height: 110 } });
    expect(JSON.parse(onDisk(folder, "runs/press.json")).clashes).toEqual([]);
  });
});
