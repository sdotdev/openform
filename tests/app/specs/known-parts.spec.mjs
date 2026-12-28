// Every part that openform knows is added by hand, and the real core takes and keeps its records.
import { existsSync, readdirSync } from "node:fs";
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

/** The driver sets a list without the event that a person's choice makes. */
const heldBy = (text) =>
  browser.execute((text) => {
    const list = document.querySelector("section[data-under] select[id$='-by']");
    list.value = [...list.options].find((o) => o.text === text).value;
    list.dispatchEvent(new Event("change", { bubbles: true }));
  }, text);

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
    // The next project opens on the tab that was open last.
    await $('[role="tab"][aria-label="Brief"]').click();
    await button("Close project").click();
  });

  it("can be put on each other and moved by a motor, with one undo", async function () {
    this.timeout(180_000);
    const folder = await createProject("Knob on a servo");
    await $('[role="tab"][aria-label="Parts"]').click();
    await button("Add a known part").click();
    for (const name of ["Small servo", "Knob"]) {
      const add = $(`button=Add ${name}`);
      await add.waitForEnabled({ timeout: 60_000 });
      await add.click();
      await expect($("#panel-parts")).toHaveText(expect.stringMatching(new RegExp(`${name} was added\\.`)), {
        wait: 60_000,
      });
    }
    const all = (kind) =>
      existsSync(join(folder, kind))
        ? readdirSync(join(folder, kind))
            .filter((file) => file.endsWith(".json"))
            .map((file) => JSON.parse(onDisk(folder, `${kind}/${file}`)))
        : [];
    const knob = () => all("instances").find((piece) => piece.name === "Knob");
    await $('[role="tab"][aria-label="Model"]').click();
    await button("Knob").click();
    const picked = $('section[aria-label="Picked: Knob"]');
    await picked.$("summary=Place and turn it").click();
    const before = knob().place.at_mm;
    await button("Put it there").click();
    await expect(picked).toHaveText(expect.stringContaining("Knob was put on top of Small servo."));
    // In a new project z is up.
    const [x, , height] = knob().place.at_mm;
    expect(x).toBeLessThan(before[0]);
    expect(height).toBeGreaterThan(25);

    await picked.$("summary=What holds it, and how it moves").click();
    await heldBy("Something outside, such as the desk");
    await button("Save how it is held").click();
    await expect(picked).toHaveText(expect.stringContaining("It is held still from outside"));
    expect(knob().held).toBe(true);
    await heldBy("Small servo");
    await button("Save how it is held").click();
    await expect(picked).toHaveText(expect.stringContaining("It turns on Small servo, driven by Small servo."));
    expect(knob().held).toBe(false);
    expect(all("joints")).toMatchObject([
      { name: "Knob on Small servo", moves: { motion: "turns" }, driven_by: { ratio: 1, offset: -90 } },
    ]);
    // The core takes the joint away and writes the piece in one change.
    await button("Undo").click();
    await expect(picked).toHaveText(expect.stringContaining("It is held still from outside"));
    expect(all("joints")).toEqual([]);
    expect(knob().held).toBe(true);
  });
});
