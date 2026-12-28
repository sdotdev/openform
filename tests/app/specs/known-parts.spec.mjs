// Every part that openform knows is added by hand, and the real core takes and keeps its records.
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { button, createProject, onDisk } from "../page.mjs";

const NAMES = [
  "Arduino Uno",
  "ESP32-S3 board",
  "Push button",
  "Key switch",
  "Knob",
  "Red LED",
  "Small screen",
  "Letter screen",
  "Small servo",
  "Resistor",
];

describe("the known parts", () => {
  it("are each saved with their pins, a place and a shape", async function () {
    this.timeout(300_000);
    const folder = await createProject("Known parts");
    await $('[role="tab"][aria-label="Parts"]').click();
    await button("Add a known part").click();
    for (const name of NAMES) {
      const add = $(`button=Add ${name}`);
      await add.waitForEnabled({ timeout: 60_000 });
      await add.click();
      await expect($("#panel-parts")).toHaveText(expect.stringMatching(new RegExp(`${name}[^.]* was added\\.`)), {
        wait: 60_000,
      });
    }
    const all = (kind) =>
      readdirSync(join(folder, kind))
        .filter((file) => file.endsWith(".json"))
        .map((file) => JSON.parse(onDisk(folder, `${kind}/${file}`)));
    const parts = all("parts");
    expect(parts.map((p) => p.name).sort()).toEqual(
      NAMES.map((name) => (name === "Resistor" ? "Resistor 220 Ω" : name)).sort(),
    );
    for (const part of parts) {
      expect(part.pins.length).toBeGreaterThan(1);
      expect(part.twin_model).toBeTruthy();
    }
    expect(all("instances").every((piece) => piece.place.state === "known")).toBe(true);
    // The code of each and what was made from it.
    expect(all("artifacts")).toHaveLength(2 * NAMES.length);
  });
});
