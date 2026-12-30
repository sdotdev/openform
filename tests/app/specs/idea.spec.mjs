// S's own case: a sentence on the first screen, one press, and a product to look at.
// The agent is the fake one. Set SHOTS to a folder to keep pictures of each moment.
import { button, ready } from "../page.mjs";

const shot = (name) => (process.env.SHOTS ? browser.saveScreenshot(`${process.env.SHOTS}/${name}.png`) : undefined);
const panel = () => $("#panel-session");

describe("an idea sent from the first screen", () => {
  it("goes to one agent, and its parts are shown as they arrive", async function () {
    this.timeout(300_000);
    await ready();
    await $("#idea").waitForDisplayed();
    await $("#idea").setValue("Design a small desk lamp with a weighted base and a button. fake:design");
    await shot("1-home");
    await $('button[aria-label="Send message"]').waitForEnabled();
    await $('button[aria-label="Send message"]').click();
    await panel().waitForExist();
    await shot("2-sent");
    await browser.waitUntil(
      async () => {
        const allow = button("Allow once");
        if ((await allow.isExisting()) && (await allow.isEnabled())) await allow.click();
        return (await panel().getText()).includes("Changed in your project");
      },
      { timeout: 120_000, timeoutMsg: "The design was never added." },
    );
    await expect(panel()).not.toHaveText(expect.stringContaining("Agents share your request"));
    await expect($('//*[@role="tab"][normalize-space()="3D model"]')).toHaveAttribute("aria-selected", "true");
    await browser.pause(3000);
    await shot("3-built");
    await expect($('button[aria-label="Stop"]')).not.toBeExisting();
  });
});
