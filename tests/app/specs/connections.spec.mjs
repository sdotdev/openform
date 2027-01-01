// The AI connections screen against the real core, with the fake agent as the
// user's OpenCode. A check asks openform's own question on that screen.
import { join } from "node:path";
import { button, createProject } from "../page.mjs";
import { projects } from "../running.mjs";

const card = (name) => $(`li[aria-label="${name}"]`);
// The row's own summary. What a program needs and costs has one too, inside it.
const row = (name) => $(`li[aria-label="${name}"] > details > summary`);

describe("AI connections in the app", () => {
  it("chooses no payer, and checks a program after openform's own question", async () => {
    await createProject("Set up");
    await $('[aria-label="Settings"]').click();
    await expect(card("Codex")).toExist();
    // Each program is one line until it is opened.
    await row("Codex").click();
    await row("OpenCode").click();
    await expect($('input[type="radio"]:checked')).not.toExist();
    await $('[aria-label="Connect: OpenCode"]').click();
    await expect($('//h2[starts-with(., "openform asks") and contains(., "OpenCode")]')).toExist();
    // A new question takes a yes only after a moment.
    await button("Allow once").waitForEnabled();
    await button("Allow once").click();
    await expect(card("OpenCode")).toHaveText(expect.stringContaining("Ready"));
  });

  it("adds a program that openform does not know, starts it after its question, and removes it", async () => {
    await $("summary=Add another AI: Cursor, Copilot, Qwen and more").click();
    // The tests have no internet, and that is said.
    await button("Open the public list").click();
    await expect($('[role="alert"]*=could not fetch the list')).toExist();

    const fake = join(projects(), "..", "bin", process.platform === "win32" ? "opencode.exe" : "opencode");
    // The name says so, whatever it is.
    const added = "My Agent (added by you)";
    await $("#agent-name").setValue("My Agent");
    await $("#agent-path").setValue(fake);
    await $("#agent-args").setValue("acp");
    await button("Read about it").click();
    const about = $('[aria-label="About My Agent"]');
    await expect(about).toHaveText(expect.stringContaining("anything your account can"));
    await expect(card(added)).not.toExist();
    await button("Add My Agent").click();
    await expect(card(added)).toExist();
    await row(added).click();
    await $(`[aria-label="Connect: ${added}"]`).click();
    await expect($('//h2[starts-with(., "openform asks") and contains(., "My Agent")]')).toExist();
    await button("Allow once").waitForEnabled();
    await button("Allow once").click();
    await expect(card(added)).toHaveText(expect.stringContaining("Ready"));
    await card(added).$("summary*=More").click();
    await $(`[aria-label="Remove: ${added}"]`).click();
    await expect(card(added)).not.toExist();
  });
});
