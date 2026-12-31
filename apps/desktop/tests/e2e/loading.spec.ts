// Opening a view must not flash "Loading…" first.
import { expect, type Page, test } from "@playwright/test";
import { fakeCore } from "./fake-core";
import { tab } from "./panel";

/** Keeps every "Loading…" text that is put on the page, however briefly. */
const watch = (page: Page) =>
  page.evaluate(() => {
    const seen: string[] = [];
    Object.assign(window, { seen });
    new MutationObserver((changes) => {
      for (const change of changes) {
        for (const node of change.addedNodes) {
          if (node.textContent?.includes("Loading")) seen.push(node.textContent);
        }
      }
    }).observe(document.body, { childList: true, subtree: true });
  });

const fetched = (page: Page) => page.evaluate(() => performance.getEntriesByType("resource").map((e) => e.name));

test("no view flashes a loading text when it is opened, or opened again", async ({ page }) => {
  await fakeCore(page, { example: true });
  // One piece with a shape, so that there is a fit to check.
  await page.addInitScript(() =>
    Object.assign(window, {
      openformSupply: { shapes: { arm: [{ solid: "box", half_mm: [60, 6, 8], at_mm: [60, 0, 0] }] } },
    }),
  );
  await page.goto("/");
  await expect(page.locator("#status")).toContainText("is ready.");
  await page.getByText("Name and folder").click();
  await page.getByLabel("Name").fill("Desk arm");
  await page.getByLabel("Folder for the new project", { exact: true }).fill("/work/desk-arm");
  await page.getByRole("button", { name: "Send message" }).press("Enter");
  await expect(page.getByRole("tab", { name: "Brief" })).toBeVisible();

  // The code of the views arrives while nothing else is going on.
  for (const chunk of [
    "MaterialsPanel-",
    "WiringPanel-",
    "Brand-",
    "View3d-",
    "FitPanel-",
    "PartsPanel-",
    "Team-",
    "BuildGuide-",
  ]) {
    await expect.poll(async () => (await fetched(page)).some((name) => name.includes(chunk)), chunk).toBe(true);
  }
  // Fetching the code starts no engine.
  expect((await fetched(page)).some((name) => /worker-|\.wasm/.test(name))).toBe(false);

  await watch(page);
  for (const name of ["Materials", "Circuit", "Brand", "3D model", "Parts", "Team", "Materials", "Brand"]) {
    await tab(page, name);
    // Longer than React held a fallback, so that one would have been seen.
    await page.waitForTimeout(400);
  }
  await tab(page, "Model");
  await page.getByRole("button", { name: "Check fit" }).click();
  await expect(page.getByRole("heading", { name: "How the pieces fit" })).toBeVisible();
  expect(await page.evaluate(() => (window as unknown as { seen: string[] }).seen)).toEqual([]);
});
