import { useEffect, useRef, useState, useSyncExternalStore } from "react";

const query = "(prefers-reduced-motion: reduce)";
const subscribe = (cb: () => void) => {
  const m = matchMedia(query);
  m.addEventListener("change", cb);
  return () => m.removeEventListener("change", cb);
};
export const useReducedMotion = () =>
  useSyncExternalStore(
    subscribe,
    () => matchMedia(query).matches,
    () => true,
  );

/**
 * Tells what is new. Gives the sequence shown just before this one, so only
 * things from later events may animate. Nothing is new when a view opens, and
 * nothing that was read as history is ever new.
 */
export function useShownBefore({ sequence, history }: { sequence: number; history: number }): number {
  const [shown, setShown] = useState({ now: sequence, before: sequence });
  if (shown.now === sequence) return Math.max(shown.before, history);
  setShown({ now: sequence, before: shown.now });
  return Math.max(shown.now, history);
}

/**
 * Follows a target with a critically damped spring and then stops completely.
 * No frames are requested once it has arrived, so a still crew costs nothing.
 */
export function useSpring(
  target: readonly number[],
  { stiffness = 170, instant = false, precision = 0.05 } = {},
): readonly number[] {
  const [value, setValue] = useState(target);
  const s = useRef({ x: [...target], v: target.map(() => 0) });
  const key = target.join();

  useEffect(() => {
    const goal = key.split(",").map(Number);
    const { x, v } = s.current;
    if (instant || x.length !== goal.length) {
      s.current = { x: [...goal], v: goal.map(() => 0) };
      setValue(goal);
      return;
    }
    const damping = 2 * Math.sqrt(stiffness);
    let frame = 0;
    let last = 0;
    const tick = (t: number) => {
      // Small fixed steps stay stable after a dropped frame.
      let left = Math.min(0.064, last ? (t - last) / 1000 : 1 / 60);
      last = t;
      let moving = false;
      while (left > 0) {
        const dt = Math.min(left, 1 / 120);
        left -= dt;
        goal.forEach((g, i) => {
          v[i]! += (stiffness * (g - x[i]!) - damping * v[i]!) * dt;
          x[i]! += v[i]! * dt;
        });
      }
      goal.forEach((g, i) => {
        if (Math.abs(g - x[i]!) > precision || Math.abs(v[i]!) > precision * 10) moving = true;
      });
      if (!moving)
        goal.forEach((g, i) => {
          x[i] = g;
          v[i] = 0;
        });
      setValue([...x]);
      if (moving) frame = requestAnimationFrame(tick);
    };
    if (goal.some((g, i) => g !== x[i])) frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [key, instant, stiffness, precision]);

  return value;
}
