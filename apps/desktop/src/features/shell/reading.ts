// Where the cursor and the box are, and how a view is scrolled while the agent
// reads it. Only numbers, so that it can be tested without a screen.

export interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
}

/** The part of a box that is inside all of these, or nothing when none of it is. */
export function within(box: Box, ...frames: Box[]): Box | undefined {
  let { left, top } = box;
  let right = box.left + box.width;
  let bottom = box.top + box.height;
  for (const frame of frames) {
    left = Math.max(left, frame.left);
    top = Math.max(top, frame.top);
    right = Math.min(right, frame.left + frame.width);
    bottom = Math.min(bottom, frame.top + frame.height);
  }
  return right - left > 1 && bottom - top > 1 ? { left, top, width: right - left, height: bottom - top } : undefined;
}

/** A pause at the start, so that the eye finds the place before it moves. */
const SETTLES_MS = 700;
/** Pixels of text a second: about as fast as a person skims. */
const PACE = 90;
/** Where the line being read is held, from the top of what can be seen. */
const HELD = 0.4;

export interface Sweep {
  /** The height in the content that is being read. */
  at: number;
  /** How far down the content is scrolled for it. */
  scroll: number;
  done: boolean;
}

/**
 * Reading from `top` to `bottom` of what scrolls, `ms` after it began. The line
 * moves down first, and the content follows once the line would pass its place.
 */
export function sweep(ms: number, top: number, bottom: number, seen: number, whole: number): Sweep {
  const end = Math.max(top, bottom - 8);
  const at = Math.min(top + 8 + (Math.max(0, ms - SETTLES_MS) / 1000) * PACE, end);
  const most = Math.max(0, whole - seen);
  // It starts with a little of what is above, and never scrolls back up.
  const first = Math.max(0, top - seen * 0.15);
  const scroll = Math.min(most, Math.max(first, at - seen * HELD));
  return { at, scroll, done: at >= end };
}
