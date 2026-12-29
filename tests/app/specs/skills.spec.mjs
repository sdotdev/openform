// The user's own skill, from the folder of a project to an agent: it is looked
// through, kept, and read by the fake agent from openform's real tool server.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { button, createProject, firstRequest } from "../page.mjs";

const panel = () => $("#panel-session");
const sendKey = () => $('button[aria-label="Send message"]');
const labelled = (name) => $(`button[aria-label="${name}"]`);
const saying = (text) => expect(panel()).toHaveText(expect.stringContaining(text));

async function send(text) {
  await $("#prompt").setValue(text);
  await sendKey().waitForEnabled();
  await sendKey().click();
}

/** Waits for the agent's words. Where no sandbox holds the agent, it is asked about first. */
async function answered(text) {
  await browser.waitUntil(
    async () => {
      const allow = button("Allow once");
      if ((await allow.isExisting()) && (await allow.isEnabled())) await allow.click();
      return (await panel().getText()).includes(text);
    },
    { timeout: 60_000, timeoutMsg: `The agent never said "${text}".` },
  );
}

describe("the user's own skills", () => {
  it("reach an agent only after the user looked through them", async () => {
    const folder = await createProject("With a skill");
    const skill = join(folder, ".claude", "skills", "short-names");
    mkdirSync(skill, { recursive: true });
    const text = "---\nname: short-names\ndescription: How I name parts.\n---\n\nName every part in one word.\n";
    writeFileSync(join(skill, "SKILL.md"), text);

    await firstRequest("fake:read_skill");
    await answered("Skills: ");
    await expect(panel()).not.toHaveText(expect.stringContaining("short-names"));

    await labelled("Settings").click();
    await $('//*[@role="tab" and contains(., "Your skills")]').click();
    await labelled("Look through it: short-names").click();
    await expect($("body")).toHaveText(expect.stringContaining("Name every part in one word."));
    // What was read is what is kept: a change after that is not taken unseen.
    writeFileSync(join(skill, "SKILL.md"), text.replace("one word", "two words"));
    await button("Use it in this project").click();
    await expect($("body")).toHaveText(expect.stringContaining("changed since you looked at it"));
    await labelled("Look through it: short-names").click();
    await expect($("body")).toHaveText(expect.stringContaining("Name every part in two words."));
    await button("Use it in this project").click();
    await expect($("body")).toHaveText(expect.stringContaining("is on in this project"));
    await browser.keys("Escape");
    // The user's yes was for this text, whatever becomes of the folder.
    writeFileSync(join(skill, "SKILL.md"), text.replace("one word", "three words"));

    await $('button[aria-label^="Agent program"]').click();
    await $('//*[@role="menuitem" and contains(., "Start a new session")]').click();
    await send("fake:read_skill");
    await answered("Name every part in two words.");
    await saying("short-names");
  });
});
