// Words come from an agent in bursts. Here they are shown at an even pace instead:
// a share of what waits on each frame, so that a burst is spread out and the
// screen never falls more than about half a second behind.
import { useEffect, useState } from "react";

/** About how long what has arrived takes to show, in ms. */
const CATCH_UP = 350;
/** The least, in letters per ms, so that the last words do not crawl. */
const SLOWEST = 0.06;
/** A longer word is cut, so that a run with no space in it does not wait. */
const WORD = 24;
/** Between two steps, in ms. Each one reads the answer again. */
const STEP = 33;

/** How far to show after `past` ms, from `at` letters. Ends behind a whole word. */
export function further(text: string, at: number, past: number) {
  const waiting = text.length - at;
  if (waiting <= 0) return text.length;
  let to = at + Math.ceil(Math.max(past * SLOWEST, (waiting * Math.min(past, CATCH_UP)) / CATCH_UP));
  const end = Math.min(text.length, to + WORD);
  while (to < end && !/\s/.test(text[to] ?? "")) to++;
  // Never between the two halves of one sign.
  const half = text.charCodeAt(to - 1);
  if (half >= 0xd800 && half <= 0xdbff) to++;
  return Math.min(text.length, to);
}

/** How far an answer is shown, and when that last moved. Kept apart from the text, so
 * that words which keep arriving do not put the clock back. */
export class Pace {
  /** Zero while all there was is shown. */
  private last = 0;
  constructor(public at: number) {}

  /** On each frame: how far to show at `now`. */
  step(text: string, now: number) {
    if (this.at >= text.length) this.last = 0;
    else if (!this.last) this.last = now;
    else if (now - this.last >= STEP) {
      this.at = further(text, this.at, now - this.last);
      this.last = this.at < text.length ? now : 0;
    }
    return this.at;
  }
}

const still = () => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;

/**
 * The part of `text` to show now, and whether it is still coming in. `arriving`
 * is whether the agent is writing it. Text that was there before is shown whole.
 */
export function useReveal(text: string, arriving: boolean): [string, boolean] {
  // Only text that began while it was watched comes in little by little.
  const [live] = useState(() => arriving && !still());
  const [shown, setShown] = useState(() => (live && text.length < 200 ? 0 : text.length));
  const [pace] = useState(() => new Pace(shown));
  const behind = live && shown < text.length;
  useEffect(() => {
    if (!live || pace.at >= text.length) return;
    let frame = 0;
    const tick = (now: number) => {
      setShown(pace.step(text, now));
      if (pace.at < text.length) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [text, live, pace]);
  return [live ? text.slice(0, shown) : text, live && (arriving || behind)];
}
