// Code and files: the project's folder, and the file that is open beside it.
import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { fakeCore } from "./fake-core";
import { tab } from "./panel";

test("the folder is listed, a file is read, and what is held back says why", async ({ page }) => {
  await fakeCore(page, { example: true });
  await page.goto("/");
  await expect(page.locator("#status")).toContainText("is ready.");
  await page.getByText("Name and folder").click();
  await page.getByLabel("Name").fill("Desk arm");
  await page.getByLabel("Folder for the new project", { exact: true }).fill("/work/desk-arm");
  await page.getByRole("button", { name: "Send message" }).press("Enter");
  await tab(page, "Code and files");

  const files = page.getByRole("navigation", { name: "Project files" });
  const open = page.getByRole("region", { name: "Open file" });
  // The program is open at once, in its folder. openform's record folders are folded away.
  await expect(open.getByRole("heading")).toHaveText("firmware/arm.ino");
  await expect(files.getByRole("button", { name: "firmware" })).toHaveAttribute("aria-expanded", "true");
  await expect(files.getByRole("button", { name: "parts" })).toHaveCount(0);
  await files.getByRole("button", { name: "Show record folders" }).click();
  await expect(files.getByRole("button", { name: "parts" })).toBeVisible();

  // Prose wraps. A character that could hide text is shown as its code.
  await files.getByRole("button", { name: "README.md" }).click();
  await expect(open).toContainText("Holds a lamp, and moves it.");
  await expect(open.locator("pre").first()).toHaveCSS("white-space", "pre-wrap");
  await expect(open).toContainText("[U+202E]");

  await files.getByRole("button", { name: "arm.ino" }).press("Enter");
  await expect(open).toContainText("#include <Servo.h>");
  // The code is coloured by kind of word, from openform's own colours.
  await expect(open.locator('pre [style*="--shiki-token-keyword"]').first()).toBeVisible();
  await files.getByRole("button", { name: "arm.hex" }).click();
  await expect(open).toContainText("This file is not text");

  await expect(files.getByRole("button", { name: /^\.git/ })).toHaveAttribute("aria-disabled", "true");
  await files.getByRole("button", { name: "arm.ino" }).click();
  await expect(open.locator('pre [style*="--shiki-token-keyword"]').first()).toBeVisible();
  for (const scheme of ["dark", "light"] as const) {
    await page.evaluate((dark) => document.documentElement.classList.toggle("dark", dark), scheme === "dark");
    // Colours move to the other theme over a moment.
    await page.waitForTimeout(400);
    const { violations } = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag22aa"]).analyze();
    expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join(", ")}`)).toEqual([]);
  }
});
