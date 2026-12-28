// The fake agent, started by the real app as the user's OpenCode. It plays the
// script that a request names.
import { existsSync } from "node:fs";
import { join } from "node:path";
import { button, createProject, onDisk, openProject, tab } from "../page.mjs";
import { closeAndRestart } from "../running.mjs";

const panel = () => $("#panel-session");
const sendKey = () => $('button[aria-label="Send message"]');
const asks = (who, what) => $(`//h2[starts-with(., "${who}") and contains(., "${what}")]`);

/** A new question takes a yes only after a moment. */
async function allow() {
  await button("Allow once").waitForEnabled();
  await button("Allow once").click();
}

async function send(text) {
  await $("#prompt").setValue(text);
  // Send stays off for a moment after a reply ends, where Stop was.
  await sendKey().waitForEnabled();
  await sendKey().click();
}

async function said(text) {
  await expect(panel()).toHaveText(expect.stringContaining(text));
}

/** Until then a request would be refused. */
const started = () => expect(panel()).not.toHaveText(expect.stringContaining("The agent is starting."));

describe("an agent in the app", () => {
  it("asks first, does what is allowed, stops, and is found again", async () => {
    const folder = await createProject("With an agent");
    // It is off until the core has said which programs there are.
    await button("Start a session").waitForEnabled();
    await button("Start a session").click();
    // Nothing of it runs before this.
    await expect(asks("openform asks", "Start OpenCode")).toExist();
    await allow();
    await expect(asks("openform asks", "Start OpenCode")).not.toExist();

    await started();
    await send("Note it down. fake:edit");
    await expect(asks("The agent asks", "notes.txt")).toExist();
    expect(existsSync(join(folder, "notes.txt"))).toBe(false);
    await allow();
    await said("Done.");
    expect(onDisk(folder, "notes.txt")).not.toBe("");

    await send("fake:approve");
    await expect(asks("The agent asks", "Run a command")).toExist();
    await button("Deny").click();
    await said("Refused");
    await sendKey().waitForEnabled({ reverse: true });
    expect(existsSync(join(folder, "approved.txt"))).toBe(false);

    await send("fake:silence");
    await said("One moment.");
    await $('button[aria-label="Stop"]').click();
    await said("Stopped.");

    await closeAndRestart();
    await openProject(folder);
    for (const text of ["Note it down. fake:edit", "Done.", "fake:approve", "Refused", "One moment.", "Stopped."]) {
      await said(text);
    }
    expect(existsSync(join(folder, "approved.txt"))).toBe(false);

    // It goes on where it was, and the request goes out once the agent is there again.
    await send("fake:recall");
    await expect(asks("openform asks", "Start OpenCode")).toExist();
    await allow();
    // The agent repeats what it was asked first, so it is there twice.
    await browser.waitUntil(async () => (await panel().getText()).split("Note it down. fake:edit").length > 2, {
      timeoutMsg: "the agent forgot what was said before",
    });

    // What it did is also where the agents of the project are.
    await tab("Team");
    await expect($("#panel-agents")).toHaveText(expect.stringContaining("Chat 1"));
    await expect($("#panel-agents")).not.toHaveText(expect.stringContaining("No agent has worked"));
  });
});
