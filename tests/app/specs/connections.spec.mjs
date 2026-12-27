// The AI connections screen against the real core, with the fake agent as the
// user's OpenCode. A check asks openform's own question on that screen.
import { button, createProject } from "../page.mjs";

const card = (name) => $(`li[aria-label="${name}"]`);

describe("AI connections in the app", () => {
  it("chooses no payer, and checks a program after openform's own question", async () => {
    await createProject("Set up");
    await $('[aria-label="Settings"]').click();
    await expect(card("Codex")).toExist();
    await expect($('input[type="radio"]:checked')).not.toExist();
    await $('[aria-label="Check: OpenCode"]').click();
    await expect($('//h2[starts-with(., "openform asks") and contains(., "OpenCode")]')).toExist();
    // A new question takes a yes only after a moment.
    await button("Allow once").waitForEnabled();
    await button("Allow once").click();
    await expect(card("OpenCode")).toHaveText(expect.stringContaining("Ready"));
  });
});
