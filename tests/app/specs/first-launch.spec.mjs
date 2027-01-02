// The first thing a newcomer can do: one click opens an example. In the desk arm, the run,
// the clash and the fix work. No account is connected, and on Linux and
// GitHub's Windows machines the network is off (run.mjs).
import { readdirSync } from "node:fs";
import { connect } from "node:net";
import { join } from "node:path";
import { button, closeProject, key, more, onDisk, openProject, ready, results, tab } from "../page.mjs";
import { projectsFolder as home } from "../running.mjs";

const run = () => $("#panel-run");
const says = (text, wait) => expect(run()).toHaveText(expect.stringContaining(text), { wait });

/** Whether anything outside this computer can be reached. */
const reachable = () =>
  new Promise((resolve) => {
    const socket = connect({ host: "1.1.1.1", port: 443, timeout: 3000 });
    const over = (is) => () => {
      socket.destroy();
      resolve(is);
    };
    socket.once("connect", over(true)).once("error", over(false)).once("timeout", over(false));
  });

/** The desk arm has no button of its own. It is made as the command does, and opened. */
async function deskArm(name) {
  const why = await browser.execute((parent) => {
    const request = { command_id: crypto.randomUUID(), command: "create_example", args: { parent } };
    return window.__TAURI_INTERNALS__.invoke("request", { request }).then(
      (reply) => reply.result,
      (error) => String(error),
    );
  }, home());
  expect(why).toBe("done");
  await openProject(join(home(), name));
  await expect($("h1")).toHaveText(name);
}

describe("the first launch", () => {
  /** Of the lid, as the fix has it. */
  let height;

  before(async () => {
    if (process.env.OPENFORM_E2E_OFFLINE) expect(await reachable()).toBe(false);
    await ready();
  });

  it("opens an example with one click, as a copy of the user's own", async () => {
    // The draw is by chance: the first of them here, which is the robot arm.
    await browser.execute(() => {
      Math.random = () => 0;
    });
    await button("Surprise me").click();
    // The drawings come first, and a computer without a graphics card draws them slowly.
    await $('//*[@role="tab"][normalize-space()="3D model"]').waitForExist({ timeout: 120_000 });
    await expect($("h1")).toHaveText("Robot arm");
    expect(readdirSync(home())).toEqual(["Robot arm"]);
    // The robot arm stands on the start screen from now on, and gives a second copy.
    await closeProject();
    await $("button*=Example robot arm").click();
    await expect($("h1")).toHaveText("Robot arm 2");
    expect(readdirSync(home()).sort()).toEqual(["Robot arm", "Robot arm 2"]);
  });

  it("finds in a run that the arm hits the lid", async function () {
    this.timeout(150_000);
    // The example with a mistake on purpose.
    await closeProject();
    await deskArm("Desk arm");
    await tab("Model");
    await expect($("#panel-view3d canvas")).toBeDisplayed();
    await key("Start").click();
    await results();
    const words = await more("Arm hits Lid");
    await expect(words).toHaveText(expect.stringContaining("Arm hits Lid after "));
    await expect(words).toHaveText(expect.stringContaining("when Shoulder is at "));
    await browser.keys("Escape");
    await says("Result saved as version 1,", 60_000);
  });

  it("finds a fix, and the next run is clean", async function () {
    this.timeout(400_000);
    await $('button[aria-label="Find a fix: Arm and Lid"]').click();
    const change = 'Apply and run again: Change "Height above the base" of Lid from ';
    const apply = $(`button[aria-label^='${change}']`);
    await apply.waitForExist({ timeout: 240_000, timeoutMsg: "no higher lid was found" });
    const [, was, is] = /from ([\d.]+) mm to ([\d.]+) mm\.$/.exec(await apply.getAttribute("aria-label"));
    expect(Number(is)).toBeGreaterThan(Number(was));
    height = Number(is);
    await apply.click();
    await expect($('[aria-label="Applied change"]')).toHaveText(
      expect.stringContaining("The new run found no contact between the two."),
      { wait: 90_000 },
    );
    await says("Result saved as version 2,", 30_000);
  });

  it("makes another copy the next time, and leaves the changed one alone", async () => {
    const changed = onDisk(join(home(), "Desk arm"), "cad/Lid/source.json");
    expect(JSON.parse(changed).sizes).toEqual({ height });
    await closeProject();
    await deskArm("Desk arm 2");
    expect(readdirSync(home()).sort()).toEqual(["Desk arm", "Desk arm 2", "Robot arm", "Robot arm 2"]);
    expect(onDisk(join(home(), "Desk arm"), "cad/Lid/source.json")).toBe(changed);
    expect(JSON.parse(onDisk(join(home(), "Desk arm 2"), "cad/Lid/source.json")).sizes).toBeUndefined();
  });
});
