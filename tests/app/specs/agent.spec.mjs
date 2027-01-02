// The fake agent, started by the real app as the user's OpenCode. It plays the
// script that a request names.
import { existsSync } from "node:fs";
import { join } from "node:path";
import { button, createProject, firstRequest, onDisk, openProject, tab } from "../page.mjs";
import { closeAndRestart, killAndRestart } from "../running.mjs";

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

describe("an agent in the app", () => {
  it("starts unasked, asks before it writes, does what is allowed, stops, and is found again", async () => {
    const folder = await createProject("With an agent");
    await firstRequest("Note it down. fake:edit");
    // A connected agent starts unasked (record 0055). What it does is asked about.
    await expect(asks("The agent asks", "a file")).toExist();
    await expect(asks("openform asks", "Start OpenCode")).not.toExist();
    expect(existsSync(join(folder, "notes.txt"))).toBe(false);
    await allow();
    await said("Done.");
    expect(onDisk(folder, "notes.txt")).not.toBe("");

    await send("fake:approve");
    await expect(asks("The agent asks", "to run")).toExist();
    await button("Deny").click();
    await said("Refused");
    await sendKey().waitForEnabled({ reverse: true });
    expect(existsSync(join(folder, "approved.txt"))).toBe(false);

    await send("fake:silence");
    await said("One moment.");
    await $('button[aria-label="Stop"]').click();
    await said("Stopped.");

    // What waits in line while the agent works is not lost when the window closes.
    await send("fake:silence");
    await expect($('button[aria-label="Stop"]')).toExist();
    await send("and then this");
    await browser.pause(2000); // WebKit writes its storage a moment later.

    await killAndRestart();
    await openProject(folder);
    await expect($("#prompt")).toHaveValue("and then this");
    await $("#prompt").clearValue();

    await closeAndRestart();
    await openProject(folder);
    for (const text of ["Note it down. fake:edit", "Done.", "fake:approve", "Refused", "One moment.", "Stopped."]) {
      await said(text);
    }
    expect(existsSync(join(folder, "approved.txt"))).toBe(false);

    // It goes on where it was, and the request goes out once the agent is there again.
    await send("fake:recall");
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
