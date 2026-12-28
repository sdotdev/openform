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
};
