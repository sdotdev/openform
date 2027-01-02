// What is worked out from a look without drawing it: its variants, how well its
// colours read, and the page of rules that goes with the exported files.

import { FONTS, type Brand as Look } from "@openform/brand";
import type { BrandFile } from "@openform/contracts";

/** For where only one ink can be printed. */
export const oneColour = (look: Look): Look => ({ ...look, ink: "#000000", paper: "#ffffff", accent: "#000000" });

/** For a dark background. */
export const reversed = (look: Look): Look => ({ ...look, ink: look.paper, paper: look.ink });

/** The contrast of two #rrggbb colours, from 1 to 21, as WCAG reckons it. */
export function contrast(one: string, two: string): number {
  const light = (colour: string) => {
    const [r = 0, g = 0, b = 0] = [1, 3, 5].map((i) => {
      const c = Number.parseInt(colour.slice(i, i + 2), 16) / 255;
      return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const [a, b] = [light(one), light(two)];
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

export function brandNotes(file: BrandFile): string {
  const part = (title: string, words: string | undefined) => (words ? `## ${title}\n\n${words}\n\n` : "");
  return `# ${file.name}\n\n${part("Line under the name", file.tagline)}${part("What it is", file.story)}${part(
    "Who it is for",
    file.audience,
  )}${part("How it speaks", file.voice)}${part("The idea", file.idea)}## Colours\n\n- Main: ${file.ink}\n- Background: ${
    file.paper
  }\n${file.accent ? `- Accent: ${file.accent}\n` : ""}\n## Type\n\n${FONTS[file.type_style ?? "sans"]}\n\n## Logo\n\nUse logo-with-name.svg where there is room and logo.svg where there is not. Use logo-one-colour.svg for one ink, and logo-reversed.svg on the main colour. Keep clear space of a quarter of the mark round it.\n`;
}
