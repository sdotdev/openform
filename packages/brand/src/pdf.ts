// The box as a PDF at its true size. It reads only what `print.ts` writes
// (polygon, path of M L C Q Z, rect, circle, line, text and a half turn), so the two files cannot differ in
// layout. It is not a reader for other SVG.

// Widths of Helvetica and Helvetica Bold from space to tilde, for a size of 1000.
const REGULAR =
  "278 278 355 556 556 889 667 191 333 333 389 584 278 333 278 278 556 556 556 556 556 556 556 556 556 556 278 278 584 584 584 556 1015 667 667 722 722 667 611 778 722 278 500 667 556 833 722 778 667 778 722 667 611 722 667 944 667 667 611 278 278 278 469 556 333 556 556 500 556 556 278 556 556 222 222 500 222 833 556 556 556 556 333 500 278 556 500 722 500 500 500 334 260 334 584";
const BOLD =
  "278 333 474 556 556 889 722 238 333 333 389 584 278 333 278 278 556 556 556 556 556 556 556 556 556 556 333 333 584 584 584 611 975 722 722 722 722 667 611 778 722 278 556 722 611 833 722 778 667 778 722 667 611 722 667 944 667 667 611 333 278 333 584 556 333 556 611 556 611 556 333 611 611 278 278 556 278 889 611 611 611 611 389 556 333 611 556 778 556 556 500 389 280 389 584";

// The letters of Windows-1252 that are not at their own number.
const MOVED = new Map(
  [..."€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ"].map((letter, i) => [
    letter,
    [
      128, 130, 131, 132, 133, 134, 135, 136, 137, 138, 139, 140, 142, 145, 146, 147, 148, 149, 150, 151, 152, 153, 154,
      155, 156, 158, 159,
    ][i] as number,
  ]),
);

/** The number of a letter in the PDF's own fonts, or nothing when they do not have it. */
function code(letter: string): number | undefined {
  const point = letter.codePointAt(0) as number;
  return (point >= 32 && point < 127) || (point >= 160 && point < 256) ? point : MOVED.get(letter);
}

/** The letters in these words that a PDF made here cannot show, each once. */
export const notInPdf = (words: readonly string[]) =>
  [...new Set([...words.join("").normalize("NFC")].filter((letter) => code(letter) === undefined))].join("");

const f = (value: number) => String(Math.round(value * 1000) / 1000);

const rgb = (colour: string) => [1, 3, 5].map((i) => f(Number.parseInt(colour.slice(i, i + 2), 16) / 255)).join(" ");

/** A rectangle with round corners (a circle when the radius is half of each side). */
function round(x: number, y: number, w: number, h: number, r: number) {
  const k = r * 0.5523;
  const [right, bottom] = [x + w, y + h];
  return [
    `${f(x + r)} ${f(y)} m ${f(right - r)} ${f(y)} l`,
    `${f(right - r + k)} ${f(y)} ${f(right)} ${f(y + r - k)} ${f(right)} ${f(y + r)} c ${f(right)} ${f(bottom - r)} l`,
    `${f(right)} ${f(bottom - r + k)} ${f(right - r + k)} ${f(bottom)} ${f(right - r)} ${f(bottom)} c ${f(x + r)} ${f(bottom)} l`,
    `${f(x + r - k)} ${f(bottom)} ${f(x)} ${f(bottom - r + k)} ${f(x)} ${f(bottom - r)} c ${f(x)} ${f(y + r)} l`,
    `${f(x)} ${f(y + r - k)} ${f(x + r - k)} ${f(y)} ${f(x + r)} ${f(y)} c h`,
  ].join(" ");
}

/** The path of a drawn mark. A curve of one handle is written as one of two, which is all a PDF has. */
function curves(d: string): string {
  let at = [0, 0];
  let start = at;
  return [...d.matchAll(/([MLCQZ])([^MLCQZ]*)/g)]
    .flatMap(([, command, rest = ""]) => {
      if (command === "Z") {
        at = start;
        return ["h"];
      }
      const figures = rest.split(" ").map(Number);
      const out: string[] = [];
      const each = command === "C" ? 6 : command === "Q" ? 4 : 2;
      for (let i = 0; i < figures.length; i += each) {
        let points = figures.slice(i, i + each);
        if (command === "Q") {
          const [hx = 0, hy = 0, x = 0, y = 0] = points;
          const [fx = 0, fy = 0] = at;
          points = [
            fx + (2 / 3) * (hx - fx),
            fy + (2 / 3) * (hy - fy),
            x + (2 / 3) * (hx - x),
            y + (2 / 3) * (hy - y),
            x,
            y,
          ];
        }
        // Points after the first of an M are lines.
        const op = command === "C" || command === "Q" ? "c" : command === "M" && i === 0 ? "m" : "l";
        out.push(`${points.map(f).join(" ")} ${op}`);
        at = points.slice(-2);
        if (op === "m") start = at;
      }
      return out;
    })
    .join(" ");
}

const plain = (text: string) =>
  text.replaceAll("&lt;", "<").replaceAll("&gt;", ">").replaceAll("&quot;", '"').replaceAll("&amp;", "&");

function words(attributes: Record<string, string>, text: string) {
  const bold = Number(attributes["font-weight"]) >= 600;
  const widths = (bold ? BOLD : REGULAR).split(" ").map(Number);
  const letters = [...plain(text).normalize("NFC")];
  // An accented letter is as wide as the letter under the accent.
  const wide = letters.reduce((sum, l) => sum + (widths[l.normalize("NFD").charCodeAt(0) - 32] ?? 556), 0);
  const size = Number(attributes["font-size"]);
  const bytes = letters.map((l) => String.fromCharCode(code(l) ?? 63)).join("");
  const x = Number(attributes.x) - (wide * size) / 2000;
  return `BT /${bold ? "B" : "R"} ${f(size)} Tf ${rgb(attributes.fill as string)} rg 1 0 0 -1 ${f(x)} ${attributes.y} Tm (${bytes.replace(/[\\()]/g, "\\$&")}) Tj ET`;
}

/**
 * A sheet written by `print.ts` as a PDF of one page at the same size, with its
 * layers. The answer is a string of bytes, one for each character.
 */
export function sheetPdf(svg: string): string {
  const [, width, height] = /viewBox="0 0 ([\d.]+) ([\d.]+)"/.exec(svg) as unknown as string[];
  const point = 72 / 25.4;
  const page = [Number(width) * point, Number(height) * point];
  const layers: string[] = [];
  // From here all figures are millimetres from the top left, as in the drawing.
  const out = [`${f(point)} 0 0 ${f(-point)} 0 ${f(page[1] as number)} cm`];
  let lines = false;
  // Which open groups are half turns: the rest are layers.
  const turns: boolean[] = [];
  for (const [, closing, tag, raw, text] of svg.matchAll(/<(\/?)(\w+)([^<>]*)>([^<]*)/g)) {
    const a = Object.fromEntries([...(raw as string).matchAll(/([\w:-]+)="([^"]*)"/g)].map((m) => [m[1], m[2]]));
    const at = (name: string) => Number(a[name] ?? 0);
    if (tag === "g") {
      const turn = /^rotate\(180 ([\d.]+) ([\d.]+)\)$/.exec(a.transform ?? "");
      if (closing) out.push(turns.pop() ? "Q" : "Q EMC");
      else if (turn) {
        turns.push(true);
        out.push(`q -1 0 0 -1 ${f(2 * Number(turn[1]))} ${f(2 * Number(turn[2]))} cm`);
      } else {
        turns.push(false);
        layers.push(a.id as string);
        out.push(`/OC /L${layers.length - 1} BDC q`);
        lines = a.fill === "none";
        if (lines) {
          const dash = a["stroke-dasharray"] ?? "";
          out.push(`${rgb(a.stroke as string)} RG ${a["stroke-width"]} w [${dash}] 0 d`);
        }
      }
      continue;
    }
    if (closing) continue;
    const fill = (path: string) => out.push(lines ? `${path} S` : `${rgb(a.fill as string)} rg ${path} f`);
    if (tag === "polygon") {
      const points = (a.points as string).split(" ").map((p) => p.replace(",", " "));
      fill(`${points[0]} m ${points.slice(1).join(" l ")} l h`);
    } else if (tag === "path") fill(curves(a.d as string));
    else if (tag === "rect") fill(round(at("x"), at("y"), at("width"), at("height"), at("rx")));
    else if (tag === "circle") fill(round(at("cx") - at("r"), at("cy") - at("r"), 2 * at("r"), 2 * at("r"), at("r")));
    else if (tag === "line") fill(`${a.x1} ${a.y1} m ${a.x2} ${a.y2} l`);
    else if (tag === "text") out.push(words(a as Record<string, string>, text as string));
  }

  const content = out.join("\n");
  const font = (name: string) => `<< /Type /Font /Subtype /Type1 /BaseFont /${name} /Encoding /WinAnsiEncoding >>`;
  const groups = layers.map((_, i) => `${7 + i} 0 R`);
  const objects = [
    `<< /Type /Catalog /Pages 2 0 R /ViewerPreferences << /PrintScaling /None >> /OCProperties << /OCGs [${groups.join(" ")}] /D << /Order [${groups.join(" ")}] >> >> >>`,
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${page.map(f).join(" ")}] /Contents 4 0 R /Resources << /Font << /R 5 0 R /B 6 0 R >> /Properties << ${groups.map((g, i) => `/L${i} ${g}`).join(" ")} >> >> >>`,
    `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
    font("Helvetica"),
    font("Helvetica-Bold"),
    ...layers.map((name) => `<< /Type /OCG /Name (${name}) >>`),
  ];
  let file = "%PDF-1.5\n";
  const starts = objects.map((object, i) => {
    const start = file.length;
    file += `${i + 1} 0 obj\n${object}\nendobj\n`;
    return start;
  });
  const table = starts.map((start) => `${String(start).padStart(10, "0")} 00000 n \n`).join("");
  return `${file}xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${table}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${file.length}\n%%EOF\n`;
}
