// The box round what the agent reads or changes, and the reading that moves
// through it. It only measures what is on screen and scrolls it.
import { type RefObject, useEffect, useRef, useState } from "react";
import type { Activity } from "./activity";
import { type Box, sweep, within } from "./reading";
import type { Shown } from "./shown";

/** What the character and its words take, right of the point and below it. */
export const ROOM = { x: 260, y: 56 };

export interface Spot {
  x: number;
  y: number;
}

export interface Mark {
  /** Changes when another thing is boxed. */
  of: string;
  box: Box;
  cursor: Spot;
}

/** The first of these that is on screen. */
function find(side: HTMLElement, on: string[]) {
  for (const selector of on) {
    const found = side.querySelector(selector);
    if (found?.getBoundingClientRect().width) return { found, selector };
  }
  return undefined;
}

const scrolls = (el: Element) =>
  el.scrollHeight > el.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(el).overflowY);

/** What scrolls to bring this into view: itself, or the nearest around it. */
function scrollerOf(el: Element, side: HTMLElement) {
  for (let at: Element | null = el; at && at !== side; at = at.parentElement) if (scrolls(at)) return at;
  return undefined;
}

/** What is left to see of it, inside everything around it that cuts it off. */
function seen(el: Element, box: Box, side: HTMLElement) {
  const frames = [side.getBoundingClientRect()];
  for (let at = el.parentElement; at && at !== side; at = at.parentElement)
    if (getComputedStyle(at).overflow !== "visible") frames.push(at.getBoundingClientRect());
  return within(box, ...frames);
}

/** The lines of an open file, where each takes one row. Wrapped text is boxed whole. */
function linesOf(code: Element, [from, to]: [number, number]): Box | undefined {
  const numbers = code.querySelector("pre");
  const count = Number(code.getAttribute("data-lines"));
  if (!numbers || !count || from > count) return undefined;
  const all = numbers.getBoundingClientRect();
  const row = Number.parseFloat(getComputedStyle(numbers).lineHeight);
  if (!row || Math.abs(all.height - row * count) > row) return undefined;
  const frame = code.getBoundingClientRect();
  const rows = Math.min(to, count) - from + 1;
  return { left: frame.left, top: all.top + (from - 1) * row, width: frame.width, height: rows * row };
}

/** What is written in a view, without the empty room under and beside it. */
function contentOf(view: Element): Box {
  const all = view.getBoundingClientRect();
  const held = [...view.children].map((el) => el.getBoundingClientRect()).filter((r) => r.width && r.height);
  if (!held.length) return all;
  const top = Math.min(...held.map((r) => r.top));
  const left = Math.min(...held.map((r) => r.left));
  return {
    left,
    top,
    width: Math.max(...held.map((r) => r.right)) - left,
    height: Math.max(...held.map((r) => r.bottom)) - top,
  };
}

const INSET = 4;
const same = (a: Mark | undefined, b: Mark | undefined) => JSON.stringify(a) === JSON.stringify(b);

/**
 * Where the box and the cursor are for this step, or nothing when what it works
 * on is not on screen. Nothing is scrolled while the user is busy on this side.
 */
export function useMark(side: RefObject<HTMLElement | null>, shown: Shown, work: Activity | undefined, still: boolean) {
  const [mark, setMark] = useState<Mark>();
  // How long each step has read, so that "Reading" turning into "Read" goes on where it was.
  const reading = useRef({ step: "", ms: 0, last: 0 });
  const latest = useRef(work);
  latest.current = work;
  const id = work?.on ? `${work.step}|${work.on.join()}|${work.lines?.join()}` : undefined;

  useEffect(() => {
    const now = latest.current;
    if (id === undefined || !now?.on) return setMark(undefined);
    const step = now.step ?? id;
    if (reading.current.step !== step) reading.current = { step, ms: 0, last: 0 };
    const read = reading.current;
    read.last = 0;
    let frame = 0;
    let wait: ReturnType<typeof setTimeout> | undefined;

    const look = (time: number) => {
      wait = undefined;
      const all = side.current;
      const target = all && find(all, now.on as string[]);
      let next: Mark | undefined;
      let moving = false;
      if (all && target) {
        const { found, selector } = target;
        const whole = selector.startsWith("#panel-") ? () => contentOf(found) : () => found.getBoundingClientRect();
        const boxOf = () => (now.lines && linesOf(found, now.lines)) || whole();
        let box: Box = boxOf();
        const scroller = scrollerOf(found, all);
        // What is read through. A thing that scrolls by itself measures what can be
        // seen of it, so its height is that of all it holds.
        const textOf = (): Box => {
          if (found !== scroller || selector.startsWith("#panel-") || now.lines) return boxOf();
          const { left, top, width } = found.getBoundingClientRect();
          return { left, top: top - found.scrollTop, width, height: found.scrollHeight };
        };
        let line: number | undefined;
        if (now.read) {
          // Only time that it could be seen reading counts.
          const free = shown.free() && all.checkVisibility();
          if (free && read.last) read.ms += Math.min(time - read.last, 100);
          read.last = time;
          const outer = scroller ?? found;
          const view = outer.getBoundingClientRect();
          const text = textOf();
          const top = text.top - view.top + outer.scrollTop;
          if (still) {
            // Without motion it goes to the lines at once, and nowhere else.
            if (free && scroller && now.lines)
              scroller.scrollTop = sweep(0, top, top, view.height, scroller.scrollHeight).scroll;
          } else {
            const to = sweep(read.ms, top, top + text.height, view.height, outer.scrollHeight);
            if (free && scroller && to.scroll > scroller.scrollTop - 1) scroller.scrollTop = to.scroll;
            moving = !to.done;
            line = view.top + to.at - outer.scrollTop;
          }
          box = boxOf();
        }
        const visible = seen(found, box, all);
        if (visible) {
          // What fills the view is boxed just inside it, and a smaller thing gets room round it.
          const room = all.getBoundingClientRect();
          const out = visible.width > room.width - INSET * 4 ? -INSET : INSET;
          const framed = {
            left: Math.round(visible.left - out),
            top: Math.round(visible.top - out),
            width: Math.round(visible.width + out * 2),
            height: Math.round(visible.height + out * 2),
          };
          // Reading, it goes along the lines. Else it sits on the box's corner, as a name
          // on a selection does: the middle of a view or a model is often empty room.
          // The corner of the model is empty room, and the product stands in its middle.
          const at =
            selector === '[data-show="model"]'
              ? { x: framed.left + framed.width / 2, y: framed.top + framed.height / 2 }
              : line === undefined
                ? { x: framed.left + INSET * 2, y: framed.top + INSET * 2 }
                : {
                    x: visible.left + Math.min(visible.width / 2, 120),
                    y: Math.min(Math.max(line, visible.top), visible.top + visible.height),
                  };
          next = {
            of: `${step}|${selector}`,
            box: framed,
            cursor: {
              x: Math.round(Math.min(at.x, innerWidth - ROOM.x)),
              y: Math.round(Math.min(at.y, innerHeight - ROOM.y)),
            },
          };
        }
      }
      setMark((before) => (same(before, next) ? before : next));
      // Every frame while it reads, and now and then while there is only a box to keep in place.
      if (moving) frame = requestAnimationFrame(look);
      else wait = setTimeout(() => look(performance.now()), 200);
    };
    const follow = () => {
      if (wait === undefined) return;
      clearTimeout(wait);
      look(performance.now());
    };
    wait = setTimeout(() => look(performance.now()), 30);
    // The box stays on its thing while the user scrolls.
    const all = side.current;
    all?.addEventListener("scroll", follow, { capture: true, passive: true });
    return () => {
      cancelAnimationFrame(frame);
      clearTimeout(wait);
      all?.removeEventListener("scroll", follow, { capture: true });
    };
  }, [id, side, shown, still]);

  return mark;
}
