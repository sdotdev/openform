import type { Trade } from "./crew";

/**
 * Silhouettes, drawn for openform. Each is an object from the discipline, so an
 * agent can be told apart by outline alone. Everything sits in a -50..50 box.
 */
type Pt = readonly [number, number];

const n = (v: number) => Math.round(v * 100) / 100;

/** A polygon with softened corners. */
export function softPolygon(points: readonly Pt[], radius: number): string {
  let d = "";
  points.forEach((p, i) => {
    const a = points[(i + points.length - 1) % points.length]!;
    const b = points[(i + 1) % points.length]!;
    const toward = (q: Pt): Pt => {
      const len = Math.hypot(q[0] - p[0], q[1] - p[1]);
      const k = Math.min(radius, len / 2) / len;
      return [p[0] + (q[0] - p[0]) * k, p[1] + (q[1] - p[1]) * k];
    };
    const [s, e] = [toward(a), toward(b)];
    d += `${i ? "L" : "M"}${n(s[0])} ${n(s[1])}Q${n(p[0])} ${n(p[1])} ${n(e[0])} ${n(e[1])}`;
  });
  return `${d}Z`;
}

const polar = (r: number, deg: number): Pt => [
  r * Math.cos((deg * Math.PI) / 180),
  r * Math.sin((deg * Math.PI) / 180),
];

const gear = softPolygon(
  Array.from({ length: 8 }, (_, i) => i * 45).flatMap((d) => [
    polar(33, d - 17),
    polar(43, d - 11),
    polar(43, d + 11),
    polar(33, d + 17),
  ]),
  5,
);

const flower = (() => {
  const pts = Array.from({ length: 180 }, (_, i) =>
    polar(29 + 13.5 * Math.abs(Math.cos((2.5 * (i * 2 + 90) * Math.PI) / 180)) ** 0.62, i * 2),
  );
  return `M${pts.map((p) => `${n(p[0])} ${n(p[1])}`).join("L")}Z`;
})();

const rect = (x: number, y: number, w: number, h: number, r: number) =>
  softPolygon(
    [
      [x, y],
      [x + w, y],
      [x + w, y + h],
      [x, y + h],
    ],
    r,
  );

export interface Shape {
  body: string;
  /** Sits behind the body in a darker shade: pins, flaps, a handle. */
  behind?: string;
  /** Sits on the body in a lighter shade. Slides a little as the character turns. */
  mark?: string;
  /** Eye style, so each has its own look. */
  eye: "round" | "square" | "bar" | "tall" | "wide";
  /** Centre of the face, and how far it can slide before it reaches the edge. */
  face: { y: number; gap: number; slide: number };
  /** What the outline is, in words. */
  what: string;
}

export const shapes: Record<Trade, Shape> = {
  lead: {
    // The plan everyone works from.
    body: rect(-34, -34, 68, 75, 11),
    behind: rect(-16, -47, 32, 26, 7),
    mark: rect(-16, -40, 32, 13, 5),
    eye: "tall",
    face: { y: 1, gap: 12, slide: 14 },
    what: "clipboard",
  },
  mechanical: { body: gear, eye: "square", face: { y: -1, gap: 11, slide: 12 }, what: "gear" },
  electronics: {
    body: rect(-32, -32, 64, 64, 10),
    behind: [-19, 0, 19].map((o) => rect(o - 5, -43, 10, 86, 4) + rect(-43, o - 5, 86, 10, 4)).join(""),
    eye: "round",
    face: { y: -2, gap: 12, slide: 13 },
    what: "chip",
  },
  firmware: {
    body: softPolygon(
      [0, 60, 120, 180, 240, 300].map((d) => polar(45, d + 30)),
      9,
    ),
    mark: "M-60 -60H60V-19L0 -7L-60 -19Z",
    eye: "bar",
    face: { y: 9, gap: 12, slide: 14 },
    what: "block",
  },
  software: {
    body: rect(-43, -33, 86, 66, 12),
    mark: "M-31 -33H31Q43 -33 43 -21V-18H-43V-21Q-43 -33 -31 -33Z",
    eye: "wide",
    face: { y: 6, gap: 14, slide: 17 },
    what: "window",
  },
  brand: { body: flower, eye: "round", face: { y: -1, gap: 11, slide: 12 }, what: "flower" },
  packaging: {
    body: rect(-32, -20, 64, 60, 7),
    behind: softPolygon(
      [
        [-30, -14],
        [-47, -34],
        [-22, -42],
        [0, -16],
        [22, -42],
        [47, -34],
        [30, -14],
      ],
      5,
    ),
    eye: "square",
    face: { y: 9, gap: 12, slide: 13 },
    what: "open box",
  },
  tester: {
    // A magnifying glass.
    body: "M-4 -42A36 36 0 1 0 -4 30A36 36 0 1 0 -4 -42Z",
    behind: softPolygon(
      [
        [12, 22],
        [22, 12],
        [47, 36],
        [36, 47],
      ],
      6,
    ),
    mark: "M-4 -42A36 36 0 1 0 -4 30A36 36 0 1 0 -4 -42ZM-4 -35A29 29 0 1 1 -4 23A29 29 0 1 1 -4 -35Z",
    eye: "round",
    face: { y: -7, gap: 10, slide: 10 },
    what: "magnifying glass",
  },
  chat: {
    body: rect(-42, -36, 84, 62, 20),
    behind: softPolygon(
      [
        [-26, 16],
        [2, 16],
        [-30, 47],
      ],
      5,
    ),
    eye: "round",
    face: { y: -5, gap: 13, slide: 15 },
    what: "speech bubble",
  },
};
export const faceX = (d: Trade) => (d === "tester" ? -4 : 0);

export const disciplineLabel: Record<Trade, string> = {
  lead: "Lead",
  mechanical: "Mechanical",
  electronics: "Electronics",
  firmware: "Firmware",
  software: "Software",
  brand: "Brand",
  packaging: "Packaging",
  tester: "Testing",
  chat: "Chat",
};
