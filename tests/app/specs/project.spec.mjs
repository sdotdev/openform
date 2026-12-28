import { brief, closeProject, createProject, editBrief, onDisk, openProject, saved } from "../page.mjs";
import { closeAndRestart } from "../running.mjs";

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
  it("stays open at its own Close button while words are not saved", async () => {
    const requirement = $("#requirement");
    await requirement.setValue("Lifts 200 g");
    await $('button[aria-label="Close"]').click();
    await $("p*=not saved").waitForDisplayed();
    await expect(requirement).toHaveValue("Lifts 200 g");
    await requirement.clearValue();
  });
});
