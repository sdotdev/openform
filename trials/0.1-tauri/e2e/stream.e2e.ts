import { $, browser, expect } from "@wdio/globals";
import { mkdirSync } from "node:fs";

const count = async () => Number(await $("#received").getText());

describe("the trial app", () => {
  it("starts with a stopped stream", async () => {
    await expect($("h1")).toHaveText("Desk arm");
    await expect($("#status")).toHaveText("Stopped");
    await expect($("#received")).toHaveText("0");
  });

  it("streams events from Rust after a click", async () => {
    await $("#toggle").click();
    await expect($("#status")).toHaveText("Running");
    await browser.waitUntil(async () => (await count()) > 500, { timeoutMsg: "events never arrived" });
    await expect($("#angle")).toHaveText(/^\d+\.\d°$/);
    mkdirSync("results", { recursive: true });
    await browser.saveScreenshot(`results/e2e-${process.platform}.png`);
  });

  it("stops on a second click and loses nothing", async () => {
    await $("#toggle").click();
    await expect($("#status")).toHaveText("Stopped");
    const stopped = await count();
    await browser.pause(500);
    expect(await count()).toBe(stopped);
    await expect($("#faults")).toHaveText("0");
  });
});
