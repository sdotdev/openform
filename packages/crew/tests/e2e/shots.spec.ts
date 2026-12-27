import { test } from "@playwright/test";

/** Writes every demo state to screenshots/. Runs only with SHOTS=1. */
test.skip(!process.env.SHOTS, "set SHOTS=1");
const states: [string, string][] = [
  ["map-working", "at=working&agent=mech#map"],
  ["map-handoff", "at=handoff&agent=fw#map"],
  ["map-clash", "at=clash&agent=mech#map"],
  ["map-needs-you", "at=approval&agent=mech#map"],
  ["list", "at=clash&agent=test#list"],
  ["parts-working", "at=working&agent=mech#parts"],
  ["parts-clash", "at=clash&agent=test#parts"],
  ["parts-needs-you", "at=approval&agent=mech#parts"],
  ["parts-fixed", "at=fixed&agent=test#parts"],
  ["catch-up", "#catch-up"],
  ["characters", "#characters"],
];
for (const [w, h] of [
  [1440, 900],
  [1280, 720],
] as const)
  for (const theme of ["dark", "light"])
    for (const [name, rest] of states)
      test(`${name} ${theme} ${w}`, async ({ page }) => {
        await page.setViewportSize({ width: w, height: h });
        await page.goto(`/?theme=${theme}&${rest}`);
        await page.waitForTimeout(2600);
        await page.screenshot({ path: `screenshots/${w}x${h}/${name}-${theme}.png` });
      });
