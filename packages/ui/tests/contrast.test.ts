// Checks the token pairs that carry text or mark a control, in both themes.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const css = readFileSync(new URL("../src/tokens.css", import.meta.url), "utf8");

function tokens(selector: string): Record<string, string> {
  const block = css.slice(css.indexOf(`${selector} {`)).split("}")[0] ?? "";
  return Object.fromEntries([...block.matchAll(/--([a-z-]+):\s*(#[0-9a-f]{6})/g)].map((m) => [m[1], m[2]]));
}

function luminance(hex: string) {
  const [r, g, b] = [1, 3, 5].map((at) => {
    const c = Number.parseInt(hex.slice(at, at + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function ratio(a: string, b: string) {
  const [high, low] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (high + 0.05) / (low + 0.05);
}

const surfaces = ["background", "surface", "card", "popover"];
const text: [string, string[]][] = [
  ["foreground", [...surfaces, "muted", "accent"]],
  ["muted-foreground", [...surfaces, "muted", "accent"]],
  ["primary-foreground", ["primary"]],
  ["primary-ink", [...surfaces, "muted"]],
  ["destructive", surfaces],
  ["status-ok", [...surfaces, "status-ok-soft"]],
  ["status-warn", [...surfaces, "status-warn-soft"]],
  ["status-clash", [...surfaces, "status-clash-soft"]],
  ["status-info", [...surfaces, "status-info-soft"]],
];
// Field borders and the focus ring must be seen (WCAG 1.4.11).
const controls: [string, string[]][] = [
  ["input", surfaces],
  ["ring", surfaces],
  // The lines of a drawing carry meaning too.
  ["line", surfaces],
  ["ink", surfaces],
];

describe.each([":root", ".dark"])("%s", (selector) => {
  const t = tokens(selector);
  const check = (pairs: [string, string[]][], least: number) => {
    for (const [front, backs] of pairs) {
      for (const back of backs) {
        const [a, b] = [t[front], t[back]];
        expect(a && b, `${front} and ${back} are both set`).toBeTruthy();
        expect(ratio(a as string, b as string), `${front} on ${back}`).toBeGreaterThanOrEqual(least);
      }
    }
  };
  it("keeps text readable", () => check(text, 4.5));
  it("keeps controls visible", () => check(controls, 3));
});
