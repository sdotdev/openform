import { brief, button, createProject, onDisk, openProject, saved } from "../page.mjs";
import { killAndRestart } from "../running.mjs";

describe("a forced quit", () => {
  it("keeps text that was not saved yet, and offers it without putting it back unasked", async () => {
    const folder = await createProject("Cut off");
    await brief().setValue("Saved before.");
    await saved(folder, "Saved before.");

    // openform saves the brief 0.8 s after typing stops, and a Mac's WebKit writes the kept text to disk half a
    // second after typing. So that timer is held back, and the quit can wait.
    await browser.execute(() => {
      const real = window.setTimeout.bind(window);
      window.setTimeout = (run, ms, ...rest) => (ms === 800 ? 0 : real(run, ms, ...rest));
    });
    // Appended, because setValue empties the field first, and that alone is saved.
    await brief().addValue(" And never saved.");
    await browser.pause(2000);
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
