import { brief, button, createProject, key, saved, tab } from "../page.mjs";

/** Asks the shell for a command from the page in front, as anything in it could. */
const invoke = (name, args) =>
  browser.execute(
    (name, args) =>
      window.__TAURI_INTERNALS__.invoke(name, args).then(
        (value) => ({ value }),
        (why) => ({ why: String(why) }),
      ),
    name,
    args,
  );

const request = (command, args) => ({ request: { command_id: crypto.randomUUID(), command, args } });

describe("a view in a window of its own", () => {
  it("shows the view, can change nothing, and closes with its project", async () => {
    const folder = await createProject("Apart");
    const main = await browser.getWindowHandle();
    await tab("Wiring");
    await key("Open in a new window").click();
    await browser.waitUntil(async () => (await browser.getWindowHandles()).length === 2);
    const other = (await browser.getWindowHandles()).find((handle) => handle !== main);
    await browser.switchToWindow(other);
    await expect($("p*=View only.")).toBeDisplayed();
    await expect($("#panel-wiring")).toBeDisplayed();

    const about = await invoke("view_request", request("about"));
    expect(about.value.result).toBe("done");
    const stop = await invoke("view_request", request("stop_build"));
    expect(stop.value.error.code).toBe("not_allowed");
    // The main window's commands are not this window's at all.
    for (const name of ["request", "pick_folder", "open_view"]) {
      expect((await invoke(name, request("about"))).why).toContain("not allowed");
    }

    // What the user changes in the main window shows up here by itself.
    await browser.switchToWindow(main);
    await tab("Brief");
    await brief().setValue("A lid that lifts itself.");
    await saved(folder, "A lid that lifts itself.");
    await key("Open in a new window").click();
    await browser.waitUntil(async () => (await browser.getWindowHandles()).length === 3);
    const words = (await browser.getWindowHandles()).find((handle) => handle !== main && handle !== other);
    await browser.switchToWindow(words);
    await expect($("#panel-brief")).toHaveText(expect.stringContaining("A lid that lifts itself."));
    await browser.switchToWindow(main);
    await brief().setValue("A lid that stays shut.");
    await saved(folder, "A lid that stays shut.");
    await browser.switchToWindow(words);
    await expect($("#panel-brief")).toHaveText(expect.stringContaining("A lid that stays shut."));

    await browser.switchToWindow(main);
    await $('button[aria-label="Close project"]').click();
    await browser.waitUntil(async () => (await browser.getWindowHandles()).length === 1);
    await expect(button("Open a folder")).toBeDisplayed();
  });
});
