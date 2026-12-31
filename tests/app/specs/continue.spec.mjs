// Starting from what the user has already: files on the first screen, and a folder
// with their own work in it, which openform adds to and never writes over.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { root } from "../../../scripts/run.mjs";
import { brief, button, onDisk, ready, tab } from "../page.mjs";
import { projects } from "../running.mjs";

/** Files picked with the box's own "+", which WebDriver cannot drive. */
function pick(files) {
  const data = new DataTransfer();
  for (const [name, base64] of files)
    data.items.add(new File([Uint8Array.from(atob(base64), (c) => c.charCodeAt(0))], name));
  const input = document.querySelector('input[type="file"]');
  input.files = data.files;
  input.dispatchEvent(new Event("change", { bubbles: true }));
}

const look = (seconds = 3) => browser.pause(seconds * 1000);

describe("work the user has already", () => {
  it("starts a project from a 3D model and a sketch on the first screen", async () => {
    const step = readFileSync(join(root, "packages/cad/tests/files/assembly-named.step"));
    await ready();
    await look();
    await browser.execute(pick, [
      ["servo-bracket.step", step.toString("base64")],
      ["blink.ino", Buffer.from("void setup() {}\nvoid loop() {}\n").toString("base64")],
    ]);
    await look();
    await $('button[aria-label="Send message"]').click();
    await brief().waitForExist();
    const [{ folder }] = await browser.execute(() => JSON.parse(localStorage.getItem("openform.recent")));
    await expect($("h1")).toHaveText("Servo bracket");
    await look(5);
    // openform's question before an AI starts. The words then go by themselves.
    await button("Allow once").waitForEnabled();
    await button("Allow once").click();
    await expect($("#panel-session")).toHaveText(expect.stringContaining("I have already started"));
    await look(5);
    await tab("Parts");
    await button("Add the part").waitForExist({ timeout: 60_000 });
    await look();
    await button("Add the part").click();
    await expect($("#panel-parts")).toHaveText(expect.stringContaining("was added."), { wait: 60_000 });
    expect(readFileSync(join(folder, "attachments/blink.ino"), "utf8")).toContain("void loop");
    await look(5);
  });

  it("continues a folder of their own, and leaves their files as they were", async () => {
    const folder = join(projects(), "plant-waterer");
    mkdirSync(join(folder, "firmware"), { recursive: true });
    const sketch = "// Waters the plant when the soil is dry.\nvoid setup() {}\nvoid loop() {}\n";
    writeFileSync(join(folder, "firmware/waterer.ino"), sketch);
    writeFileSync(join(folder, "README.md"), "# Plant waterer\n");
    // The system's folder chooser cannot be driven, so it comes from the recent list,
    // which takes the same way in.
    await browser.execute((folder) => {
      localStorage.setItem("openform.recent", JSON.stringify([{ folder, name: "plant-waterer" }]));
    }, folder);
    await $('button[aria-label="Home"]').click();
    await $("h1=What do you want to make?").waitForExist();
    await browser.refresh();
    await ready();
    await look();
    await $(`button[title="${folder}"]`).click();
    await button("Continue it").waitForExist();
    await look(4);
    await button("Continue it").click();
    await $('//*[@role="tab"][normalize-space()="3D model"]').waitForExist();
    await look(4);
    // openform's question before an AI starts. The words then go by themselves.
    await button("Allow once").waitForEnabled();
    await button("Allow once").click();
    await expect($("#panel-session")).toHaveText(expect.stringContaining("I have already started"));
    await look(6);
    expect(JSON.parse(onDisk(folder, "openform.json")).theirs).toBe(true);
    expect(onDisk(folder, "firmware/waterer.ino")).toBe(sketch);
    expect(onDisk(folder, "README.md")).toBe("# Plant waterer\n");
    await tab("Code and files");
    await look(5);
  });
});
