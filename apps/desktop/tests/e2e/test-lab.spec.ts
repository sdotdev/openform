// The Tests tab: a saved run shows its command, version, time and log.
import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { fakeCore } from "./fake-core";
import { tab } from "./panel";

test("every result shows its command, version, time and log", async ({ page }) => {
  await fakeCore(page, {
    events: [
      {
        event_id: "check-1",
        sequence: 1,
        timestamp: "2026-12-29T06:00:00Z",
        kind: "test.recorded",
        payload: {
          name: "The program's tests pass",
          passed: false,
          evidence: "1 of 4 tests failed",
          command: "npm test",
          version: "0123456789abcdef",
          tested: [],
        },
      } as never,
    ],
  });
  await page.goto("/");
  await expect(page.locator("#status")).toContainText("is ready.");
  await page.getByText("Name and folder").click();
  await page.getByLabel("Name").fill("Desk arm");
  await page.getByLabel("Folder for the new project", { exact: true }).fill("/work/desk-arm");
  await page.getByRole("button", { name: "Send message" }).press("Enter");
  await expect(page.getByRole("tab", { name: "Brief" })).toBeVisible();
  await tab(page, "Tests");

  const result = page.getByRole("list", { name: "Test results" }).getByRole("listitem").first();
  await expect(result.locator("time")).toBeVisible();
  await result.getByText("Details").click();
  await expect(result.getByText("Command", { exact: true })).toBeVisible();
  await expect(result.getByText("Version", { exact: true })).toBeVisible();
  await expect(result.getByLabel("Log")).not.toContainText("Reading the log");
  expect((await new AxeBuilder({ page }).include("#panel-tests").analyze()).violations).toEqual([]);
  await page.screenshot({ path: process.env.SHOT ?? "test-results/test-lab.png" });
});
