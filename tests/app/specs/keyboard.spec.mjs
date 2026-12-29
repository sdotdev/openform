// The safety and recovery screens of 1.9, worked by keyboard alone against the
// real core, with the fake agent as the user's OpenCode. Projects are made and
// opened as everywhere else: only the screens under test are held to the keys.
import { createProject, openProject } from "../page.mjs";
import { killAndRestart } from "../running.mjs";

const panel = () => $("#panel-session");
const asks = (who) => $(`//h2[starts-with(., "${who}")]`);
const said = (text) => expect(panel()).toHaveText(expect.stringContaining(text));
/** What the focus is on: a button or a tab by its words, a field by its id. */
const focused = () =>
  browser.execute(() => {
    const el = document.activeElement;
    // A tab has an id that says nothing.
    if (el?.getAttribute("role") === "tab") return el.textContent?.trim() || "";
    return el?.id || el?.getAttribute("aria-label") || el?.textContent?.trim() || "";
  });

/** Presses Tab until the focus is there, as a person would. */
async function tabTo(name) {
  for (let presses = 0; presses < 80; presses++) {
    if ((await focused()) === name) return;
    await browser.keys("Tab");
  }
  throw new Error(`Tab never reached "${name}".`);
}

async function press(name) {
  await $(`button=${name}`).waitForEnabled();
  await tabTo(name);
  await browser.keys("Enter");
}

async function send(text) {
  await tabTo("prompt");
  await browser.keys(text.split(""));
  await browser.keys("Enter");
}

describe("by keyboard alone", () => {
  let folder;

  it("answers openform's question and the agent's, with Deny first", async () => {
    folder = await createProject("By keyboard");
    // The box gets the keyboard by itself.
    await browser.waitUntil(async () => (await focused()) === "prompt", {
      timeoutMsg: "The request did not take the focus.",
    });
    // Send is on once openform knows which programs there are.
    await browser.keys("fake:approve".split(""));
    await $('button[aria-label="Send message"]').waitForEnabled();
    await browser.keys("Enter");
    await expect(asks("openform asks")).toExist();
    // The box still has the keyboard, and a question does not take it from someone who types. Deny comes before Allow.
    expect(await focused()).toBe("prompt");
    await $("button=Allow once").waitForEnabled();
    await tabTo("Deny");
    await browser.keys("Tab");
    expect(await focused()).toBe("Allow once");
    await browser.keys("Enter");
    await expect(asks("openform asks")).not.toExist();
    await expect(panel()).not.toHaveText(expect.stringContaining("The agent is starting."));

    await expect(asks("The agent asks")).toExist();
    await press("Deny");
    await said("Refused");
  });

  it("says when the agent is silent, and stops it", async () => {
    await send("fake:silence");
    await said("One moment.");
    // Two minutes are too long to sit through, so the page's clock is put forward.
    await browser.execute(() => {
      const now = Date.now;
      Date.now = () => now() + 180_000;
    });
    await said("Nothing from the agent for");
    await press("Stop the agent");
    await said("Stopped.");
  });

  it("says that work was cut off, and goes on only when asked", async () => {
    await send("fake:silence");
    // The agent said the same in the test before, so its second answer is what counts.
    await browser.waitUntil(async () => (await panel().getText()).split("One moment.").length === 3, {
      timeout: 10_000,
      timeoutMsg: "The agent did not answer the second time.",
    });
    await killAndRestart();
    await openProject(folder);
    await said("Cut off: openform ended while the agent was working.");

    await send("Note it down. fake:edit");
    await press("Allow once");
    await expect(asks("The agent asks")).toExist();
    await press("Allow once");
    await said("Done.");
  });

  // Pressing Download beside an engine's facts is the user's yes (decision 0010).
  it("asks for an engine only by a press, says that it did not arrive, and removes it all", async () => {
    const settings = 'button[aria-label="Settings"]';
    await $(settings).waitForExist();
    await tabTo("Settings");
    await browser.keys("Enter");
    // The parts of the settings are one stop, and the arrow keys move among them.
    await tabTo("AI connections");
    await browser.keys("ArrowDown");
    await browser.keys("ArrowDown");
    await browser.keys("ArrowDown");
    await browser.keys("Enter");
    await expect($('//h2[.="Engines and storage"]')).toExist();
    await press("Download File search (ripgrep)");
    await expect($("body")).toHaveText(expect.stringContaining("File search (ripgrep) was not downloaded."));

    await press("Remove engines, keys, caches and screen settings…");
    await browser.waitUntil(async () => (await focused()) === "Keep everything", {
      timeoutMsg: "The safe answer did not take the focus.",
    });
    await press("Remove it all");
    await expect($("body")).toHaveText(expect.stringContaining("Removed. Your projects are as they were."));
  });
});
