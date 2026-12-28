// The Brand tab: nothing until asked, then a logo, a box and a label.
import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { fakeCore, sent } from "./fake-core";
import { tab } from "./panel";

test("branding is added at a press, changed and saved", async ({ page }) => {
  await fakeCore(page);
  await page.goto("/");
  await expect(page.locator("#status")).toContainText("is ready.");
  await page.getByText("Name and folder").click();
  await page.getByLabel("Name").fill("Desk arm");
  await page.getByLabel("Folder for the new project", { exact: true }).fill("/work/desk-arm");
  await page.getByRole("button", { name: "Send message" }).press("Enter");
  await expect(page.getByRole("tab", { name: "Brief" })).toBeVisible();
  await tab(page, "Brand");

  await page.getByRole("button", { name: "Add branding" }).click();
  await expect(page.getByRole("img", { name: /^Logo of / })).toBeVisible();
  await expect(page.getByRole("img", { name: "The label" })).toBeVisible();

  await page.getByText("Change", { exact: true }).click();
  await page.getByLabel("Line under the name").fill("Lifts its flag when you press");
  await page.getByRole("button", { name: "Circle" }).click();
  await page.getByRole("button", { name: "Save" }).click();
  await expect.poll(async () => (await sent(page, "save_brand")).length).toBe(2);
  const last = (await sent(page, "save_brand")).at(-1);
  expect(last).toMatchObject({ args: { file: { shape: "circle", tagline: "Lifts its flag when you press" } } });

  const { violations } = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"])
    .analyze();
  expect(violations).toEqual([]);
});
