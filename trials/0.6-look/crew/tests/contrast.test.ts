import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (f: string) => readFileSync(new URL(f, import.meta.url), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
const vars = (css: string, selector: string) => {
  const block = css.split(`${selector} {`)[1]!.split("}")[0]!;
  return Object.fromEntries([...block.matchAll(/--([\w-]+):\s*(#[0-9a-f]{6})/gi)].map((m) => [m[1]!, m[2]!]));
};
const crew = read("../src/crew-tokens.css");
// Once the app shell is merged beside this package, its real values are checked too.
const app = new URL("../../app/src/tokens.css", import.meta.url);
const looks = { demo: read("../demo/tokens.css"), ...(existsSync(app) && { app: read(app.href) }) };
const themes = Object.entries(looks).flatMap(([name, look]) => {
  const light = { ...vars(crew, ":root"), ...vars(look, ":root") };
  const dark = { ...light, ...vars(crew, ".dark"), ...vars(look, ".dark") };
  return [[`${name}, light`, light], [`${name}, dark`, dark]] as [string, Record<string, string>][];
});

const luminance = (hex: string) =>
  [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
    .reduce((sum, c, i) => sum + c * [0.2126, 0.7152, 0.0722][i]!, 0);
const contrast = (a: string, b: string) => {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p) as [number, number];
  return (x + 0.05) / (y + 0.05);
};

const agents = ["lead", "mechanical", "electronics", "firmware", "software", "brand", "packaging", "tester"];
const surfaces = ["background", "card", "popover"];

describe.each(themes)("%s", (_, t) => {
  it.each(agents)("%s: words on it reach 4.5, its shape on every surface reaches 3", (a) => {
    expect(contrast(t["crew-ink"]!, t[`crew-${a}`]!)).toBeGreaterThanOrEqual(4.5);
    for (const s of surfaces) expect(contrast(t[`crew-${a}`]!, t[s]!), s).toBeGreaterThanOrEqual(3);
  });
  it.each(["status-clash", "status-warn", "status-ok", "foreground", "muted-foreground"])("%s is readable text", (c) => {
    for (const s of [...surfaces, "muted"]) expect(contrast(t[c]!, t[s]!), s).toBeGreaterThanOrEqual(4.5);
  });
  it("focus ring and control borders reach 3", () => {
    for (const s of surfaces) for (const c of ["ring", "input"]) expect(contrast(t[c]!, t[s]!), `${c} on ${s}`).toBeGreaterThanOrEqual(3);
  });
});
