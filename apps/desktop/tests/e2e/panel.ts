import type { Page } from "@playwright/test";

/** Shows a panel the way a person would. */
export const tab = (page: Page, name: string) => page.getByRole("tab", { name, exact: true }).click();
