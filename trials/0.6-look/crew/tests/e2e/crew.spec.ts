import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

const views = ["map", "list", "parts", "characters"];
const open = async (page: Page, url: string) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  await page.goto(url);
  await page.waitForTimeout(1500);
  expect(errors).toEqual([]);
};

for (const theme of ["dark", "light"])
  for (const view of views)
    for (const at of view === "characters" ? ["working"] : ["working", "approval", "fixed"])
      test(`accessible: ${view}, ${theme}, ${at}`, async ({ page }) => {
        await open(page, `/?theme=${theme}&at=${at}&agent=mech#${view}`);
        const { violations } = await new AxeBuilder({ page: page as never }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
        expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => `${n.target} ${n.any[0]?.message ?? ""}`).join(" | ")}`)).toEqual([]);
      });

test("every control can be reached with Tab and shows focus", async ({ page }) => {
  for (const view of views) {
    await open(page, `/?at=clash#${view}`);
    const want = await page.evaluate(() => [...document.querySelectorAll<HTMLElement>("a[href], button:not(:disabled), input, [tabindex='0']")].filter((e) => e.tabIndex >= 0 && e.checkVisibility()).length);
    const seen = new Set<string>();
    for (let i = 0; i < want + 2; i++) {
      await page.keyboard.press("Tab");
      const f = await page.evaluate(() => {
        const e = document.activeElement as HTMLElement;
        if (e === document.body) return null;
        e.dataset.seen ??= String(Math.random());
        return { id: e.dataset.seen, outline: getComputedStyle(e).outlineStyle, name: e.getAttribute("aria-label") ?? e.textContent };
      });
      if (!f) continue;
      seen.add(f.id);
      expect(f.outline, `${view}: ${f.name}`).not.toBe("none");
    }
    expect(seen.size, view).toBe(want);
    await page.goto("about:blank");
  }
});

test("arrow keys walk the map and the details follow", async ({ page }) => {
  await open(page, "/?at=clash#map");
  await page.locator('[data-agent="lead"]').focus();
  await page.keyboard.press("ArrowLeft");
  await expect(page.locator('[data-agent="mech"]')).toBeFocused();
  await expect(page.getByRole("region", { name: "Mechanical details" })).toBeVisible();
  await page.keyboard.press("Home");
  await expect(page.locator('[data-agent="lead"]')).toBeFocused();
});

test("everyone has one unbroken line to whoever they report to", async ({ page }) => {
  for (const at of ["working", "approval", "fixed"]) {
    await open(page, `/?at=${at}#map`);
    const lines = await page.evaluate(() => {
      const words = [...document.querySelectorAll(".crew-node-name, .crew-node-doing")].map((e) => e.getBoundingClientRect());
      return [...document.querySelectorAll<SVGPathElement>('.crew-link:is([data-kind="report"], [data-kind="task"]) .react-flow__edge-path')].map((p) => {
        const [m, n] = [p.getScreenCTM()!, p.getTotalLength()];
        const hidden = Array.from({ length: 60 }, (_, i) => p.getPointAtLength((n * i) / 59).matrixTransform(m)).filter((q) => words.some((w) => q.x > w.left && q.x < w.right && q.y > w.top && q.y < w.bottom)).length;
        return `${p.id} ${hidden}`;
      });
    });
    expect(lines.sort()).toEqual(["mech", "fw", "elec", "brand", "test", "cad", "sweep"].map((a) => `report-${a} 0`).sort());
    await page.goto("about:blank");
  }
});

test("a wait is drawn even after an earlier handoff between the same two", async ({ page }) => {
  await open(page, "/?at=handoff#map");
  await expect(page.locator('.crew-link[data-kind="wait"] .react-flow__edge-path')).toHaveAttribute("id", "wait-test-fw");
  await expect(page.locator('[id="handoff-fw>test"]')).toHaveCount(1);
});

test("nothing moves and no frames are asked for between events", async ({ page }) => {
  await page.addInitScript(() => {
    const raf = window.requestAnimationFrame.bind(window);
    (window as unknown as { frames: number }).frames = 0;
    window.requestAnimationFrame = (cb) => { (window as unknown as { frames: number }).frames++; return raf(cb); };
  });
  for (const view of ["map", "parts"]) {
    await open(page, `/?at=clash#${view}`);
    await page.waitForTimeout(1500);
    const frames = () => page.evaluate(() => (window as unknown as { frames: number }).frames);
    const [before, shot] = [await frames(), await page.screenshot()];
    await page.waitForTimeout(1500);
    expect(await frames(), view).toBe(before);
    expect((await page.screenshot()).equals(shot), view).toBe(true);
    await page.goto("about:blank");
  }
});

test("an event that names another part sends the agent there", async ({ page }) => {
  await open(page, "/?at=clash#parts");
  const body = page.locator('.crew-cursor[data-discipline="mechanical"] .crew-cursor-body');
  await expect(body).toHaveCount(1);
  await page.getByLabel("Event", { exact: true }).focus();
  await page.keyboard.press("Home");
  await expect(page.locator(".crew-cursor")).toHaveCount(0);
});

test("reduced motion puts everything in place at once", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await open(page, "/?at=approval#parts");
  expect(await page.evaluate(() => document.getAnimations().length)).toBe(0);
  const seen = await page.evaluate(async () => {
    const at = () => [...document.querySelectorAll<HTMLElement>(".crew-cursor-body")].map((e) => e.style.transform).join();
    (document.querySelector('[aria-label="Previous event"]') as HTMLElement).click();
    const places = new Set<string>();
    for (let i = 0; i < 30; i++) { await new Promise(requestAnimationFrame); if (i > 3) places.add(at()); }
    return { places: places.size, running: document.getAnimations().length };
  });
  expect(seen).toEqual({ places: 1, running: 0 });
});

test("a circle drawn around the lid belongs to the lid and turns with it", async ({ page }) => {
  await open(page, "/?at=0#parts");
  await page.getByRole("button", { name: "Draw", exact: true }).click();
  // The lid's own place on screen, from the point tool's mark.
  await page.getByRole("button", { name: "Lid", exact: true }).click();
  const lid = (await page.locator('.crew-ink[data-you="true"] .crew-ink-line').boundingBox())!;
  await page.getByRole("button", { name: "Clear yours" }).click();
  const [cx, cy] = [lid.x + lid.width / 2, lid.y + lid.height / 2];
  await page.mouse.move(cx + lid.width * 0.62, cy);
  await page.mouse.down();
  for (let a = 0; a <= 360; a += 15) await page.mouse.move(cx + Math.cos((a * Math.PI) / 180) * lid.width * 0.62, cy + Math.sin((a * Math.PI) / 180) * lid.height * 0.75);
  await page.mouse.up();
  await expect(page.getByText("You marked Lid.")).toBeVisible();
  const mark = page.locator('.crew-ink[data-you="true"] .crew-ink-line');
  const drawn = (await mark.boundingBox())!;
  expect(Math.abs(drawn.x + drawn.width / 2 - cx)).toBeLessThan(6);
  await page.locator(".stage").focus();
  for (let i = 0; i < 4; i++) await page.keyboard.press("ArrowRight");
  const turned = (await mark.boundingBox())!;
  expect(Math.abs(turned.y - drawn.y) + Math.abs(turned.width - drawn.width)).toBeGreaterThan(8);
  await page.getByRole("button", { name: "Clear yours" }).click();
  await page.getByRole("button", { name: "Lid", exact: true }).click();
  const after = (await mark.boundingBox())!;
  expect(Math.hypot(turned.x + turned.width / 2 - after.x - after.width / 2, turned.y + turned.height / 2 - after.y - after.height / 2)).toBeLessThan(30);
});

test("parts can be marked with the keyboard alone", async ({ page }) => {
  await open(page, "/?at=0#parts");
  await page.getByRole("button", { name: "Servo", exact: true }).focus();
  await page.keyboard.press("Enter");
  await expect(page.getByText("You marked Servo.")).toBeVisible();
  await expect(page.getByRole("list", { name: "On the parts now" })).toContainText("You marked Servo");
});

test("the whole sample plays without an error", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("/?at=0#parts");
  for (let i = 0; i < 90; i++) {
    const next = page.getByRole("button", { name: "Next event" });
    if (await next.isDisabled()) break;
    await next.click();
  }
  await expect(page.getByRole("button", { name: "Next event" })).toBeDisabled();
  expect(errors).toEqual([]);
});

test("no sideways scrolling at 400 pixels", async ({ page }) => {
  await page.setViewportSize({ width: 400, height: 800 });
  for (const view of views) {
    await open(page, `/?at=clash#${view}`);
    expect(await page.evaluate(() => document.documentElement.scrollWidth), view).toBeLessThanOrEqual(400);
    await page.goto("about:blank");
  }
});
