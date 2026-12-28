import { expect, type Page } from "@playwright/test";

/**
 * A session starts with the first request. This starts one and takes the words
 * back before the program is ready, so that a test sends what it means to send.
 */
export async function start(page: Page) {
  const box = page.getByRole("textbox", { name: "Request" });
  await box.fill("Hello");
  // Send is off until the AIs that can be used have been read, and `press` does not wait for that.
  const send = page.getByRole("button", { name: "Send" });
  await expect(send).toBeEnabled();
  await send.press("Enter");
  await expect(page.locator("#panel-session")).toContainText("Your request is sent as soon as the agent is ready.");
  await box.fill("");
}
