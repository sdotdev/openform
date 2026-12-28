// Words come from an agent in bursts. Here they are shown at an even pace instead:
// a share of what waits on each frame, so that a burst is spread out and the
// screen never falls more than about half a second behind.
import { useEffect, useRef, useState } from "react";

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

const still = () => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;

/**
 * The part of `text` to show now, and whether it is still coming in. `arriving`
 * is whether the agent is writing it. Text that was there before is shown whole.
 */
export function useReveal(text: string, arriving: boolean): [string, boolean] {
  // Only text that began while it was watched comes in little by little.
  const [live] = useState(() => arriving && !still());
  const [shown, setShown] = useState(() => (live && text.length < 200 ? 0 : text.length));
  const at = useRef(shown);
  const behind = live && shown < text.length;
  useEffect(() => {
    if (!live || at.current >= text.length) return;
    let frame = 0;
    let last = performance.now();
    const tick = (now: number) => {
      if (now - last >= STEP) {
        at.current = further(text, at.current, now - last);
        last = now;
        setShown(at.current);
      }
      if (at.current < text.length) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [text, live]);
  return [live ? text.slice(0, shown) : text, live && (arriving || behind)];
}
