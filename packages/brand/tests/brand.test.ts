import { describe, expect, it } from "vitest";
import {
  type Brand,
  boxPictureSvg,
  boxProblem,
  boxSvg,
  brandProblem,
  insertSvg,
  insideFor,
  inUse,
  labelSvg,
  markShapes,
  markSvg,
  notInPdf,
  printed,
  sheetPdf,
  tints,
  tuckBox,
} from "../src/index.ts";

const brand: Brand = {
  name: "Desk arm",
  tagline: "Raises a flag at a press",
  shape: "hexagon",
  letters: "DA",
  ink: "#14285a",
  paper: "#f4f1ea",
};

type P = { x: number; y: number };
/** Whether two stretches cross, away from their ends. */
function cross(a: P, b: P, c: P, d: P) {
  const turn = (p: P, q: P, r: P) => Math.sign((q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x));
  return turn(a, b, c) * turn(a, b, d) < 0 && turn(c, d, a) * turn(c, d, b) < 0;
}

describe("the box", () => {
  const sizes = [
    { length: 120, width: 80, height: 60 },
    { length: 10, width: 10, height: 10 },
    { length: 60, width: 200, height: 40 },
    { length: 2000, width: 2000, height: 2000 },
  ];

  it("has a cut line that never crosses itself and stays on the sheet", () => {
    for (const size of sizes) {
      const { cut, sheet } = tuckBox(size, 0.4);
      const edges = cut.map((p, i) => [p, cut[(i + 1) % cut.length] as P] as const);
      for (const [a, b] of edges) for (const [c, d] of edges) expect(cross(a, b, c, d)).toBe(false);
      expect(Math.min(...cut.map((p) => p.x))).toBe(0);
      expect(Math.min(...cut.map((p) => p.y))).toBeCloseTo(0);
      expect(Math.max(...cut.map((p) => p.x))).toBeCloseTo(sheet.width);
      expect(Math.max(...cut.map((p) => p.y))).toBeCloseTo(sheet.height);
    }
  });

  it("has a cut line that never crosses itself at any mix of extreme sizes", () => {
    const sides = [10, 11, 25, 66, 200, 2000];
    for (const length of sides)
      for (const width of sides)
        for (const card of [0.1, 2]) {
          const { cut } = tuckBox({ length, width, height: 10 }, card);
          const edges = cut.map((p, i) => [p, cut[(i + 1) % cut.length] as P] as const);
          const crossed = edges.some(([a, b]) => edges.some(([c, d]) => cross(a, b, c, d)));
          expect(crossed, `${length} × ${width}, card ${card}`).toBe(false);
        }
  });

  it("keeps the mark on its lid when the lid is deeper than it is wide", () => {
    const box = tuckBox({ length: 60, width: 200, height: 40 }, 0.4);
    const round = boxSvg(box, { ...brand, shape: "circle" });
    const { top } = box.panels;
    const marks = [...round.matchAll(/<circle cx="([\d.]+)" cy="[\d.]+" r="([\d.]+)"/g)];
    const [x, r] = [Number(marks.at(-1)?.[1]), Number(marks.at(-1)?.[2])];
    expect(x - r).toBeGreaterThanOrEqual(top.x);
    expect(x + r).toBeLessThanOrEqual(top.x + top.width);
  });

  it("is as large as its room and its card", () => {
    const box = tuckBox({ length: 120, width: 80, height: 60 }, 0.5);
    expect(box.panels.front).toMatchObject({ width: 120.5, height: 60.5 });
    expect(box.panels.right.width).toBe(80.5);
    expect(box.panels.left.width).toBe(80);
    expect(box.panels.top).toMatchObject({ width: 120.5, height: 80.5 });
    expect(box.creases).toHaveLength(12);
  });

  it("goes round the thing with room to spare, in whole millimetres", () => {
    expect(insideFor({ length: 100.2, width: 80, height: 59.9999999 }, 3)).toEqual({
      length: 107,
      width: 86,
      height: 66,
    });
  });

  it("is refused when it cannot be made", () => {
    expect(boxProblem({ length: 9, width: 80, height: 60 }, 0.4)).toBeDefined();
    expect(boxProblem({ length: Number.NaN, width: 80, height: 60 }, 0.4)).toBeDefined();
    expect(boxProblem({ length: 100, width: 80, height: 60 }, 3)).toBeDefined();
    expect(() => tuckBox({ length: 0, width: 0, height: 0 }, 0.4)).toThrow(RangeError);
  });

  it("is drawn at true size, on three layers, and says it was not tried", () => {
    const box = tuckBox({ length: 120, width: 80, height: 60 }, 0.4);
    const svg = boxSvg(box, brand, ["Arduino Uno and one servo"]);
    expect(svg).toContain(`width="${Math.round(box.sheet.width * 1000) / 1000}mm"`);
    for (const name of ["print", "cut", "fold"]) expect(svg).toContain(`inkscape:label="${name}"`);
    expect(svg).toContain("Not tested by folding");
    expect(svg).toContain("Arduino Uno and one servo");
  });
});

describe("what a person typed", () => {
  it("is only ever text in a drawing", () => {
    const rude = { ...brand, name: `<script>"&\u0000` };
    for (const svg of [markSvg({ ...rude, letters: "<a>" }), labelSvg(rude, ["</svg>"])]) {
      expect(svg).not.toContain("<script");
      expect(svg).not.toContain("<a>");
      expect(svg).not.toContain("\u0000");
      expect(svg.match(/<\/svg>/g)).toHaveLength(1);
    }
  });

  it("is not drawn when it could not be kept", () => {
    const bad = { ...brand, ink: "url(https://example.com/x)" };
    expect(() => markSvg(bad)).toThrow(RangeError);
    expect(() => labelSvg(bad)).toThrow(RangeError);
    expect(() => boxSvg(tuckBox({ length: 100, width: 80, height: 60 }, 0.4), bad)).toThrow(RangeError);
  });

  it("may not put anything but a colour where a colour goes", () => {
    expect(brandProblem(brand)).toBeUndefined();
    expect(brandProblem({ ...brand, ink: "url(https://example.com/x)" })).toBeDefined();
    expect(brandProblem({ ...brand, paper: '#000000" onload="x' })).toBeDefined();
    expect(brandProblem({ ...brand, name: " " })).toBeDefined();
    expect(brandProblem({ ...brand, letters: "ABCD" })).toBeDefined();
  });
});

describe("the picture of the box", () => {
  it("has the three sides that are seen, and the name", () => {
    const svg = boxPictureSvg({ length: 100, width: 80, height: 60 }, brand);
    expect(svg).toContain('viewBox="0 0 136 84"');
    expect(svg).toContain("Desk arm");
  });
});

it("the box as a PDF is one page at true size, with its layers and words", () => {
  const box = tuckBox({ length: 100, width: 40, height: 60 }, 0.5);
  const brand = {
    name: "Desk (arm) é",
    tagline: "A & B",
    shape: "square",
    letters: "DA",
    ink: "#14285a",
    paper: "#f4f1ea",
  } as const;
  const pdf = sheetPdf(boxSvg(box, brand, [brand.tagline]));
  // The lid art is turned half round, and the turn is not mistaken for a layer.
  expect(pdf).toContain("q -1 0 0 -1 ");
  const [, width] = /\/MediaBox \[0 0 ([\d.]+)/.exec(pdf) as unknown as string[];
  expect(Number(width)).toBeCloseTo((box.sheet.width * 72) / 25.4, 2);
  expect(pdf).toContain("(Desk \\(arm\\) é) Tj");
  expect(pdf).toContain("(A & B) Tj");
  for (const name of ["print", "cut", "fold"]) expect(pdf).toContain(`/Name (${name})`);
  expect(pdf).toContain("[2 1.5] 0 d");
  // Every object is where the table says.
  const table = [...pdf.matchAll(/^(\d{10}) 00000 n/gm)].map((m) => Number(m[1]));
  table.forEach((at, i) => {
    expect(pdf.slice(at, at + 8)).toContain(`${i + 1} 0 obj`);
  });
  expect(notInPdf(["Łódź – €5", "図"])).toBe("Łź図");
});

it("an insert is drawn only where the box has room round the product", () => {
  expect(insertSvg({ length: 120, width: 90, height: 80 }, { length: 100, width: 70 })).toContain('id="cut"');
  expect(insertSvg({ length: 100, width: 70, height: 80 }, { length: 100, width: 70 })).toBeUndefined();
});

it("draws a mark of paths, in a drawing and in a PDF, and refuses anything else in one", () => {
  const drawn: Brand = {
    ...brand,
    accent: "#ff8800",
    mark: [{ d: "M0 0 L100 0 Q100 100 50 100 Z", tone: "accent" }],
  };
  expect(markShapes(drawn, 10, 10, 50)).toBe('<path d="M10 10L60 10Q60 60 35 60Z" fill="#ff8800"/>');
  expect(sheetPdf(labelSvg(drawn))).toMatch(/ m [\d. ]+ l [\d. ]+ c h f/);
  for (const d of ['M0 0"/><script>', "M0", "L0 0", "M0 0 h5"])
    expect(brandProblem({ ...brand, mark: [{ d, tone: "ink" }] })).toBeDefined();
});

describe("the brand kit", () => {
  it("draws every piece from the look, with the person's words made safe", () => {
    const odd = { ...brand, name: "<A & B>" };
    const drawn = Object.values({ ...printed(odd, "a@b.example"), ...inUse(odd) });
    for (const svg of drawn) expect(svg).not.toMatch(/<A|NaN|undefined/);
    expect(tints("#000000")).toEqual(["#cccccc", "#999999", "#666666", "#333333", "#000000", "#000000"]);
  });
});
