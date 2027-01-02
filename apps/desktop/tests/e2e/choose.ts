import type { Locator } from "@playwright/test";

/** `selectOption` for openform's dropdown, by an option's value or its words. */
export async function choose(select: Locator, option: string | { label?: string; value?: string }) {
  const { label, value } = typeof option === "string" ? { label: option, value: option } : option;
  await select.click();
  const list = select.page().getByRole("listbox");
  let item: Locator | undefined;
  if (value !== undefined) item = list.locator(`[role="option"][data-value="${value}"]`);
  if (label !== undefined) {
    const words = list.getByRole("option", { name: label, exact: true });
    item = item ? item.or(words).first() : words;
  }
  await item?.click();
  await list.waitFor({ state: "hidden" });
}
