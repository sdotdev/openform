// What a person chooses about the look of a product, and the mark made of it.
import { line, n } from "./svg.ts";

export const SHAPES = ["circle", "square", "hexagon"] as const;
export type Shape = (typeof SHAPES)[number];

export const FONTS = {
  sans: "Geist, sans-serif",
  serif: "Georgia, 'Times New Roman', serif",
  rounded: "ui-rounded, 'Arial Rounded MT Bold', 'Trebuchet MS', sans-serif",
  mono: "ui-monospace, 'Courier New', monospace",
} as const;

/** One filled piece of a drawn mark, in a square from 0 to 100. */
export type MarkPath = { d: string; tone: "ink" | "paper" | "accent" };

export type Brand = {
  /** A drawn mark, in place of the shape and letters. */
  mark?: readonly MarkPath[];
  /** A second colour, as #rrggbb. */
  accent?: string;
  type_style?: keyof typeof FONTS;
  name: string;
  tagline: string;
  shape: Shape;
  /** One to three letters inside the shape. */
  letters: string;
  /** The colour of the shape and of the text on the paper, as #rrggbb. */
  ink: string;
  /** The colour of the box and of the letters in the shape, as #rrggbb. */
  paper: string;
};

const FIGURES = { M: 2, L: 2, C: 6, Q: 4, Z: 0 } as const;

/** The path made `scale` times as big and put at x, y. Nothing when it is not only M, L, C, Q and Z. */
function moved(d: string, x: number, y: number, scale: number): string | undefined {
  if (d.length > 3000 || !/^M[MLCQZ\d ,.-]*$/.test(d)) return undefined;
  const out: string[] = [];
  for (const [, command, rest = ""] of d.matchAll(/([MLCQZ])([^MLCQZ]*)/g)) {
    const figures = rest.split(/[ ,]+/).filter(Boolean);
    const each = FIGURES[command as keyof typeof FIGURES];
    const whole = each === 0 ? figures.length === 0 : figures.length > 0 && figures.length % each === 0;
    if (!whole || !figures.every((f) => /^-?(\d+|\d*\.\d+)$/.test(f))) return undefined;
    // Every figure of these commands is one of a point: across, then down.
    out.push(`${command}${figures.map((f, i) => n((i % 2 ? y : x) + Number(f) * scale)).join(" ")}`);
  }
  return out.join("");
}

/** Why the choices cannot be drawn, in words for the person, or nothing. */
export function brandProblem(brand: Brand): string | undefined {
  if (!brand.name.trim()) return "The product needs a name.";
  if ([...brand.name].length > 60) return "The name can have 60 characters at most.";
  if ([...brand.tagline].length > 80) return "The line under the name can have 80 characters at most.";
  if ([...brand.letters].length > 3) return "The mark can have 3 letters at most.";
  if (!SHAPES.includes(brand.shape)) return "The mark has a shape that openform does not know.";
  const mark = brand.mark ?? [];
  if (mark.length > 24 || mark.some((piece) => moved(piece.d, 0, 0, 1) === undefined))
    return "The drawn mark holds something openform cannot draw.";
  // Nothing but a plain colour goes into a drawing: never a link or a style.
  if (![brand.ink, brand.paper, brand.accent || brand.ink].every((c) => /^#[0-9a-f]{6}$/i.test(c)))
    return "A colour is written as #rrggbb.";
  return undefined;
}

/** The mark in a square of `size` whose top left corner is at x, y. */
export function markShapes(brand: Brand, x: number, y: number, size: number): string {
  // Every drawing has the mark, so no other choices than good ones are ever drawn.
  const problem = brandProblem(brand);
  if (problem) throw new RangeError(problem);
  if (brand.mark?.length) {
    const tones = { ink: brand.ink, paper: brand.paper, accent: brand.accent || brand.ink };
    return brand.mark
      .map((piece) => `<path d="${moved(piece.d, x, y, size / 100)}" fill="${tones[piece.tone] ?? brand.ink}"/>`)
      .join("");
  }
  const middle = { x: x + size / 2, y: y + size / 2 };
  const r = size / 2;
  const shape =
    brand.shape === "circle"
      ? `<circle cx="${n(middle.x)}" cy="${n(middle.y)}" r="${n(r)}" fill="${brand.ink}"/>`
      : brand.shape === "square"
        ? `<rect x="${n(x)}" y="${n(y)}" width="${n(size)}" height="${n(size)}" rx="${n(size * 0.22)}" fill="${brand.ink}"/>`
        : `<polygon points="${[0, 1, 2, 3, 4, 5]
            .map((i) => {
              const a = (Math.PI / 3) * i - Math.PI / 2;
              return `${n(middle.x + r * Math.cos(a))},${n(middle.y + r * Math.sin(a))}`;
            })
            .join(" ")}" fill="${brand.ink}"/>`;
  const count = [...brand.letters].length;
  const letter = size * (count > 2 ? 0.3 : 0.42);
  return (
    shape +
    line(
      brand.letters,
      middle.x,
      middle.y + letter * 0.36,
      letter,
      size * 0.8,
      brand.paper,
      700,
      FONTS[brand.type_style ?? "sans"],
    )
  );
}

/** The mark alone, as a square file: the product's icon. */
export function markSvg(brand: Brand, pixels = 512): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${n(pixels)}" height="${n(pixels)}" viewBox="0 0 512 512">${markShapes(brand, 0, 0, 512)}</svg>`;
}
