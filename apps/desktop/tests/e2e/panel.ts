import { expect, type Page } from "@playwright/test";

/** The tab that a view is under, when it is not a tab of its own. */
const UNDER: Record<string, string> = { Model: "3D model", Materials: "3D model", Parts: "Build", Buy: "Build" };

/** Shows a view the way a person would, and waits until it is the one in use. */
export const tab = async (page: Page, name: string) => {
  const path = name === "Wiring" ? ["Circuit"] : UNDER[name] ? [UNDER[name], name] : [name];
  for (const next of path) {
    const chosen = page.getByRole("tab", { name: next, exact: true });
    await chosen.click();
    // A test that went on at once could be overtaken by a late switch.
    await expect(chosen).toHaveAttribute("aria-selected", "true");
  }
  if (name === "Model") await openModel(page);
};

/** Opens what the run found, and the list of pieces, which both start closed. The run first: opening it closes
 * the list. */
export const openModel = async (page: Page) => {
  // The panel of a run not yet set up has no button under the model while it is open.
  const close = page.locator("#panel-run").getByRole("button", { name: "Close the run" });
  const run = page.locator("#panel-run").getByRole("button", { name: /^(Results|Set up a run|\d+ problems?)$/ });
  await expect(run.or(close).first()).toBeVisible();
  // A picked piece stays picked: opening the run would put it down.
  const picked = await page.getByRole("region", { name: /^Picked: / }).count();
  if (!picked && (await run.isVisible()) && (await run.getAttribute("aria-expanded")) === "false") await run.click();
  await openPieces(page);
};

export const openPieces = async (page: Page) => {
  const button = page.getByRole("button", { name: /^Pieces \d+$/ });
  await expect(button).toBeVisible();
  if ((await button.getAttribute("aria-expanded")) === "false") await button.click();
};

/** Opens the run's settings, where the length of a step is chosen. */
export const runSettings = async (page: Page) => {
  const button = page.getByRole("button", { name: "Run settings" });
  if ((await button.getAttribute("aria-expanded")) === "false") await button.click();
};

/** Opens the notifications, where what openform has to tell is listed. */
export const notifications = (page: Page) => page.getByRole("button", { name: "Notifications", exact: true }).click();
