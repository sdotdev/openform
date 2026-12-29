// The first chat as a person tries it: Codex with a plan, played by the fake agent.
// Like the real Codex, it keeps nothing of a session that nobody has used.
import { copyFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { button, closeProject, createProject, openProject } from "../page.mjs";
import { closeAndRestart, projects } from "../running.mjs";

const exe = (name) => (process.platform === "win32" ? `${name}.exe` : name);
const panel = () => $("#panel-session");
const prompt = () => $("#prompt");
const says = (text) => expect(panel()).toHaveText(expect.stringContaining(text));

/** Says yes to the start, where openform asks. With a sandbox that holds, it starts at once. */
async function untilReady(area, word) {
  let last = "";
  try {
    await browser.waitUntil(async () => {
      const allow = button("Allow once");
      if ((await allow.isExisting()) && (await allow.isEnabled())) await allow.click();
      last = await area().getText();
      return last.includes(word);
    });
  } catch (cause) {
    throw new Error(`It never said "${word}", but: ${last}`, { cause });
  }
}

async function send(text) {
  await prompt().setValue(text);
  await $('button[aria-label="Send message"]').click();
}

/** The agent repeats what it was asked first. */
const remembers = (text, times) =>
  browser.waitUntil(async () => (await panel().getText()).split(text).length > times, {
    timeoutMsg: "the agent forgot what was said before",
  });

describe("the first chat", () => {
  it("answers in a new session, and in one that has ended", async () => {
    const bin = join(projects(), "..", "bin");
    copyFileSync(join(bin, exe("opencode")), join(bin, exe("codex")));
    writeFileSync(join(bin, `${exe("codex")}.account`), "plan");
    const folder = await createProject("Macropad");

    await $('[aria-label="Settings"]').click();
    const card = () => $('li[aria-label="Codex"]');
    await $('li[aria-label="Codex"] > details > summary').click();
    await card().$("label*=My plan").click();
    await $('[aria-label="Check: Codex"]').waitForEnabled();
    await $('[aria-label="Check: Codex"]').click();
    await untilReady(card, "Ready");
    await browser.keys("Escape");
    // What was set up is offered first, before an OpenCode that is there too.
    await expect($("#provider")).toHaveAttribute("value", "auto");
    await expect($("#provider")).toHaveText(expect.stringContaining("Auto (Codex"));
    await send("Make a macropad. fake:reply");
    await untilReady(panel, "Your turn.");
    await expect(prompt()).toHaveValue("");
    await expect(panel()).not.toHaveText(expect.stringContaining("not sent"));

    // The project is closed and opened again, and then openform itself.
    await closeProject();
    await openProject(folder);
    await says("This session has ended. Send a request to go on with it.");
    // Now there is something to remember.
    await closeAndRestart();
    await openProject(folder);
    await send("fake:recall");
    // What it repeats holds openform's own words to it, with an example of every block. The last is a build.
    await untilReady(panel, "The sketch is above.");
    await remembers("Make a macropad. fake:reply", 2);
    await expect(panel()).not.toHaveText(expect.stringContaining("began anew"));
  });

  it("sends the words of the first screen with that one press", async () => {
    await closeProject();
    // The first screen is drawn a moment after the project closes.
    await $("#idea").waitForDisplayed();
    await $("#idea").setValue("A lid for a jar. fake:reply");
    await $('button[aria-label="Send message"]').click();
    await untilReady(panel, "Your turn.");
    await expect(panel()).toHaveText(expect.stringContaining("A lid for a jar."));
    await expect(prompt()).toHaveValue("");
  });
});
