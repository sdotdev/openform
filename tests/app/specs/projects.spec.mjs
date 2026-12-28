// Two projects open at once in the real app, with an agent at work in each.
import { existsSync } from "node:fs";
import { join } from "node:path";
import { brief, button, createProject, onDisk } from "../page.mjs";
import { closeAndRestart } from "../running.mjs";

const other = (name) => $(`//ul[@aria-label="Open projects"]//button[normalize-space()="${name}"]`);
const home = () => $('button[aria-label="Home"]').click();
const sendKey = () => $('button[aria-label="Send message"]');
const chat = () => $("#panel-session");

/** A new question takes a yes only after a moment. */
async function allow() {
  await button("Allow once").waitForEnabled();
  await button("Allow once").click();
}

async function work(text) {
  await button("Start a session").waitForEnabled();
  await button("Start a session").click();
  await allow();
  await expect(chat()).not.toHaveText(expect.stringContaining("The agent is starting."));
  await $("#prompt").setValue(text);
  await sendKey().waitForEnabled();
  await sendKey().click();
}

describe("two projects at once", () => {
  let arm;
  let lamp;

  it("has an agent at work in each, and says which one waits for an answer", async () => {
    arm = await createProject("Arm");
    await work("Note it down. fake:edit");
    await button("Allow once").waitForExist();
    await home();
    lamp = await createProject("Lamp");
    await expect($("h1")).toHaveText("Lamp");
    await expect($('ul[aria-label="Open projects"]')).toHaveText(expect.stringContaining("Needs you"));
    await work("Note it down. fake:edit");
    await button("Allow once").waitForExist();
    // The yes in one project is none in the other.
    await allow();
    await expect(chat()).toHaveText(expect.stringContaining("Done."));
    expect(existsSync(join(lamp, "notes.txt"))).toBe(true);
    expect(existsSync(join(arm, "notes.txt"))).toBe(false);
    await other("Arm").click();
    await expect($("h1")).toHaveText("Arm");
    await allow();
    await expect(chat()).toHaveText(expect.stringContaining("Done."));
    expect(existsSync(join(arm, "notes.txt"))).toBe(true);
  });

  it("saves the text of both when the window is closed", async () => {
    await brief().setValue("It lifts a cup.");
    await other("Lamp").click();
    await brief().setValue("It shines.");
    await closeAndRestart();
    expect(onDisk(arm)).toBe("It lifts a cup.");
    expect(onDisk(lamp)).toBe("It shines.");
  });
});
