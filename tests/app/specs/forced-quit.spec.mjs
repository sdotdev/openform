import { brief, button, createProject, onDisk, openProject, saved } from "../page.mjs";
import { killAndRestart } from "../running.mjs";

describe("a forced quit", () => {
  it("keeps text that was not saved yet, and offers it without putting it back unasked", async () => {
    const folder = await createProject("Cut off");
    await brief().setValue("Saved before.");
    await saved(folder, "Saved before.");

    // Appended, because setValue empties the field first, and that alone is saved.
    await brief().addValue(" And never saved.");
    // WebKit writes what the app keeps to disk half a second later, so a quit sooner than that loses it on a Mac.
    if (process.platform === "darwin") await browser.pause(1000);
    await killAndRestart();
    // The app must not have had time to save it, or this proves nothing.
    expect(onDisk(folder)).toBe("Saved before.");

    await openProject(folder);
    await expect(brief()).toHaveValue("Saved before.");
    await expect($("#draft")).toHaveText("Saved before. And never saved.");
    await button("Use this text").click();
    await saved(folder, "Saved before. And never saved.");
  });
});
