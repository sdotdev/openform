import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { fakeCore } from "./fake-core";

for (const theme of ["Dark", "Light"]) {
  test(`every component shows in the ${theme.toLowerCase()} theme, within the content policy`, async ({ page }) => {
    const refused: string[] = [];
    page.on("console", (m) => {
      if (m.type() === "error") refused.push(m.text());
    });
    await fakeCore(page, {});
    await page.goto("/#ui");
    await page.getByRole("button", { name: theme, exact: true }).click();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Components, with examples");
    await expect(page.getByRole("region", { name: "Chat" }).getByText("An example request.")).toBeVisible();
    // Entrances fade in, and a faded word would fail the contrast check.
    await page.waitForTimeout(1500);
    const { violations } = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"])
      .analyze();
    expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join(", ")}`)).toEqual([]);
    expect(refused).toEqual([]);
  });
}
