import { chmodSync } from "node:fs";
import { brief, button, createProject, onDisk, openProject, saved } from "../page.mjs";
import { killAndRestart } from "../running.mjs";

describe("a forced quit", () => {
  it("keeps text that was not saved yet, and offers it without putting it back unasked", async () => {
    const folder = await createProject("Cut off");
    await brief().setValue("Saved before.");
    await saved(folder, "Saved before.");

    // A Mac's WebKit writes what the app keeps to disk half a second later, and openform saves the brief after
    // 0.8 s. So the folder refuses that save while the test waits. Windows needs neither, and cannot refuse so.
    const locks = process.platform !== "win32";
    if (locks) chmodSync(folder, 0o500);
    // Appended, because setValue empties the field first, and that alone is saved.
    await brief().addValue(" And never saved.");
    if (locks) await browser.pause(2000);
    await killAndRestart();
    if (locks) chmodSync(folder, 0o700);
    // The app must not have saved it, or this proves nothing.
    expect(onDisk(folder)).toBe("Saved before.");

    await openProject(folder);
    await expect(brief()).toHaveValue("Saved before.");
    await expect($("#draft")).toHaveText("Saved before. And never saved.");
    await button("Use this text").click();
    await saved(folder, "Saved before. And never saved.");
  });
});
