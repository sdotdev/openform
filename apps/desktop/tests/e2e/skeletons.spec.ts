import { expect, type Page, type Route, test } from "@playwright/test";
import { deskArm } from "./desk-arm";
import { fakeCore } from "./fake-core";

// Every grey shape that carries words or is marked `data-fit` has to lie where the view then puts
// those words or that box. A view whose layout changes without its skeleton fails here.
const VIEWS =
  /assets\/(PartsPanel|WiringPanel|BuildGuide|Brand|TestLab|MaterialsPanel|View3d|RunPanel|Connections)-[^/]*\.js$/;

const views = [
  { name: "Parts", tabs: ["Build", "Parts"] },
  { name: "Assembly", tabs: ["Build", "Assembly"] },
  { name: "Tests", tabs: ["Build", "Tests"] },
  { name: "Circuit", tabs: ["Circuit"] },
  { name: "Materials", tabs: ["3D model", "Materials"] },
  { name: "Model", tabs: ["3D model", "Model"] },
  { name: "Brand", tabs: ["Brand"] },
  { name: "Settings", tabs: [] },
];

type Box = [number, number, number, number];

const bones = (page: Page) =>
  page.evaluate(() =>
    [...document.querySelectorAll('[aria-label="Loading"] :is([data-t]:not([data-guess]), [data-fit])')]
      .filter((e) => e.getBoundingClientRect().width)
      .map((e) => {
        const r = e.getBoundingClientRect();
        return {
          what: e.getAttribute("data-t") ?? e.getAttribute("data-fit"),
          box: [r.x, r.y, r.width, r.height] as Box,
        };
      }),
  );

const real = (page: Page) =>
  page.evaluate(() => {
    const boxes: Box[] = [];
    const add = (r: DOMRect) => r.width && boxes.push([r.x, r.y, r.width, r.height]);
    const range = document.createRange();
    for (const e of document.body.querySelectorAll("*")) {
      add(e.getBoundingClientRect());
      range.selectNodeContents(e);
      add(range.getBoundingClientRect());
      for (const n of e.childNodes)
        if (n.nodeType === 3) {
          range.selectNodeContents(n);
          add(range.getBoundingClientRect());
        }
    }
    return boxes;
  });

for (const view of views) {
  test(`the skeleton of ${view.name} lies where the view lands`, async ({ page }, info) => {
    const held: Route[] = [];
    let released = false;
    await page.route(VIEWS, (route) => void (released ? route.continue() : held.push(route)));
    await fakeCore(page, { example: true, extra: deskArm() });
    await page.goto("/");
    await expect(page.locator("#status")).toContainText("is ready.");
    await page.getByText("Name and folder").click();
    await page.getByLabel("Name").fill("Desk arm");
    await page.getByLabel("Folder for the new project", { exact: true }).fill("/work/desk-arm");
    await page.getByRole("button", { name: "Send message" }).press("Enter");
    await expect(page.getByRole("tab", { name: "Brief" })).toBeVisible();
    for (const name of view.tabs) await page.getByRole("tab", { name, exact: true }).click();
    if (!view.tabs.length) await page.getByRole("button", { name: "Settings" }).click();

    await expect(page.locator('[aria-label="Loading"] [data-slot=skeleton]').first()).toBeVisible();
    const grey = await bones(page);
    await info.attach("skeleton", { body: await page.screenshot(), contentType: "image/png" });

    released = true;
    for (const route of held) await route.continue();
    await expect(page.locator('[aria-label="Loading"]')).toHaveCount(0);
    // Anything still settling in, such as an empty state fading up, comes to rest.
    await page.waitForTimeout(1000);
    // The joints are listed once the scene is built.
    if (view.name === "Model") await expect(page.getByText("Joints", { exact: true })).toBeVisible({ timeout: 15_000 });
    // What went wrong in this fixture is not something a skeleton can know of.
    await page.evaluate(() =>
      document.querySelectorAll("#panel-tests [role=alert]").forEach((e) => {
        e.remove();
      }),
    );
    await info.attach("loaded", { body: await page.screenshot(), contentType: "image/png" });

    const boxes = await real(page);
    const off = grey.flatMap(({ what, box }) => {
      const miss = (b: Box) => Math.max(...box.map((v, i) => Math.abs(v - (b[i] ?? 0))));
      const near = boxes.reduce((a, b) => (miss(b) < miss(a) ? b : a), [0, 0, 0, 0] as Box);
      return miss(near) > 1 ? [`${what}: ${box.map(Math.round)} nearest ${near.map(Math.round)}`] : [];
    });
    expect(off).toEqual([]);
  });
}
