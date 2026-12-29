// "@" on the first screen: a recent project, with words for its chat's box.
import { expect, test } from "@playwright/test";
import { fakeCore, sent } from "./fake-core";

test("@ and a recent project opens it, with the rest of the words in its chat box", async ({ page }) => {
  await fakeCore(page);
  // A core that starts agents, so that there is a box to type in.
  await page.addInitScript(() => Object.assign(window, { openformAgent: {} }));
  await page.addInitScript(() =>
    localStorage.setItem("openform.recent", JSON.stringify([{ folder: "/work/desk-arm", name: "Desk arm" }])),
  );
  await page.goto("/");
  const box = page.locator("#idea");
  await box.fill("@Desk");
  // The menu of what "@" can name.
  await box.press("Enter");
  await expect(box).toHaveValue("@Desk arm ");
  await box.pressSequentially("make the lid higher");
  await expect(page.getByText("Opens Desk arm")).toBeVisible();
  await box.press("Enter");
  await expect(page.locator("#prompt")).toHaveValue("make the lid higher");
  expect(await sent(page, "create_project")).toHaveLength(0);
});
