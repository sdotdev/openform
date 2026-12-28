import { readFileSync } from "node:fs";
import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { deskArm } from "./desk-arm";
import { fakeCore } from "./fake-core";

const dossier = JSON.parse(
  readFileSync(new URL("../../../../crates/core/src/example/desk-arm/dossier.json", import.meta.url), "utf8"),
);

test("a brief that was written up shows its sketches as ideas, and how far each area is", async ({ page }) => {
  await fakeCore(page, { example: true, extra: { ...deskArm(), dossier } });
  await page.goto("/");
  await page.getByText("Name and folder").click();
  await page.getByLabel("Name").fill("Desk arm");
  await page.getByLabel("Folder for the new project", { exact: true }).fill("/work/desk-arm");
  await page.getByRole("button", { name: "Send message" }).press("Enter");
  await page.getByRole("tab", { name: "Brief" }).click();
  const brief = page.locator("#panel-brief");

  await expect(brief.getByRole("heading", { name: dossier.tagline })).toBeVisible();
  await expect(brief.getByText("An idea, not the design, and not to scale.")).toBeVisible();
  await brief.getByRole("button", { name: "Puck" }).click();
  await expect(brief.getByText(dossier.concepts[1].idea)).toBeVisible();
  // The project's own shapes, lit, above the ideas.
  await expect(brief.getByRole("img", { name: /rendered from the shapes of its parts/ })).toBeVisible();
  // Software names no part, so nothing of it is designed.
  await expect(brief.locator("summary", { hasText: "Software" })).toContainText("Not designed");
  await expect((await new AxeBuilder({ page }).include("#panel-brief").analyze()).violations).toEqual([]);
});

test("a requirement opens what it is about", async ({ page }) => {
  await fakeCore(page, { example: true, extra: { ...deskArm(), dossier } });
  await page.goto("/");
  await page.getByText("Name and folder").click();
  await page.getByLabel("Name").fill("Desk arm");
  await page.getByLabel("Folder for the new project", { exact: true }).fill("/work/desk-arm");
  await page.getByRole("button", { name: "Send message" }).press("Enter");
  await page.getByRole("tab", { name: "Brief" }).click();
  const limits = page.getByRole("region", { name: "Limits" });
  await limits.getByRole("button", { name: "Circuit" }).click();
  await expect(page.getByRole("tab", { name: "Circuit" })).toHaveAttribute("aria-selected", "true");
});
