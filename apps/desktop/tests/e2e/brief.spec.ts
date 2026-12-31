import { readFileSync } from "node:fs";
import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { deskArm } from "./desk-arm";
import { fakeCore } from "./fake-core";

const dossier = JSON.parse(
  readFileSync(new URL("../../../../crates/core/src/example/desk-arm/dossier.json", import.meta.url), "utf8"),
);

async function openBrief(page: Page, written: typeof dossier) {
  await fakeCore(page, { example: true, extra: { ...deskArm(), dossier: written } });
  await page.goto("/");
  await page.getByText("Name and folder").click();
  await page.getByLabel("Name").fill("Desk arm");
  await page.getByLabel("Folder for the new project", { exact: true }).fill("/work/desk-arm");
  await page.getByRole("button", { name: "Send message" }).press("Enter");
  await page.getByRole("tab", { name: "Brief" }).click();
}

test("a brief that was written up shows its sketches as ideas, and how far each area is", async ({ page }) => {
  await openBrief(page, dossier);
  const brief = page.locator("#panel-brief");

  await expect(brief.getByRole("heading", { name: dossier.tagline })).toBeVisible();
  await expect(brief.getByText("An idea, not the design, and not to scale.")).toBeVisible();
  await brief.getByRole("button", { name: "Puck" }).click();
  await expect(brief.getByText(dossier.concepts[1].idea)).toBeVisible();
  // The project's own shapes, lit, above the ideas.
  // Drawn in software on a busy runner, this takes longer than the usual wait.
  const picture = brief.getByRole("img", { name: /rendered from the shapes of its parts/ });
  await expect(picture).toBeVisible({ timeout: 20_000 });
  // Software names no part, so nothing of it is designed.
  await expect(brief.locator("summary", { hasText: "Software" })).toContainText("Not designed");
  await expect((await new AxeBuilder({ page }).include("#panel-brief").analyze()).violations).toEqual([]);
});

test("a requirement opens what it is about", async ({ page }) => {
  await openBrief(page, dossier);
  const limits = page.getByRole("region", { name: "Limits" });
  await limits.getByRole("button", { name: "Circuit" }).click();
  await expect(page.getByRole("tab", { name: "Circuit" })).toHaveAttribute("aria-selected", "true");
});

test("a sketch with a script, a link or an outside address in it does nothing", async ({ page }) => {
  const outside = "https://outside.example";
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 30" onload="window.top.ran = 'onload'">
<style>@import url(${outside}/a.css); rect { fill: url(${outside}/b.svg#p) }</style>
<script>window.top.ran = "script"; fetch("${outside}/c")</script>
<image href="${outside}/d.png" width="10" height="10"/>
<foreignObject width="10" height="10"><img xmlns="http://www.w3.org/1999/xhtml" src="${outside}/e.png" onerror="window.top.ran = 'onerror'"/></foreignObject>
<a href="${outside}/f"><rect width="40" height="30"/></a>
</svg>`;
  const asked: string[] = [];
  page.on("request", (request) => {
    if (request.url().startsWith(outside)) asked.push(request.url());
  });
  await openBrief(page, { ...dossier, concepts: [{ name: "Bad", idea: "Tries things.", sketch: svg }] });
  const picture = page.locator("#panel-brief").getByRole("img", { name: "Concept sketch: Bad" });
  // It is drawn, so what follows says something.
  await expect.poll(() => picture.evaluate((e) => (e as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
  await picture.click();
  await page.waitForTimeout(500);
  expect(asked).toEqual([]);
  expect(await page.evaluate(() => (window as { ran?: string }).ran)).toBeUndefined();
  await expect(page).not.toHaveURL(/outside/);
  await expect(page.locator("#panel-brief script, #panel-brief a, #panel-brief foreignObject")).toHaveCount(0);
});

test("what was decided is kept in a file, shown in the brief and changed as any file", async ({ page }) => {
  await openBrief(page, dossier);
  const decisions = page.locator("#panel-brief").getByRole("region", { name: "Decisions" });

  await decisions.getByRole("button", { name: "Write one down" }).click();
  await expect(page.locator("#panel-files")).toContainText("decisions.md");
  await page.getByRole("tab", { name: "Brief" }).click();
  await expect(decisions.getByRole("button", { name: "Change" })).toBeVisible();
  // What an agent adds shows without anything being pressed.
  await page.evaluate(() => {
    // biome-ignore lint/suspicious/noExplicitAny: the folder the fake core reads.
    (window as any).openformDisk["decisions.md"] = "# Decisions\n\n- USB-C, as it is on every desk.\n";
  });
  await expect(decisions.getByText("USB-C, as it is on every desk.")).toBeVisible();
  await expect((await new AxeBuilder({ page }).include("#panel-brief").analyze()).violations).toEqual([]);
});

test("a source is added to a requirement with the day it was looked at, opened and taken out", async ({ page }) => {
  await openBrief(page, dossier);
  const requirements = page.getByRole("region", { name: "Requirements" });
  await requirements.getByRole("button", { name: "Add source" }).first().click();
  const form = requirements.getByRole("form", { name: "Add a source" });
  await form.getByLabel("Link").fill("http://plain.example");
  await form.getByRole("button", { name: "Add" }).click();
  await expect(form.getByRole("alert")).toContainText("starts with https://");
  await form.getByLabel("Link").fill("https://docs.example/servo");
  await form.getByLabel("What it is (optional)").fill("Servo datasheet");
  await form.getByRole("button", { name: "Add" }).click();
  await expect(requirements.getByText(/Servo datasheet, docs\.example, seen \d{4}-\d\d-\d\d/)).toBeVisible();
  expect((await new AxeBuilder({ page }).include("#panel-requirements").analyze()).violations).toEqual([]);
  await requirements.getByRole("button", { name: "Take out the source Servo datasheet" }).click();
  await expect(requirements.getByText("Servo datasheet,")).toHaveCount(0);
});

test("a source whose address is broken is shown as it is stored, and can be taken out", async ({ page }) => {
  const sources = [{ url: "https://[bad", title: "Typed by hand", seen: "2026-12-29" }];
  const requirements = [{ id: "r1", text: "Lifts 200 g", priority: "must", sources }];
  await fakeCore(page, {
    example: true,
    extra: deskArm(),
    change: (project) => ({ ...project, requirements: requirements as typeof project.requirements }),
  });
  await page.goto("/");
  await page.getByText("Name and folder").click();
  await page.getByLabel("Name").fill("Desk arm");
  await page.getByLabel("Folder for the new project", { exact: true }).fill("/work/desk-arm");
  await page.getByRole("button", { name: "Send message" }).press("Enter");
  await page.getByRole("tab", { name: "Brief" }).click();
  await expect(page.getByText("Typed by hand, https://[bad, seen 2026-12-29")).toBeVisible();
  await page.getByRole("button", { name: "Take out the source Typed by hand" }).click();
  await expect(page.getByText("Typed by hand,")).toHaveCount(0);
});
