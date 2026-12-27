import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { type Core, fakeCore } from "./fake-core";
import { tab } from "./panel";

// Test data: an invented shop and prices.
const list = JSON.stringify({
  format: 1,
  kind: "personal",
  units: 1,
  items: [
    {
      name: "Test screw",
      each: 4,
      offers: [
        {
          seller: "Example shop",
          url: "https://shop.example/screws",
          currency: "GBP",
          price: 3.5,
          pack: 10,
          seen: "2026-12-27",
        },
      ],
    },
  ],
});

async function open(page: Page, core: Core) {
  await fakeCore(page, { example: true, ...core });
  await page.goto("/");
  await expect(page.locator("#status")).toContainText("is ready.");
  await page.getByLabel("Name").fill("Desk arm");
  await page.getByLabel("Folder for the new project", { exact: true }).fill("/work/desk-arm");
  await page.getByRole("button", { name: "Create", exact: true }).press("Enter");
  await expect(page.getByRole("tab", { name: "Brief" })).toBeVisible();
  await tab(page, "Parts");
}

test("with no list there is no total, and there is a request to copy", async ({ page }) => {
  await open(page, {});
  await expect(page.getByText("No buying list yet, so there is no total.")).toBeVisible();
  await page.getByLabel("A product to sell").check();
  await page.getByLabel("How many to make").fill("100");
  await page.getByText("Read the request").click();
  await expect(page.locator("pre")).toContainText("Products to make: 100.");
  await expect(page.locator("pre")).toContainText("price breaks");
});

test("a list is added up, and parts with no price are named", async ({ page }) => {
  await open(page, { buying: list });
  const panel = page.getByRole("region", { name: "Parts" });
  await expect(panel.getByText("At least £3.50")).toBeVisible();
  await expect(panel.getByText(/Not in the total, with no price:/)).toBeVisible();
  await expect(panel.getByText("https://shop.example/screws")).toBeVisible();
  const found = await new AxeBuilder({ page }).include("#panel-parts").analyze();
  expect(found.violations).toEqual([]);
});

test("a file that is not a buying list is said, not shown", async ({ page }) => {
  await open(page, { buying: "{" });
  await expect(page.getByText("buying.json could not be used. It is not valid JSON.")).toBeVisible();
});
