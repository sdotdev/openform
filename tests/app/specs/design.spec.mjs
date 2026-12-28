// From one sentence in the chat of a new project to a run of that design. The agent is
// the fake one. Its design names parts that openform knows, and the real core, the real
// CAD engine and the simulation take it from there.
import { cpSync, mkdirSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { root } from "../../../scripts/run.mjs";
import { button, closeProject, createProject, onDisk, openProject, tab } from "../page.mjs";

const wait = 60_000;
const says = (id, text) => expect($(id)).toHaveText(expect.stringContaining(text), { wait });
const model = () => tab("Model");

describe("a design from the chat", () => {
  it("is added with parts that openform knows, and runs once it has a program", async function () {
    this.timeout(300_000);
    const folder = await createProject("Lamp from the chat");
    await button("Start a session").waitForEnabled();
    await button("Start a session").click();
    // It is asked where no sandbox holds the agent.
    await browser.waitUntil(
      async () => {
        const allow = button("Allow once");
        if ((await allow.isExisting()) && (await allow.isEnabled())) await allow.click();
        return (await $("#panel-session").getText()).includes("Ready. Write what you want");
      },
      { timeout: wait, timeoutMsg: "The agent never said that it is ready." },
    );
    await $("#prompt").setValue("A lamp with a button. fake:design");
    const send = $('button[aria-label="Send message"]');
    await send.waitForEnabled();
    await send.click();
    await says("#panel-session", "Here is a first plan. Nothing is added yet.");
    await says("#panel-session", "openform knows it, with its pins, figures and shape: Arduino Uno Rev3");
    await button("Add to my project").waitForEnabled({ timeout: wait });
    await button("Add to my project").click();
    await button("Take it all out again").waitForEnabled({ timeout: 120_000 });
    await expect($("#panel-session")).not.toHaveText(expect.stringContaining("Not every shape could be made."));

    const all = (kind) =>
      readdirSync(join(folder, kind))
        .filter((file) => file.endsWith(".json"))
        .map((file) => JSON.parse(onDisk(folder, `${kind}/${file}`)));
    expect(
      all("parts")
        .map((p) => p.name)
        .sort(),
    ).toEqual(["Arduino Uno", "Flag", "Push button", "Red LED", "Resistor 330 Ω", "Small servo"]);
    // The code of each and what was made from it.
    expect(all("artifacts")).toHaveLength(12);
    // The shaft of the servo gave the line that the flag turns about.
    const [joint, ...more] = all("joints");
    expect(more).toEqual([]);
    expect(joint).toMatchObject({ name: "Flag on Small servo", moves: { motion: "turns", axis: [0, 0, 1] } });

    await model();
    await says("#panel-run", "There is no program for Arduino Uno");
    // The program as a build leaves it: its record, and its bytes under their own hash.
    await closeProject();
    const from = join(root, "tests/fixtures/projects/v2");
    const add = (file) => {
      mkdirSync(join(folder, file, ".."), { recursive: true });
      cpSync(join(from, file), join(folder, file));
    };
    for (const file of ["firmware/arm.ino", "firmware/arm.hex", "artifacts/sketch.json", "artifacts/firmware.json"]) {
      add(file);
    }
    const { versions } = JSON.parse(onDisk(folder, "artifacts/firmware.json"));
    for (const { sha256 } of versions[0].files) add(`artifacts/files/${sha256}`);
    await openProject(folder);
    await model();
    await says("#panel-run", "This design can run");
    await button("Set up the run and start it").click();
    await says("#panel-run", "5.00 of 5 s");
    await says("#panel-run", "Flag on Small servo");
  });
});
