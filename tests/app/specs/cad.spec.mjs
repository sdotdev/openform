// The CAD engine in the app's own web view, with the app's own content policy:
// a dropped file becomes a part on disk, and is read back after a restart.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { root } from "../../../scripts/run.mjs";
import { button, createProject, onDisk, ready } from "../page.mjs";
import { closeAndRestart } from "../running.mjs";

const cadFile = (name) => readFileSync(join(root, "packages/cad/tests/files", name));
const parts = () => $("#panel-parts");

const tab = (name) => $(`[role="tab"][aria-label="${name}"]`).click();

/** What the system does when a person lets go of a file over the window. */
function drop(name, base64) {
  const data = new DataTransfer();
  data.items.add(new File([Uint8Array.from(atob(base64), (c) => c.charCodeAt(0))], name));
  const event = (kind) => new DragEvent(kind, { dataTransfer: data, bubbles: true, cancelable: true });
  for (const kind of ["dragenter", "dragover", "drop"]) document.body.dispatchEvent(event(kind));
}

const shows = (text, seconds = 60) =>
  expect(parts()).toHaveText(expect.stringContaining(text), { wait: seconds * 1000 });

describe("the user's own CAD files", () => {
  const step = cadFile("assembly-named.step");
  let folder;

  it("become a part, with the file kept as it was", async () => {
    folder = await createProject("Bracket");
    await browser.execute(drop, "servo.step", step.toString("base64"));
    await button("Add the part").waitForExist({ timeout: 60_000 });
    await button("Add the part").click();
    await shows("servo was added.");
    await shows("44 × 10 × 8 mm");
    expect(readFileSync(join(folder, "cad/servo/servo.step")).equals(step)).toBe(true);
    expect(JSON.parse(onDisk(folder, "cad/servo/made/shape.json")).format).toBe(1);
  });

  it("are weighed once their material is chosen", async () => {
    // The driver inside the app cannot choose from the system's own list.
    await browser.execute(() => {
      const list = document.querySelector("#panel-parts select");
      list.value = [...list.options].find((o) => o.text === "Aluminium 6061").value;
      list.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await shows("Where this weight comes from");
    await expect(parts()).not.toHaveText(expect.stringContaining("Weight not known"));
  });

  it("are there after a restart, and drawn", async () => {
    await closeAndRestart();
    await ready();
    await $("summary=Open a folder").click();
    await $("#folder").setValue(folder);
    await button("Open").click();
    // It opens at the tab it was left in.
    await shows("44 × 10 × 8 mm");
    await tab("Model");
    await expect($("#panel-view3d")).toHaveText(expect.stringContaining("44 mm wide"));
  });

  it("can be code, and then the part follows its sizes", async () => {
    await tab("Parts");
    await button("Make a part from code").click();
    await shows("60 × 40 × 5 mm");
    await $('//label[text()="Width"]/following::input[1]').setValue("125");
    await shows("125 × 40 × 5 mm");
    expect(JSON.parse(onDisk(folder, "cad/Plate/source.json"))).toEqual({ format: 1, sizes: { width: 125 } });
  });

  it("can be picked in the model and changed there", async () => {
    await tab("Model");
    const picked = $('//section[starts-with(@aria-label,"Picked")]');
    await $('//ul[@aria-label="Pieces"]//button[text()="Plate"]').click();
    await expect(picked).toHaveText(expect.stringContaining("125 × 40 × 5 mm"));
    await picked.$('.//label[text()="Width"]/following::input[1]').setValue("130");
    await expect(picked).toHaveText(expect.stringContaining("130 × 40 × 5 mm"), { wait: 30_000 });
    expect(JSON.parse(onDisk(folder, "cad/Plate/source.json"))).toEqual({ format: 1, sizes: { width: 130 } });
    await tab("Parts");
  });

  it("can be looked into, and moved apart in the picture", async () => {
    await tab("Model");
    const model = $("#panel-view3d");
    await button("Section").click();
    await expect(model).toHaveText(expect.stringContaining("Cut open at"));
    await button("Explode").click();
    await expect(model).toHaveText(expect.stringContaining("The pieces are moved apart to show them."));
    await button("Explode").click();
    await expect(model).toHaveText(expect.stringContaining("Shown as designed."));
  });

  it("are compared as exact shapes, and the answer is kept in the project", async () => {
    await button("Check fit").click();
    await button("Check now").click();
    const fit = $('section[aria-label="How the pieces fit"]');
    // The plate was made wider where it stood, and now reaches into the servo.
    await expect(fit).toHaveText(expect.stringContaining("1 pair of pieces overlaps."), { wait: 30_000 });
    await expect(fit).toHaveText(expect.stringContaining("saved as version 1"));
    expect(JSON.parse(onDisk(folder, "checks/fit.json"))).toMatchObject({ format: 1, pairs: [{ fit: "overlap" }] });
    await button("Close").click();
    await tab("Parts");
  });

  it("are written to files for other programs, in the folder of the project", async () => {
    await tab("Model");
    await button("Export").click();
    const files = $('section[aria-label="Export"]');
    for (const [kind, start] of [
      ["STEP", "ISO-10303-21"],
      ["3MF", "PK"],
      ["STL", "Made by openform"],
      ["GLB", "glTF"],
    ]) {
      await files.$(`.//label[starts-with(normalize-space(.),"${kind} ")]//input`).click();
      await button("Write the file").click();
      const written = new RegExp(`(exports/[^/]*\\.${kind.toLowerCase()}) was written\\.`);
      const path = await browser
        .waitUntil(async () => written.exec(await files.getText())?.[1], { timeout: 30_000 })
        .catch(async (error) => {
          throw new Error(`No ${kind} file was written. The panel showed:\n${await files.getText()}`, { cause: error });
        });
      expect(onDisk(folder, path).startsWith(start)).toBe(true);
    }
    await button("Close").click();
    await tab("Parts");
  });

  it("can have many faces", async function () {
    this.timeout(150_000);
    const started = Date.now();
    await browser.execute(drop, "nist.stp", cadFile("nist_ctc_03_asme1_rc.stp").toString("base64"));
    await shows("nist was added.", 120);
    console.log(`The NIST part with 139 faces opened in ${((Date.now() - started) / 1000).toFixed(1)} s.`);
    await shows("Contact not to be trusted");
  });

  it("can be a build123d script, in the web view that the app really has", async () => {
    await tab("Parts");
    await button("Make a part from a Python script").click();
    await browser.waitUntil(() => existsSync(join(folder, "cad/Plate 2/made/shape.json")), { timeout: 60_000 });
    const { sizes, box_mm } = JSON.parse(onDisk(folder, "cad/Plate 2/made/shape.json"));
    expect(sizes.map((size) => size.id)).toEqual(["width", "depth", "height", "hole"]);
    expect(box_mm.max.map((most, i) => Math.round(most - box_mm.min[i]))).toEqual([60, 40, 5]);
  });
});
