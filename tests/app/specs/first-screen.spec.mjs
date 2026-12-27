// Proves the setup: the real window opens and shows what the core answered.
// Package 1.5b adds the tests that drive the app with the fake agent.
describe("the first screen", () => {
  it("shows the core's answer", async () => {
    await expect($("#status")).toHaveText(expect.stringContaining("is ready."));
  });
});
