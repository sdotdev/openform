// Small helpers to write SVG. All text in it comes from a person or an agent, so
// it is escaped here and nowhere else.

/** A length in the drawing, without the noise of binary fractions. */
export const n = (value: number) => String(Math.round(value * 1000) / 1000);

export function escaped(text: string): string {
  return (
    text
      // Control characters are not allowed in XML at all.
      // biome-ignore lint/suspicious/noControlCharactersInRegex: that is what is taken out.
      .replace(/[\u0000-\u001f\u007f\ud800-\udfff\ufffe\uffff]/gu, " ")
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;")
  );
}

/** One line of text, centred on x. It is made smaller when it would be wider than `room`. */
export function line(
  text: string,
  x: number,
  y: number,
  size: number,
  room: number,
  fill: string,
  weight = 400,
  family = "Geist, sans-serif",
): string {
  // About the width of a letter of the app's font, for each unit of its size.
  const wide = [...text].length * size * 0.56;
  const fitted = wide > room ? (size * room) / wide : size;
  return `<text x="${n(x)}" y="${n(y)}" font-family="${family}" font-size="${n(fitted)}" font-weight="${weight}" text-anchor="middle" fill="${fill}">${escaped(text)}</text>`;
}
