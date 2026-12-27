import { expect, type Page } from "@playwright/test";

/** Shows a panel the way a person would, and waits until it is the one in use. */
export const tab = async (page: Page, name: string) => {
  const chosen = page.getByRole("tab", { name, exact: true });
  await chosen.click();
  // The dock makes it active a few milliseconds after the click. A test that
  // went on at once could be overtaken by that late switch.
  await expect(chosen).toHaveAttribute("aria-selected", "true");
};
