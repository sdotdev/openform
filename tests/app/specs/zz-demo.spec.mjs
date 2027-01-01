import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { key, openProject, ready, closeProject, tab } from "../page.mjs";
import { projectsFolder as home } from "../running.mjs";

const out = "/tmp/claude-0/-home-user/d56a6354-2d69-57c7-86a2-1f57b83acbfa/scratchpad/shots";
const shot = (name) => browser.saveScreenshot(join(out, `${name}.png`));
const hold = async (k, ms) => {
  await browser.performActions([{ type: "key", id: "k", actions: [{ type: "keyDown", value: k }] }]);
  await browser.pause(ms);
  await browser.performActions([{ type: "key", id: "k", actions: [{ type: "keyUp", value: k }] }]);
  await browser.pause(500);
};

async function open(which, name) {
  const done = await browser.execute(
    (parent, example) =>
      window.__TAURI_INTERNALS__
        .invoke("request", { request: { command_id: crypto.randomUUID(), command: "create_example", args: { parent, example } } })
        .then((r) => JSON.stringify(r).slice(0, 300), String),
    home(),
    which,
  );
  console.log(which, done);
  await openProject(join(home(), name));
  await tab("Model");
  await browser.pause(6000);
}

describe("demo", () => {
  before(async () => {
    mkdirSync(out, { recursive: true });
    await browser.setWindowSize(1440, 900);
    await ready();
  });
  it("robot arm", async function () {
    this.timeout(400_000);
    await open("robot-arm", "Robot arm");
    await browser.pause(8000);
    await shot("arm-1");
    for (const [k, ms] of [["a", 9000], ["w", 5000], ["\uE013", 5000], ["d", 12000], ["\uE012", 4000], ["\uE014", 5000]]) await hold(k, ms);
    await shot("arm-2");
    await hold(" ", 200);
    await browser.pause(25000);
    await shot("arm-pick");
    await key("Stop").click();
    await browser.pause(4000);
    await shot("arm-3-stopped");
  });
  it("cat", async function () {
    this.timeout(300_000);
    await closeProject();
    await open("waving-cat", "Waving cat");
    await browser.pause(10000);
    await shot("cat-1");
    // Turn round to the shoulder and the back.
    const canvas = await $("#panel-run").isExisting() ? await $("canvas") : await $("canvas");
    for (let n = 0; n < 2; n++) {
      await browser.performActions([{ type: "pointer", id: "m", parameters: { pointerType: "mouse" }, actions: [
        { type: "pointerMove", x: 1250, y: 300 }, { type: "pointerDown", button: 0 },
        { type: "pointerMove", x: 1080, y: 320, duration: 600 }, { type: "pointerUp", button: 0 } ] }]);
      await browser.pause(2000);
      await shot(`cat-turn-${n}`);
    }
  });
});
