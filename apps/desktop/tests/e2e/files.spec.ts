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

test("a file is edited and saved, and a change made meanwhile is not written over", async ({ page }) => {
  // Among them would be a style that the page's rules did not let in.
  const problems: string[] = [];
  page.on("console", (m) => m.type() === "error" && problems.push(m.text()));
  page.on("pageerror", (e) => problems.push(e.message));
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
  // A file with characters that hide text is not typed into.
  await files.getByRole("button", { name: "README.md" }).click();
  await expect(open).toContainText("so it cannot be edited here");
  await expect(open.getByRole("button", { name: "Edit" })).toHaveCount(0);

  await files.getByRole("button", { name: "arm.ino" }).press("Enter");
  await open.getByRole("button", { name: "Edit" }).click();
  const text = open.getByRole("textbox", { name: "Text of firmware/arm.ino" });
  // The editor shows each line in a box of its own.
  const typed = () => text.evaluate((el) => [...el.querySelectorAll(".cm-line")].map((l) => l.textContent).join("\n"));
  const disk = () => page.evaluate(() => (window as unknown as { openformDisk: Record<string, string> }).openformDisk);
  await text.press("Control+Home");
  await text.pressSequentially("// mine\n");
  await expect(open.getByRole("status")).toHaveText("Not saved yet. Press Save or Ctrl+S.");

  // Another file and another tab, and the typing is still there.
  await files.getByRole("button", { name: /^arm\.hex/ }).click();
  await expect(files.getByRole("button", { name: /arm\.ino ?, not saved/ })).toBeVisible();
  await tab(page, "Brief");
  await tab(page, "Code and files");
  await files.getByRole("button", { name: "firmware" }).press("Enter");
  await files.getByRole("button", { name: /arm\.ino ?, not saved/ }).click();
  await expect.poll(typed).toMatch(/^\/\/ mine\n#include/);
  // The words of the code are coloured while they are typed.
  await expect(text.locator(".cm-line span[class]").first()).toBeVisible();
  // Find is the editor's own, in openform's words.
  await text.press("Control+f");
  await expect(open.getByRole("button", { name: "Replace all" })).toBeVisible();
  await open.getByRole("textbox", { name: "Find" }).press("Escape");
  await text.press("Control+s");
  await expect(open.getByRole("status")).toHaveText("Saved");
  expect((await disk())["firmware/arm.ino"]).toMatch(/^\/\/ mine\n#include/);

  // With nothing typed, what another program writes is taken up.
  const theirs = (words: string | null) =>
    page.evaluate((words) => {
      (window as unknown as { openformDisk: Record<string, string | null> }).openformDisk["firmware/arm.ino"] = words;
    }, words);
  await theirs("int theirs;\n");
  await expect.poll(typed).toBe("int theirs;\n");

  // With something typed, both are kept until the user picks.
  await text.press("Control+End");
  await text.pressSequentially("int mine;");
  await theirs("int agents;\n");
  await expect(open.getByRole("alert")).toContainText("changed this file");
  await expect(open.getByRole("button", { name: "Save", exact: true })).toBeDisabled();
  await expect.poll(typed).toBe("int theirs;\nint mine;");
  await open.getByRole("button", { name: "Compare" }).click();
  await expect(open.getByRole("region", { name: "Differences" })).toContainText("- int agents;");
  for (const scheme of ["dark", "light"] as const) {
    await page.evaluate((dark) => document.documentElement.classList.toggle("dark", dark), scheme === "dark");
    await page.waitForTimeout(400);
    const { violations } = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag22aa"]).analyze();
    expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join(", ")}`)).toEqual([]);
  }
  await open.getByRole("button", { name: "Save mine over it" }).click();
  await expect(open.getByRole("status")).toHaveText("Saved");
  expect((await disk())["firmware/arm.ino"]).toBe("int theirs;\nint mine;");

  // One that was removed meanwhile is made again only when the user says so.
  await text.press("Control+End");
  await text.pressSequentially(" // kept");
  await theirs(null);
  await expect(open.getByRole("alert")).toContainText("was removed");
  await open.getByRole("button", { name: "Save it again" }).click();
  await expect(open.getByRole("status")).toHaveText("Saved");
  expect((await disk())["firmware/arm.ino"]).toBe("int theirs;\nint mine; // kept");

  // Undone while the save is on its way: the undo stays, as text that is not saved.
  await text.press("Control+End");
  await text.press("x");
  await page.evaluate(() => {
    const on = window as unknown as { openformSaving: Promise<void>; answer: () => void };
    on.openformSaving = new Promise((done) => {
      on.answer = done;
    });
  });
  await text.press("Control+s");
  await text.press("Backspace");
  await page.evaluate(() => (window as unknown as { answer: () => void }).answer());
  await expect(open.getByRole("status")).toHaveText("Not saved yet. Press Save or Ctrl+S.");
  await expect.poll(typed).toBe("int theirs;\nint mine; // kept");
  await text.press("Control+s");
  await expect(open.getByRole("status")).toHaveText("Saved");

  await text.pressSequentially(" // no");
  await open.getByRole("button", { name: "Discard changes" }).click();
  await expect(open).toContainText("int mine;");
  await expect(open).not.toContainText("// no");

  // Two kinds of line ending in one file: a save would change lines nobody touched.
  await theirs("one\r\ntwo\n");
  await expect(open).toContainText("mixes two kinds of line ending");
  await expect(open.getByRole("button", { name: "Edit" })).toHaveCount(0);
  expect(problems).toEqual([]);
});
