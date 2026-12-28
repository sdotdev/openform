// openform's pixel art: flat colours mixed by a regular grid of dots (ordered
// dithering with a 4x4 Bayer matrix). Words stay in the normal font. Only pictures
// are made of dots, and they take their colour from the theme.
import { type ComponentProps, useEffect, useRef } from "react";

/**
 * Makes the light of a `pixel-rule` follow the mouse across, easing after it.
 * Put the ref on the element. It stays where it is with reduced motion.
 */
export function useGlow<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  useEffect(() => {
    const element = ref.current;
    if (!element || matchMedia?.("(prefers-reduced-motion: reduce)").matches !== false) return;
    let x: number | undefined;
    let to = 0;
    let frame = 0;
    const step = () => {
      x = (x ?? element.clientWidth * 0.3) + (to - (x ?? element.clientWidth * 0.3)) * 0.12;
      element.style.setProperty("--glow-x", `${x}px`);
      frame = Math.abs(to - x) > 0.5 ? requestAnimationFrame(step) : 0;
    };
    const move = (event: PointerEvent) => {
      to = event.clientX - element.getBoundingClientRect().left;
      frame ||= requestAnimationFrame(step);
    };
    addEventListener("pointermove", move, { passive: true });
    return () => {
      removeEventListener("pointermove", move);
      cancelAnimationFrame(frame);
    };
  }, []);
  return ref;
}

const MATRIX = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];

/** How dense the dots must be before the one at x, y is drawn: 0 to 1. */
export const bayer = (x: number, y: number) => (MATRIX[(y & 3) * 4 + (x & 3)]! + 0.5) / 16;

/** For one dot: how much is there, 0 to 1. `t` runs 0 to 1 while the picture arrives. */
export type Density = (x: number, y: number, cols: number, rows: number, t: number) => number;

/**
 * A picture of dots that fills its box. It arrives once, dot by dot, then stays
 * still. `cell` is the size of one dot in pixels.
 */
export function PixelField({
  density,
  cell = 3,
  arrive = 900,
  solid = false,
  ...props
}: ComponentProps<"canvas"> & { density: Density; cell?: number; arrive?: number; solid?: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    const paint = canvas?.getContext("2d");
    if (!canvas || !paint) return;
    const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
    let t = still || !arrive ? 1 : 0;
    let frame = 0;
    let start = 0;
    const draw = () => {
      const cols = Math.ceil(canvas.clientWidth / cell);
      const rows = Math.ceil(canvas.clientHeight / cell);
      if (!cols || !rows) return;
      // Each dot is a square with a hair of ground round it. Solid dots touch, for washes of light.
      const dot = cell * devicePixelRatio;
      canvas.width = Math.round(cols * dot);
      canvas.height = Math.round(rows * dot);
      paint.fillStyle = getComputedStyle(canvas).color;
      const size = solid ? Math.ceil(dot) : Math.max(1, Math.round(dot - devicePixelRatio));
      for (let y = 0; y < rows; y++)
        for (let x = 0; x < cols; x++) {
          if (density(x, y, cols, rows, t) > bayer(x, y))
            paint.fillRect(Math.round(x * dot), Math.round(y * dot), size, size);
        }
    };
    const step = (now: number) => {
      start ||= now;
      t = Math.min(1, (now - start) / arrive);
      draw();
      if (t < 1) frame = requestAnimationFrame(step);
    };
    if (t < 1) frame = requestAnimationFrame(step);
    else draw();
    const resized = new ResizeObserver(draw);
    resized.observe(canvas);
    // The colour changes with the theme.
    const themed = new MutationObserver(draw);
    themed.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
    return () => {
      cancelAnimationFrame(frame);
      resized.disconnect();
      themed.disconnect();
    };
  }, [density, cell, arrive, solid]);
  // biome-ignore lint/a11y/noAriaHiddenOnFocusable: a canvas takes no focus.
  return <canvas ref={ref} aria-hidden="true" {...props} style={{ ...props.style, width: "100%", height: "100%" }} />;
}

/** A light that rises from the middle of the lower edge. */
export const horizon =
  (strength = 1, width = 0.34, height = 0.9): Density =>
  (x, y, cols, rows, t) => {
    const dx = (x / cols - 0.5) / width;
    const dy = (1 - y / rows) / height;
    return Math.max(0, 1 - Math.hypot(dx, dy) / (0.25 + 0.75 * t)) ** 1.4 * strength;
  };

type Face = [number, number][];
const inside = (face: Face, x: number, y: number) => {
  let hit = false;
  for (let i = 0, j = face.length - 1; i < face.length; j = i++) {
    const [ax, ay] = face[i]!;
    const [bx, by] = face[j]!;
    if (ay > y !== by > y && x < ((bx - ax) * (y - ay)) / (by - ay) + ax) hit = !hit;
  }
  return hit;
};
// A cube seen from a corner: top, left and right, lit from above.
const CUBE: [Face, number][] = [
  [
    [
      [0, -1],
      [0.87, -0.5],
      [0, 0],
      [-0.87, -0.5],
    ],
    1,
  ],
  [
    [
      [-0.87, -0.5],
      [0, 0],
      [0, 1],
      [-0.87, 0.5],
    ],
    0.72,
  ],
  [
    [
      [0.87, -0.5],
      [0, 0],
      [0, 1],
      [0.87, 0.5],
    ],
    0.46,
  ],
];

/** openform's box, standing on a faint shadow of dots. */
export const cube: Density = (x, y, cols, rows, t) => {
  const r = Math.min(cols, rows) * 0.34;
  const px = (x + 0.5 - cols / 2) / r;
  const py = (y + 0.5 - rows / 2) / r;
  for (const [face, much] of CUBE) if (inside(face, px, py)) return much * t * 1.05;
  return Math.max(0, 1 - Math.hypot(px / 2, (py - 0.95) / 0.5)) * 0.45 * t;
};

/**
 * A filled graph of values from 0 to 1. Solid at its edge and thinner below, with
 * the part after `now` fainter, as it has not happened yet.
 */
export const area =
  (values: readonly number[], now = 1): Density =>
  (x, y, cols, rows, t) => {
    const at = x / cols;
    if (at > t) return 0;
    const value = values[Math.min(values.length - 1, Math.floor(at * values.length))] ?? 0;
    const top = Math.round((1 - value) * (rows - 2));
    if (y < top) return 0;
    const ahead = at > now;
    if (y < top + 2) return ahead ? 0.55 : 1;
    const fade = 0.85 - ((y - top) / Math.max(1, rows - top)) * 0.7;
    return ahead ? fade * 0.45 : fade;
  };
