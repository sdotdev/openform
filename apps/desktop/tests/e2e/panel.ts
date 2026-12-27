import type { Page } from "@playwright/test";

const STAGE: Record<string, string> = {
  Brief: "Plan",
  Requirements: "Plan",
  Tasks: "Agents",
  Parts: "Build",
  Materials: "Build",
  "3D": "Build",
  Run: "Test",
  "Ask an agent": "Agents",
  Agents: "Agents",
};

export const stage = (page: Page, name: string) =>
  // The Agents key also says when a question waits.
  page
    .getByRole("navigation", { name: "Stages" })
    .getByRole("button", { name: new RegExp(`^${name}`) })
    .click();

/** Shows a panel the way a person would: its stage first, if its tab is not there. */
export async function tab(page: Page, name: string) {
  const found = page.getByRole("tab", { name, exact: true });
  if (!(await found.isVisible())) await stage(page, STAGE[name] ?? name);
  await found.click();
}
