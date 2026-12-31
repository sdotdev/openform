// Real things keep their real colours here, in either theme. The names are those of colours.css.
import { KNOWN } from "../../wiring/colours";

export const real = (name: string) => `var(--real-${name})`;

/** The colour of a wire as its record words it, and blue where it says none that is known. */
export function wireColour(word: string | undefined): string {
  const name = word?.trim().toLowerCase() ?? "";
  // A black wire is drawn a shade lighter, as true black is lost on a dark ground.
  if (name === "black") return real("wire-black");
  return real((Object.hasOwn(KNOWN, name) && KNOWN[name]) || "blue");
}
