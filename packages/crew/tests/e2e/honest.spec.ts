import { expect, type Page, test } from "@playwright/test";

/**
 * Does the screen show what the events say, and nothing else? What to expect is
 * written out by hand from the sample story. It must not come from `replay`,
 * or a mistake there would agree with itself. tests/fakes.mjs proves these catch lies.
 */
interface Expected {
  /** [status, doing now, task, who gave it] */
  agents: Record<string, [string, string, string?, string?]>;
  waits: string[];
  handoffs: Record<string, string>;
  says?: [who: string, to: string | undefined, text: string];
  pointing: Record<string, string>;
  drawings: string[];
}
const names: Record<string, string> = {
  lead: "Lead",
  mech: "Mechanical",
  fw: "Firmware",
  elec: "Electronics",
  brand: "Brand",
  test: "Tester",
  cad: "Lid helper",
  sweep: "Swing helper",
};
const lead: [string, string, string, string] = ["Working", "Lead the desk arm", "Lead the desk arm", "you"];
const label: [string, string, string, string] = ["Working", "Drawing the label", "Draft the box label", "Lead"];
const wired: [string, string, string, string] = [
  "Waiting for review",
  "Signal on pin 9, button on pin 2",
  "Wire the servo and button",
  "Lead",
];
const [model, sweep, swing, step] = [
  "Model the base, arm and lid",
  "Write the servo sweep",
  "Check the full swing",
  "Step through the swing",
];
const early = { "elec>fw": "wiring.json v1", "mech>test": "lid.step v1", "fw>test": "arm-sweep.hex v1" };

const story: Record<string, Expected> = {
  working: {
    agents: {
      lead,
      brand: label,
      mech: ["Working", "Measuring the lid", model, "Lead"],
      fw: ["Working", "Reading the button pin", sweep, "Lead"],
      elec: ["Working", "Wire the servo and button", "Wire the servo and button", "Lead"],
      test: ["Blocked", "Waiting for Mechanical and Firmware", swing, "Lead"],
      cad: ["Ready", "No task yet"],
      sweep: ["Ready", "No task yet"],
    },
    waits: ["mech>test", "fw>test"],
    handoffs: {},
    says: ["lead", undefined, "One desk arm. Press the button and it lifts out of its case."],
    pointing: { mech: "Lid", fw: "Button", elec: "Servo" },
    drawings: ["60 mm"],
  },
  handoff: {
    agents: {
      lead,
      brand: label,
      elec: wired,
      mech: ["Working", model, model, "Lead"],
      fw: ["Working", sweep, sweep, "Lead"],
      test: ["Blocked", "Waiting for Firmware", swing, "Lead"],
      cad: ["Ready", "No task yet"],
      sweep: ["Ready", "No task yet"],
    },
    waits: ["fw>test"],
    handoffs: early,
    pointing: {},
    drawings: [],
  },
  clash: {
    agents: {
      lead,
      brand: label,
      elec: wired,
      mech: ["Working", "Looking at the clash", model, "Lead"],
      fw: ["Working", "Checking the sweep limit", sweep, "Lead"],
      test: ["Working", "Watching for touching parts", swing, "Lead"],
      sweep: ["Working", step, step, "Tester"],
      cad: ["Ready", "No task yet"],
    },
    waits: [],
    handoffs: early,
    says: ["mech", "Lead", "I can shorten the lid from 60 to 20 mm."],
    pointing: { mech: "Lid", fw: "Servo", test: "Lid", sweep: "Arm" },
    drawings: ["Touches at 29°"],
  },
  approval: {
    agents: {
      lead,
      brand: label,
      elec: wired,
      mech: ["Needs you", "Shorten the lid to 20 mm?", model, "Lead"],
      fw: ["Working", sweep, sweep, "Lead"],
      test: ["Working", "Watching for touching parts", swing, "Lead"],
      sweep: ["Working", step, step, "Tester"],
      cad: ["Ready", "No task yet"],
    },
    waits: [],
    handoffs: early,
    says: ["lead", "Mechanical", "Shorten the lid. Keep the full swing."],
    pointing: { mech: "Lid", fw: "Servo", test: "Lid", sweep: "Arm" },
    drawings: ["Cut back to 20 mm", "Touches at 29°"],
  },
  fixed: {
    agents: {
      lead,
      brand: label,
      elec: wired,
      mech: ["Done", "Lid is too long", model, "Lead"],
      fw: ["Done", "Could stop at 25 degrees instead", sweep, "Lead"],
      test: ["Done", "The arm clears the lid by 7.6 mm", swing, "Lead"],
      sweep: ["Done", "Reached 90 degrees", step, "Tester"],
      cad: ["Waiting for review", "Lid is 20 mm long", "Shorten the lid", "Mechanical"],
    },
    waits: [],
    handoffs: { ...early, "cad>test": "lid.step v2", "test>lead": "swing-report v1" },
    says: ["test", "Lead", "The full swing is clear now."],
    pointing: {},
    drawings: ["Clears by 7.6 mm"],
  },
};

const settle = (page: Page) => page.waitForTimeout(1300);
const sampleNote = "Sample data, no agents are running";

for (const [at, want] of Object.entries(story)) {
  test(`map tells the truth: ${at}`, async ({ page }) => {
    await page.goto(`/?at=${at}#map`);
    await settle(page);
    await expect(page.getByText(sampleNote)).toBeVisible();
    const got = await page.evaluate(() => ({
      agents: Object.fromEntries(
        [...document.querySelectorAll<HTMLElement>(".crew-node-button")].map((n) => [
          n.dataset.agent,
          [
            n.querySelector(".crew-status")!.textContent,
            n.querySelector(".crew-node-doing > span:last-child")!.textContent,
          ],
        ]),
      ),
      // The face must agree with the word beside it.
      faces: Object.fromEntries<string | undefined>(
        [...document.querySelectorAll<HTMLElement>(".crew-node-button")].map((n) => [
          n.dataset.agent!,
          n.querySelector<SVGElement>(".crew-character")!.dataset.status,
        ]),
      ),
      waits: [...document.querySelectorAll('[data-kind="wait"] .react-flow__edge-path')].map((p) => p.id),
      handoffs: [...document.querySelectorAll('[data-kind="handoff"] .react-flow__edge-path')].map((p) => p.id),
      parcels: [...document.querySelectorAll(".crew-parcel")].map((p) => p.textContent!.trim()),
      bubbles: [...document.querySelectorAll(".crew-bubble")].map((b) => [
        b.closest(".crew-node")!.querySelector<HTMLElement>("[data-agent]")!.dataset.agent,
        b.textContent,
      ]),
    }));
    const word: Record<string, string> = {
      ready: "Ready",
      working: "Working",
      waiting: "Needs you",
      blocked: "Blocked",
      review: "Waiting for review",
      done: "Done",
    };
    expect(got.agents).toEqual(Object.fromEntries(Object.entries(want.agents).map(([id, [s, d]]) => [id, [s, d]])));
    expect(Object.fromEntries(Object.entries(got.faces).map(([id, s]) => [id, word[s!]]))).toEqual(
      Object.fromEntries(Object.entries(want.agents).map(([id, [s]]) => [id, s])),
    );
    expect(got.waits.sort()).toEqual(want.waits.map((w) => `wait-${w.split(">")[1]}-${w.split(">")[0]}`).sort());
    expect(got.handoffs.sort()).toEqual(
      Object.keys(want.handoffs)
        .map((h) => `handoff-${h}`)
        .sort(),
    );
    const newest = {
      working: [],
      handoff: ["arm-sweep.hex v1"],
      clash: ["arm-sweep.hex v1"],
      approval: ["arm-sweep.hex v1"],
      fixed: ["swing-report v1"],
    }[at];
    expect(got.parcels).toEqual(newest);
    expect(got.bubbles).toEqual(
      want.says ? [[want.says[0], `${want.says[1] ? `To ${want.says[1]}. ` : ""}${want.says[2]}`]] : [],
    );
  });

  test(`list tells the truth: ${at}`, async ({ page }) => {
    await page.goto(`/?at=${at}#list`);
    await settle(page);
    await expect(page.getByText(sampleNote)).toBeVisible();
    const got = await page.evaluate(() =>
      Object.fromEntries(
        [...document.querySelectorAll<HTMLElement>("[data-row]")].map((r) => [
          r.dataset.row,
          [...r.querySelectorAll("td")].map((c) =>
            [...(c.querySelectorAll("li").length ? c.querySelectorAll("li") : [c])].map((x) => x.textContent),
          ),
        ]),
      ),
    );
    expect(got).toEqual(
      Object.fromEntries(
        Object.entries(want.agents).map(([id, [status, doing, task, from]]) => [
          id,
          [
            [status],
            [
              doing +
                (want.says?.[0] === id ? `Says${want.says[1] ? ` to ${want.says[1]}` : ""}: ${want.says[2]}` : ""),
            ],
            [task ? `${task}From ${from}` : "None"],
            Object.entries(want.handoffs)
              .filter(([h]) => h.startsWith(`${id}>`))
              .map(([h, what]) => `${what} to ${names[h.split(">")[1]!]}`)
              .concat(Object.keys(want.handoffs).some((h) => h.startsWith(`${id}>`)) ? [] : ["None"]),
          ],
        ]),
      ),
    );
  });

  test(`parts tell the truth: ${at}`, async ({ page }) => {
    await page.goto(`/?at=${at}#parts`);
    await settle(page);
    await expect(page.getByText(sampleNote)).toBeVisible();
    const got = await page.evaluate(() => ({
      cursors: Object.fromEntries(
        [...document.querySelectorAll<HTMLElement>(".crew-cursor")].map((c) => [
          c.dataset.cursor,
          c.querySelector(".crew-doing")!.textContent,
        ]),
      ),
      notes: [...document.querySelectorAll(".crew-note")].map((n) => n.textContent),
      ink: document.querySelectorAll(".crew-ink").length,
    }));
    expect(got.cursors).toEqual(Object.fromEntries(Object.keys(want.pointing).map((id) => [id, want.agents[id]![1]])));
    expect(got.notes.sort()).toEqual([...want.drawings].sort());
    expect(got.ink).toBe(want.drawings.length);
    const spoken = page.getByRole("list", { name: "On the parts now" });
    for (const [id, part] of Object.entries(want.pointing)) {
      await expect(spoken).toContainText(`${names[id]} points at ${part}.`);
      expect(await gapToPart(page, id, part), `${id} to ${part}`).toBeLessThan(18);
    }
  });
}

/** Pixels from the tip of an agent's pointer to the outline of a part, which is found with the page's own marking tool. */
async function gapToPart(page: Page, agent: string, part: string) {
  await page.getByRole("button", { name: part, exact: true }).click();
  const gap = await page.evaluate((id) => {
    const [, x, y] = document
      .querySelector(`[data-cursor="${id}"] .crew-cursor-head`)!
      .getAttribute("transform")!
      .match(/translate\(([-\d.]+) ([-\d.]+)\)/)!
      .map(Number) as [number, number, number];
    const loop = document.querySelector<SVGPathElement>('.crew-ink[data-you="true"] .crew-ink-line')!;
    const n = loop.getTotalLength();
    return Math.min(
      ...Array.from({ length: 400 }, (_, i) => {
        const p = loop.getPointAtLength((n * i) / 399);
        return Math.hypot(p.x - x, p.y - y);
      }),
    );
  }, agent);
  await page.getByRole("button", { name: "Clear yours" }).click();
  return gap;
}

test("characters are labelled as sample data too", async ({ page }) => {
  await page.goto("/#characters");
  await expect(page.getByText(sampleNote)).toBeVisible();
});

test("an event that names another part sends the agent to that part, and leaving removes it", async ({ page }) => {
  await page.goto("/?at=working#parts");
  await settle(page);
  expect(await gapToPart(page, "fw", "Button")).toBeLessThan(18);
  const servo = page.getByText("Checking the sweep limit").first();
  const next = page.getByRole("button", { name: "Next event" });
  // Its next action names no part, so it goes back to its task.
  const cursor = page.locator('[data-cursor="fw"]');
  for (let i = 0; i < 20 && (await cursor.count()); i++) await next.click();
  await expect(cursor).toHaveCount(0);
  for (let i = 0; i < 40 && !(await servo.isVisible()); i++) await next.click();
  await settle(page);
  expect(await gapToPart(page, "fw", "Servo")).toBeLessThan(18);
  expect(await gapToPart(page, "fw", "Button")).toBeGreaterThan(40);
});

for (const view of ["map", "list", "timeline", "parts", "catch-up", "crowd", "characters"])
  test(`with less motion, nothing changes for ten minutes without an event: ${view}`, async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.clock.install();
    await page.addInitScript(() => {
      const w = window as unknown as { frames: number };
      const raf = window.requestAnimationFrame;
      w.frames = 0;
      window.requestAnimationFrame = (cb) => {
        w.frames++;
        return raf(cb);
      };
    });
    await page.goto(`/?at=clash#${view}`);
    await settle(page);
    await page.clock.runFor(3000);
    const before = await page.screenshot();
    await page.evaluate(() => {
      const w = window as unknown as { frames: number; changes: string[] };
      w.frames = 0;
      w.changes = [];
      new MutationObserver((all) => {
        for (const m of all)
          w.changes.push(`${m.type} ${m.attributeName ?? ""} ${(m.target as Element).className ?? ""}`);
      }).observe(document, { subtree: true, childList: true, attributes: true, characterData: true });
    });
    for (let i = 0; i < 10; i++) await page.clock.runFor(60_000);
    const got = await page.evaluate(() => {
      const w = window as unknown as { frames: number; changes: string[] };
      return { frames: w.frames, changes: w.changes.slice(0, 5), running: document.getAnimations().length };
    });
    expect(got).toEqual({ frames: 0, changes: [], running: 0 });
    expect((await page.screenshot()).equals(before)).toBe(true);
  });

for (const view of ["map", "list"])
  test(`without an event, only the characters move, each movement ends: ${view}`, async ({ page }) => {
    await page.clock.install();
    await page.goto(`/?at=clash#${view}`);
    await settle(page);
    await page.evaluate(() => {
      const w = window as unknown as { seen: { status: string; act: string }[]; other: string[] };
      w.seen = [];
      w.other = [];
      new MutationObserver((all) => {
        for (const m of all) {
          const node = m.target as Element;
          if (m.attributeName !== "data-act") w.other.push(`${m.type} ${m.attributeName}`);
          else if (node.hasAttribute("data-act"))
            w.seen.push({ status: node.getAttribute("data-status")!, act: node.getAttribute("data-act")! });
        }
      }).observe(document.body, { subtree: true, childList: true, attributes: true, characterData: true });
    });
    const forever = () =>
      page.evaluate(() => document.getAnimations().filter((a) => a.effect?.getTiming().iterations === Infinity).length);
    for (let i = 0; i < 10; i++) {
      await page.clock.runFor(60_000);
      expect(await forever()).toBe(0);
    }
    const { seen, other } = await page.evaluate(() => {
      const w = window as unknown as { seen: { status: string; act: string }[]; other: string[] };
      return { seen: w.seen, other: w.other };
    });
    // No word, place or line moved.
    expect(other).toEqual([]);
    expect(seen.length).toBeGreaterThan(20);
    // Reading and nodding are work, and only an agent at work does them.
    expect(seen.filter((s) => s.status !== "working" && ["read", "nod", "perk"].includes(s.act))).toEqual([]);
  });

test("opening a view puts everything in place at once and replays nothing", async ({ page }) => {
  await page.goto("/?at=approval#list");
  await settle(page);
  for (const view of ["parts", "map", "parts", "map"]) {
    const seen = await page.evaluate(async (hash) => {
      location.hash = hash;
      const sights = new Set<string>();
      let running = 0;
      for (let i = 0; i < 50; i++) {
        await new Promise(requestAnimationFrame);
        // A character's own small movements need no event. This is about what events move.
        const moved = document.getAnimations().filter((a) => {
          return !(a.effect as KeyframeEffect).target?.closest(".crew-character");
        });
        running = Math.max(running, moved.length);
        const now = [
          ...document.querySelectorAll<HTMLElement>(
            hash === "parts" ? ".crew-cursor-body, .crew-cursor-head" : ".crew-map .crew-eye",
          ),
        ]
          .map((e) => e.style.transform + e.getAttribute("transform"))
          .join();
        if (now) sights.add(now);
      }
      return { sights: sights.size, running };
    }, view);
    expect(seen, view).toEqual({ sights: 1, running: 0 });
  }
});

test("a new event does animate, and only its own things", async ({ page }) => {
  await page.goto("/?at=approval#parts");
  await settle(page);
  // Back to just before the arrow is drawn, then forward again.
  const back = page.getByRole("button", { name: "Previous event" });
  await back.click();
  await back.click();
  const moved = () =>
    page.evaluate(
      () =>
        document.getAnimations().filter((a) => !(a.effect as KeyframeEffect).target?.closest(".crew-character")).length,
    );
  expect(await moved()).toBe(0);
  await page.getByRole("button", { name: "Next event" }).click();
  const fresh = await page.evaluate(() =>
    [...document.querySelectorAll(".crew-ink")].map((g) => (g as SVGElement).dataset.new),
  );
  expect(fresh.sort()).toEqual(["false", "true"]);
});

for (const [width, height, agent] of [
  [1440, 900, "lead"],
  [800, 640, "lead"],
  [420, 800, "lead"],
  [420, 800, "sweep"],
] as const)
  test(`the map opens at a readable size with ${agent} in view: ${width} by ${height}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await page.goto(`/?at=clash&agent=${agent}#map`);
    await settle(page);
    const look = () =>
      page.evaluate((id) => {
        const pane = document.querySelector(".react-flow")!.getBoundingClientRect();
        const n = document.querySelector(`[data-agent="${id}"]`)!.getBoundingClientRect();
        const scale = new DOMMatrix(getComputedStyle(document.querySelector(".react-flow__viewport")!).transform).a;
        const sizes = [...document.querySelectorAll(".crew-node *, .crew-parcel")]
          .filter((e) => [...e.childNodes].some((c) => c.nodeType === 3 && c.textContent!.trim()))
          .map((e) => Number.parseFloat(getComputedStyle(e).fontSize) * scale);
        const inside = n.left >= pane.left && n.right <= pane.right && n.top >= pane.top && n.bottom <= pane.bottom;
        return { smallest: Math.min(...sizes), inside };
      }, agent);
    const opened = await look();
    expect(opened.smallest).toBeGreaterThanOrEqual(12);
    expect(opened.inside).toBe(true);
    // A new size of the panel must not shrink it either.
    await page.setViewportSize({ width: width - 40, height: height - 40 });
    await settle(page);
    expect((await look()).smallest).toBeGreaterThanOrEqual(12);
    expect((await look()).inside).toBe(true);
  });

test("the button still shows the whole crew in a small panel", async ({ page }) => {
  await page.setViewportSize({ width: 800, height: 640 });
  await page.goto("/?at=clash#map");
  await settle(page);
  await page.getByRole("button", { name: "Show the whole crew" }).click();
  await settle(page);
  const out = await page.evaluate(() => {
    const pane = document.querySelector(".react-flow")!.getBoundingClientRect();
    return [...document.querySelectorAll("[data-agent]")].filter((e) => {
      const n = e.getBoundingClientRect();
      return n.left < pane.left || n.right > pane.right || n.top < pane.top || n.bottom > pane.bottom;
    }).length;
  });
  expect(out).toBe(0);
});

test("zoomed in, arrow keys keep the focused agent in view", async ({ page }) => {
  await page.goto("/?at=clash#map");
  await settle(page);
  const zoom = page.getByRole("button", { name: "Zoom in" });
  for (let i = 0; i < 4; i++) {
    await zoom.click();
    await page.waitForTimeout(250);
  }
  await page.locator('[data-agent="lead"]').focus();
  const seen = new Set<string>();
  for (const key of [
    "ArrowLeft",
    "ArrowDown",
    "ArrowRight",
    "ArrowRight",
    "ArrowRight",
    "ArrowUp",
    "ArrowRight",
    "ArrowDown",
    "Home",
  ]) {
    await page.keyboard.press(key);
    await page.waitForTimeout(350);
    const at = await page.evaluate(() => {
      const [n, p] = [
        document.activeElement!.getBoundingClientRect(),
        document.querySelector(".crew-map")!.getBoundingClientRect(),
      ];
      return {
        id: (document.activeElement as HTMLElement).dataset.agent!,
        inside: n.left >= p.left && n.right <= p.right && n.top >= p.top && n.bottom <= p.bottom,
      };
    });
    seen.add(at.id);
    expect(at.inside, `${key} to ${at.id}`).toBe(true);
  }
  expect(seen.size).toBeGreaterThan(4);
});

test("a lost event is noticed, said and fetched, and the crew is whole again", async ({ page }) => {
  await page.goto("/#catch-up");
  const status = page.getByRole("status");
  await expect(status).toHaveText("Catching up. What you see may be out of date.");
  await expect(page.locator("[data-agent]")).toHaveCount(8);
  await expect(status).toBeEmpty();
  await expect(page.getByText(sampleNote)).toBeVisible();
  // The history is there at once. Nothing in it happens again on screen.
  await expect(page.locator(".crew-parcel")).toHaveAttribute("data-new", "false");
  const tester = page.locator('[data-agent="test"]');
  await expect(tester).toContainText("Blocked");
  // The three events that go missing include the one that says the Tester has started.
  await page.getByRole("button", { name: "Send 4, lose 3" }).click();
  await expect(status).toHaveText("Catching up. What you see may be out of date.");
  await expect(tester).toContainText("Blocked");
  await expect(status).toBeEmpty();
  await expect(tester).toContainText("Working");
});

test("when the core does not answer, the reader is told and can try again", async ({ page }) => {
  await page.goto("/#catch-up");
  await expect(page.locator("[data-agent]")).toHaveCount(8);
  await page.getByLabel("The core answers").uncheck();
  await page.getByRole("button", { name: "Send 4, lose 3" }).click();
  await expect(page.getByRole("alert")).toContainText("This may be out of date. openform did not answer. Try again.");
  await page.getByLabel("The core answers").check();
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.locator('[data-agent="test"]')).toContainText("Working");
  await expect(page.getByRole("alert")).toHaveCount(0);
});

test("very long text stays within its place", async ({ page }) => {
  await page.goto("/?at=clash#map");
  await settle(page);
  const sizes = await page.evaluate(() => {
    const long = `${"word ".repeat(600)}${"x".repeat(600)}`;
    const size = (selector: string, inner = selector) => {
      (document.querySelector(inner) as HTMLElement).textContent = long;
      const { offsetWidth, offsetHeight } = document.querySelector(selector) as HTMLElement;
      return [offsetWidth, offsetHeight];
    };
    return {
      bubble: size(".crew-bubble", ".crew-bubble span"),
      badge: size(".crew-badge"),
      parcel: size(".crew-parcel", ".crew-parcel span"),
      name: size(".crew-node-name", ".crew-node-name b"),
    };
  });
  const most = { bubble: [220, 130], badge: [96, 20], parcel: [225, 26], name: [188, 24] };
  for (const [what, [w, h]] of Object.entries(most)) {
    const [width, height] = sizes[what as keyof typeof sizes];
    expect([what, width! <= w!, height! <= h!], `${what} ${width} by ${height}`).toEqual([what, true, true]);
  }
});
