import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { brief, closeProject, createProject, editBrief, onDisk, openProject, saved, tab } from "../page.mjs";
import { closeAndRestart } from "../running.mjs";

// Control+End moves nothing on a Mac.
const END_KEY = process.platform === "darwin" ? "Meta" : "Control";

describe("a project", () => {
  let folder;

  it("is created from the first screen", async () => {
    folder = await createProject("Flag arm");
    await expect($("h1")).toHaveText("Flag arm");
    expect(JSON.parse(onDisk(folder, "openform.json")).name).toBe("Flag arm");
  });

  it("saves what is typed, without being asked", async () => {
    await brief().setValue("An arm that lifts a flag.");
    await saved(folder, "An arm that lifts a flag.");
    await expect($("#panel-brief")).toHaveText(expect.stringContaining("Saved"));
  });

  it("opens again with the same text, after being closed", async () => {
    await closeProject();
    await openProject(folder);
    await editBrief();
    await expect(brief()).toHaveValue("An arm that lifts a flag.");
  });

  it("saves text typed just before the window is closed", async () => {
    await brief().addValue(" Then a second one.");
    await closeAndRestart();
    expect(onDisk(folder)).toBe("An arm that lifts a flag. Then a second one.");
    await openProject(folder);
    await editBrief();
    await expect(brief()).toHaveValue("An arm that lifts a flag. Then a second one.");
  });

  // openform's own Close button replaces the system's, so it must ask the same.
  it("stays open at its own Close button while words are not saved", async function () {
    // On a Mac the system draws the window's buttons.
    if (process.platform === "darwin") this.skip();
    const requirement = $("#requirement");
    await requirement.setValue("Lifts 200 g");
    await $('button[aria-label="Close"]').click();
    await $("p*=not saved").waitForDisplayed();
    await expect(requirement).toHaveValue("Lifts 200 g");
    await requirement.clearValue();
  });

  it("saves a file that was edited, and not over what another program wrote", async () => {
    const file = join(folder, "notes.txt");
    writeFileSync(file, "one\r\n");
    await tab("Code and files");
    const open = $('section[aria-label="Open file"]');
    await $('nav[aria-label="Project files"]').$("button*=notes.txt").click();
    await open.$("button=Edit").click();
    await open.$("button=Edit it myself").click();
    // Inside the editor's shadow root.
    const text = $(">>>.cm-content");
    // The editor's own styles are let in by the page's rules. Without them this is "normal".
    await text.waitForExist();
    expect((await text.getCSSProperty("white-space")).value).toBe("break-spaces");
    await text.click();
    await browser.keys([END_KEY, "End"]);
    await text.addValue("two");
    await open.$("button=Save").click();
    await expect(open.$('[role="status"]')).toHaveText("Saved");
    // The line endings stay as they were.
    expect(readFileSync(file, "utf8")).toBe("one\r\ntwo");

    // The press on Save took the keyboard; give it back to the text.
    await text.click();
    await browser.keys([END_KEY, "End"]);
    await text.addValue(" mine");
    writeFileSync(file, "theirs");
    await expect(open.$('[role="alert"]')).toHaveText(expect.stringContaining("changed this file"));
    expect(readFileSync(file, "utf8")).toBe("theirs");
    await open.$("button=Save mine over it").click();
    await expect(open.$('[role="status"]')).toHaveText("Saved");
    expect(readFileSync(file, "utf8")).toBe("one\r\ntwo mine");
  });
});
