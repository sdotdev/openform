import { expect, type Page, test } from "@playwright/test";
import type { CrowdCore } from "../../demo/Crowd";
import type { crowdEvents } from "../../demo/crowd-events";

declare global {
  interface Window {
    crowd: { core: CrowdCore; make: typeof crowdEvents; source: "live" | "test" };
  }
}
const open = async (page: Page, search: string) => {
  await page.goto(`/?${search}#crowd`);
  await expect(page.locator('[data-agent="late"]')).toBeAttached();
};
const says = (page: Page) => page.locator(".crew-stop");

test("Stop says that it is stopping until an event says the turn ended", async ({ page }) => {
  await open(page, "as=live&events=40&agent=mechanical");
  // The next events are written here, so that a turn is surely open.
  const give = (kind: string, payload: object) =>
    page.evaluate(
      ([kind, payload]) => {
        const { core } = window.crowd;
        const like = core.saved.find((e) => e.agent_id === "mechanical");
        const sequence = core.saved.length + 1;
        core.give({ ...like, turn_id: "last", event_id: `own-${sequence}`, sequence, kind, payload } as never);
      },
      [kind, payload] as const,
    );
  await give("turn.started", {});
  const stop = says(page).getByRole("button");
  await page.evaluate(() => {
    window.crowd.core.refuseStop = true;
  });
  await stop.click();
  await expect(says(page).getByRole("alert")).toHaveText("openform did not answer. Try again.");
  await expect(stop).toHaveText("Stop Mechanical");
  await page.evaluate(() => {
    window.crowd.core.refuseStop = false;
  });
  await stop.focus();
  await page.keyboard.press("Enter");
  await expect(stop).toHaveText("Stopping Mechanical");
  await expect(says(page).getByRole("alert")).toHaveCount(0);
  await page.keyboard.press("Enter");
  expect(await page.evaluate(() => window.crowd.core.stopped)).toEqual(["s-mechanical"]);
  await give("turn.ended", { outcome: "stopped", interrupted: false });
  // Every turn it knew of, because the written events may have left one open.
  await page.evaluate(() => {
    const { core } = window.crowd;
    const open = core.feed.getState().crew.agents.get("mechanical")?.turns ?? [];
    const like = core.saved.find((e) => e.agent_id === "mechanical");
    for (const turn of open) {
      const sequence = core.saved.length + 1;
      const payload = { outcome: "stopped", interrupted: false };
      const turn_id = turn.split("/")[1];
      core.give({ ...like, turn_id, event_id: `own-${sequence}`, sequence, kind: "turn.ended", payload } as never);
    }
  });
  await expect(says(page).getByRole("status")).toHaveText("Nothing is running.");
  await expect(stop).toBeFocused();
});

test("a test crew has no Stop button, and says what it is", async ({ page }) => {
  await open(page, "events=300");
  await expect(says(page)).toHaveCount(0);
  await expect(page.getByText("Test data, no agents are running")).toBeVisible();
});

test("a changed file opens its change", async ({ page }) => {
  await open(page, "events=2000&agent=firmware");
  await page.locator("summary", { hasText: "Changes" }).click();
  const file = page.locator("summary", { hasText: "src/file-" }).first();
  await file.click();
  await expect(page.locator("pre").first()).toHaveText("-old\n+new");
});

/**
 * The time from a batch reaching the screen's side to the frame that shows it,
 * with 10,000 events behind it and 20 agents at work. Not run beside other
 * tests: `pnpm speed`.
 */
test("95 of 100 updates are on screen within 100 ms", async ({ page }) => {
  test.skip(!process.env.SPEED, "it measures time, so it runs alone");
  test.setTimeout(180_000);
  const slower = Number(process.env.SLOWER ?? 1);
  if (slower > 1)
    await (await page.context().newCDPSession(page)).send("Emulation.setCPUThrottlingRate", { rate: slower });
  await open(page, "events=10000");
  for (const view of ["Map", "List", "Timeline"]) {
    await page.getByRole("button", { name: view, exact: true }).click();
    const [middle, high, worst] = await page.evaluate(async () => {
      const { core, make, source } = window.crowd;
      const from = core.saved.length;
      const more = make(from + 400, { source }).slice(from);
      const shown = () =>
        new Promise<void>((done) =>
          requestAnimationFrame(() => {
            const { port1, port2 } = new MessageChannel();
            port1.onmessage = () => done();
            port2.postMessage(0);
          }),
        );
      const times: number[] = [];
      for (const event of more) {
        const t = performance.now();
        core.give(event);
        await shown();
        times.push(performance.now() - t);
        // Not in step with the frames, as real events are not.
        await new Promise((done) => setTimeout(done, Math.random() * 25));
      }
      times.sort((a, b) => a - b);
      return [0.5, 0.95, 1].map((p) => times[Math.min(times.length - 1, Math.floor(p * times.length))] as number);
    });
    console.log(
      `${view}, ${slower} times slower: median ${middle?.toFixed(0)} ms, 95 of 100 within ${high?.toFixed(0)} ms, worst ${worst?.toFixed(0)} ms`,
    );
    expect(high).toBeLessThan(100);
  }
});
