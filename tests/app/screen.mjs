// Compares what the window shows with a picture that was accepted before.
//
// The pictures are per system, because each draws text its own way. A new or
// changed screen is accepted with OPENFORM_UPDATE_SCREENS=1. With
// OPENFORM_SCREENS=report a changed screen is said and kept, and does not fail.
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import pixelmatch from "pixelmatch";
import { PNG } from "pngjs";

/** How far a pixel's colour may be off before it counts, from 0 to 1. */
const COLOUR = 0.1;
/** The share of pixels that may differ: enough for a caret, not for a word. */
const PIXELS = 0.0002;

const accepted = fileURLToPath(new URL(`./screens/${process.platform}/`, import.meta.url));
const results = fileURLToPath(new URL("./results/", import.meta.url));

/** `without` names what stays out of the picture: it keeps its place, and is blank. */
export async function matchesScreen(name, { without = [] } = {}) {
  // A caret or a focus ring is there or not by chance. A drawing that moves once
  // must have come to rest, or a new picture would catch it half way.
  await browser.execute(async () => {
    document.activeElement?.blur();
    await document.fonts.ready;
    const moving = document.getAnimations().filter((each) => each.effect.getComputedTiming().endTime !== Infinity);
    await Promise.all(moving.map((each) => each.finished.catch(() => {})));
  });
  for (const selector of without) await show(selector, "0");
  try {
    await compare(name);
  } finally {
    for (const selector of without) await show(selector, "");
  }
}

// Opacity, not visibility: a button inside fades its visibility over, and stays
// in the picture until it is done.
async function show(selector, opacity) {
  await $(selector).waitForExist();
  await browser.execute(
    async (where, how) => {
      document.querySelector(where).style.opacity = how;
      // Two frames, so that the picture is not taken of what was drawn before.
      await new Promise((drawn) => {
        requestAnimationFrame(() => requestAnimationFrame(drawn));
        setTimeout(drawn, 500);
      });
    },
    selector,
    opacity,
  );
}

async function compare(name) {
  const file = join(accepted, `${name}.png`);
  let problem = "no accepted picture";
  // Waits out what is still moving.
  let now;
  const shown = async () => {
    now = PNG.sync.read(Buffer.from(await browser.takeScreenshot(), "base64"));
    if (process.env.OPENFORM_UPDATE_SCREENS) return true;
    if (!existsSync(file)) return false;
    const then = PNG.sync.read(readFileSync(file));
    if (then.width !== now.width || then.height !== now.height) {
      problem = `it is ${now.width}×${now.height}, not ${then.width}×${then.height}`;
      return false;
    }
    const differ = pixelmatch(now.data, then.data, null, now.width, now.height, { threshold: COLOUR });
    problem = `${differ} pixels differ`;
    return differ <= now.width * now.height * PIXELS;
  };
  try {
    await browser.waitUntil(shown, { timeout: 10_000, interval: 200 });
  } catch {
    mkdirSync(results, { recursive: true });
    writeFileSync(join(results, `${name}.now.png`), PNG.sync.write(now));
    const said =
      `The screen "${name}" changed: ${problem}. See results/${name}.now.png. ` +
      "If the look was changed on purpose, only the accepted picture is out of date: see tests/app/README.md.";
    if (process.env.OPENFORM_SCREENS !== "report") throw new Error(said);
    console.warn(said);
    const summary = process.env.GITHUB_STEP_SUMMARY;
    if (summary) appendFileSync(summary, `- ${process.platform}: ${said}\n`);
  }
  if (process.env.OPENFORM_UPDATE_SCREENS) {
    mkdirSync(accepted, { recursive: true });
    writeFileSync(file, PNG.sync.write(now));
  }
}
