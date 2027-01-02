import { expect, type Page, type Route, test } from "@playwright/test";
import { deskArm } from "./desk-arm";
import { fakeCore } from "./fake-core";

// Every grey shape that carries words or is marked `data-fit` has to lie where the view then puts
// those words or that box. A view whose layout changes without its skeleton fails here.
const VIEWS =
  /assets\/(PartsPanel|WiringPanel|BuildGuide|Brand|TestLab|MaterialsPanel|View3d|RunPanel|Connections|Team|InGit|Storage|YourSkills|SessionPanel)-[^/]*\.js$/;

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

/** The grey shapes that lie further than 1px from anything that is really there. */
const astray = (grey: Awaited<ReturnType<typeof bones>>, boxes: Box[]) =>
  grey.flatMap(({ what, box }) => {
    const miss = (b: Box) => Math.max(...box.map((v, i) => Math.abs(v - (b[i] ?? 0))));
    const near = boxes.reduce((a, b) => (miss(b) < miss(a) ? b : a), [0, 0, 0, 0] as Box);
    return miss(near) > 1 ? [`${what}: ${box.map(Math.round)} nearest ${near.map(Math.round)}`] : [];
  });

const start = async (page: Page) => {
  await page.goto("/");
  await expect(page.locator("#status")).toContainText("is ready.");
  await page.getByText("Name and folder").click();
  await page.getByLabel("Name").fill("Desk arm");
  await page.getByLabel("Folder for the new project", { exact: true }).fill("/work/desk-arm");
  await page.getByRole("button", { name: "Send message" }).press("Enter");
  await expect(page.getByRole("tab", { name: "Brief" })).toBeVisible();
};

const real = (page: Page) =>
  page.evaluate(() => {
    const boxes: Box[] = [];
    const add = (r: DOMRect) => {
      if (!r.width) return;
      boxes.push([r.x, r.y, r.width, r.height]);
      // A kept shape ends where the window does.
      if (r.bottom > innerHeight) boxes.push([r.x, r.y, r.width, innerHeight - r.y]);
    };
    const range = document.createRange();
    for (const e of document.body.querySelectorAll("*")) {
      add(e.getBoundingClientRect());
      range.selectNodeContents(e);
      add(range.getBoundingClientRect());
      for (const n of e.childNodes)
        if (n.nodeType === 3) {
          range.selectNodeContents(n);
          add(range.getBoundingClientRect());
          // A paragraph is kept line by line.
          for (const line of range.getClientRects()) add(line);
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
    await start(page);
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

    expect(astray(grey, await real(page))).toEqual([]);
  });
}

// Views that hold what no skeleton can know are drawn as they were last time. The first visit
// keeps the shape, and the next start of the app draws it while the view's code is on its way.
const settings = (section: string) => async (page: Page) => {
  await page.getByRole("button", { name: "Settings" }).click();
  await page.getByRole("tab", { name: section, exact: true }).click();
};
const step = (id: string, title: string) => ({
  id,
  step: { title, instruction: "Put the arm on the base and turn it until it clicks, then add both screws." },
  revision: id,
  cautions: [],
  done: false,
  changed: false,
  note: "",
});
const look = {
  format: 1,
  name: "Pebble",
  tagline: "Small keys, big habits",
  shape: "circle",
  letters: "",
  ink: "#14342b",
  paper: "#f3efe4",
  accent: "#d9822b",
  type_style: "serif",
  idea: "A worn stone that sits in the hand.",
  mark: [{ d: "M10 10 L90 10 Q90 90 50 90 Z", tone: "ink" }],
  gap_mm: 10,
  card_um: 500,
};
const remembered: { name: string; open: (page: Page) => Promise<void>; fill?: (page: Page) => Promise<void> }[] = [
  {
    name: "Brand with a look chosen",
    open: async (page) => page.getByRole("tab", { name: "Brand", exact: true }).click(),
    fill: async (page) => {
      await page.evaluate((look) => {
        (window as unknown as { fake: { looks: unknown[] } }).fake.looks = [{ name: "1-pebble", file: look }];
      }, look);
      await page.getByRole("button", { name: "Use this look" }).click();
      await expect(page.getByRole("img", { name: /^Logo of / })).toBeVisible();
    },
  },
  {
    name: "Assembly with steps",
    open: async (page: Page) => {
      await page.getByRole("tab", { name: "Build", exact: true }).click();
      await page.getByRole("tab", { name: "Assembly", exact: true }).click();
    },
  },
  { name: "AI settings", open: settings("AI connections") },
  { name: "Storage settings", open: settings("Engines and storage") },
  { name: "Skills settings", open: settings("Your skills") },
  { name: "History settings", open: settings("Project history") },
];

for (const view of remembered) {
  test(`${view.name} is drawn from what it held last`, async ({ page }, info) => {
    const held: Route[] = [];
    let holding = false;
    await page.route(VIEWS, (route) => void (holding ? held.push(route) : route.continue()));
    await fakeCore(page, { example: true, extra: deskArm(), events: "live" });
    const engine = (id: string, name: string) => ({
      id,
      name,
      version: "1.2.3",
      licence: "Apache-2.0",
      programs: [{ name, version: "1.2.3", sha256: "a" }],
      hosts: ["registry.npmjs.org"],
      source: `https://example.org/${id}`,
      downloadBytes: 173_000_000,
      installedBytes: 496_000_000,
      state: "ready",
      receivedBytes: 0,
      leftoverBytes: 0,
    });
    await page.addInitScript((given) => Object.assign(window, given), {
      openformSteps: { steps: [step("01", "Base"), step("02", "Arm")], gaps: [] },
      openformEngines: { list: [engine("node", "Node"), engine("codex", "Codex")], done: [] },
      openformAgent: {},
    });
    await start(page);
    await view.open(page);
    await view.fill?.(page);
    await expect(page.locator('[aria-label="Loading"]')).toHaveCount(0);
    // It comes to rest, and then its shape is kept.
    await page.waitForTimeout(2000);
    const boxes = await real(page);
    await info.attach("loaded", { body: await page.screenshot(), contentType: "image/png" });

    holding = true;
    await start(page);
    await view.open(page);
    await expect(page.locator('[data-fit="kept"]').first()).toBeVisible();
    const grey = await bones(page);
    await info.attach("skeleton", { body: await page.screenshot(), contentType: "image/png" });
    expect(
      astray(
        grey.filter((g) => g.what === "kept"),
        boxes,
      ),
    ).toEqual([]);
  });
}
