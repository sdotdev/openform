// The Brand tab: started in the chat, a look chosen from those the agents wrote,
// then changed and exported.
import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { fakeCore, sent } from "./fake-core";
import { tab } from "./panel";

test("branding is started in the chat, a look is chosen, changed and saved", async ({ page }) => {
  await fakeCore(page, { events: "live" });
  await page.addInitScript(() => Object.assign(window, { openformAgent: {} }));
  await page.goto("/");
  await expect(page.locator("#status")).toContainText("is ready.");
  await page.getByText("Name and folder").click();
  await page.getByLabel("Name").fill("Desk arm");
  await page.getByLabel("Folder for the new project", { exact: true }).fill("/work/desk-arm");
  await page.getByRole("button", { name: "Send message" }).press("Enter");
  await expect(page.getByRole("tab", { name: "Brief" })).toBeVisible();
  await tab(page, "Brand");

  await page.getByRole("button", { name: "Start branding" }).click();
  await expect(page.getByRole("textbox", { name: "Request for Desk arm" })).toHaveValue(/^Let's brand this product/);
  expect(await sent(page, "save_brand")).toEqual([]);

  // The agents write their looks, which show without anything being pressed.
  await page.evaluate(() => {
    const look = (name: string, ink: string) => ({
      format: 1,
      name,
      tagline: "Small keys, big habits",
      shape: "circle",
      letters: "",
      ink,
      paper: "#f3efe4",
      accent: "#d9822b",
      type_style: "serif",
      idea: "A worn stone that sits in the hand.",
      mark: [{ d: "M10 10 L90 10 Q90 90 50 90 Z", tone: "ink" }],
      gap_mm: 10,
      card_um: 500,
    });
    (window as unknown as { fake: { looks: unknown[] } }).fake.looks = [
      { name: "1-pebble", file: look("Pebble", "#14342b") },
      { name: "2-flag", file: look("Flag", "#7a1f1f") },
    ];
  });
  await page.getByRole("listitem", { name: "Flag" }).getByRole("button", { name: "Use this look" }).click();
  await expect(page.getByRole("img", { name: /^Logo of / })).toBeVisible();
  await page.getByRole("tab", { name: "Packaging" }).click();
  await expect(page.getByRole("img", { name: "The label" })).toBeVisible();

  await page.getByRole("button", { name: "Export files" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Saved in exports/brand." })).toBeVisible();
  const [written] = await sent(page, "save_result");
  // Nothing is drawn yet, so there is no box, as SVG or as PDF.
  const { files } = (written as { args: { result: { files: { path: string; content: { content: string } }[] } } }).args
    .result;
  expect(files.map((file) => file.path)).toEqual(
    [
      "logo.svg",
      "logo-with-name.svg",
      "logo-one-colour.svg",
      "logo-reversed.svg",
      "logo-stacked.svg",
      "pattern.svg",
      "business-card-front.svg",
      "business-card-back.svg",
      "sticker.svg",
      "hang-tag.svg",
      "social-post.svg",
      "label.svg",
      "brand-guide.md",
      "making.md",
      ...[16, 32, 180, 512, 1024].map((size) => `icon-${size}.png`),
    ].map((name) => `exports/brand/${name}`),
  );
  const big = Buffer.from(files.at(-1)?.content.content ?? "", "base64");
  expect([big.toString("latin1", 1, 4), big.readUInt32BE(16), big.readUInt32BE(20)]).toEqual(["PNG", 1024, 1024]);

  await page.getByRole("tab", { name: "Edit" }).click();
  await page.getByLabel("Line under the name").fill("Lifts its flag when you press");
  await page.getByRole("button", { name: "Replace the drawn mark with a shape" }).click();
  await page.getByRole("button", { name: "Square" }).click();
  await page.getByRole("button", { name: "Save" }).click();
  await expect.poll(async () => (await sent(page, "save_brand")).length).toBe(2);
  const last = (await sent(page, "save_brand")).at(-1);
  expect(last).toMatchObject({ args: { file: { shape: "square", tagline: "Lifts its flag when you press" } } });

  // Another program changes the file while something is typed: the words stay.
  await page.getByLabel("Line under the name").fill("Typed, not saved");
  await page.evaluate(() => {
    (window as unknown as { fake: { theirBrand?: string } }).fake.theirBrand = "Theirs";
    dispatchEvent(new Event("focus"));
  });
  await expect(page.getByText("The file changed in the folder.")).toBeVisible();
  await expect(page.getByLabel("Line under the name")).toHaveValue("Typed, not saved");
  await page.getByRole("button", { name: "Use the file's" }).click();
  await expect(page.getByLabel("Name", { exact: true })).toHaveValue("Theirs");

  const { violations } = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"])
    .analyze();
  expect(violations).toEqual([]);
});
