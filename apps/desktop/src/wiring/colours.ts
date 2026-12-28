// How each wire looks in the drawing. The list says it in words too, so nobody needs to see the colour.
import type { Wire } from "@openform/contracts";
import type { Net } from "./nets";

export interface Look {
  /** The name of a colour in colours.css. */
  colour: string;
  /** For an SVG line. A solid line has the colour that the record gives the real wire. */
  dash?: string;
  words: string;
}

/** What people write, and the name in colours.css. */
export const KNOWN: Record<string, string> = {
  black: "black",
  grey: "grey",
  gray: "grey",
  white: "white",
  red: "red",
  blue: "blue",
  green: "green",
  yellow: "yellow",
  orange: "orange",
  purple: "purple",
  violet: "purple",
  brown: "brown",
  teal: "teal",
  cyan: "teal",
  turquoise: "teal",
  pink: "pink",
  magenta: "pink",
};
/** Those that can be chosen, in the order of the list. */
export const COLOURS = [...new Set(Object.values(KNOWN))];

const SIGNALS = ["blue", "green", "orange", "purple", "teal", "pink"];
const LINES = [
  ["dashed", "10 4"],
  ["dotted", "2 4"],
  ["dashed and dotted", "10 4 2 4"],
] as const;

/**
 * By the id of the wire. One without a colour in its record gets one here, the same for its whole net, with a
 * broken line: grey for a ground and red for a supply. After 18 other nets, looks come again.
 */
export function looksOf(nets: Net[]): Map<Wire["id"], Look> {
  const count = { grey: 0, red: 0, signal: 0 };
  return new Map(
    nets.flatMap(({ ground, source, wires }) => {
      let made: Look | undefined;
      const make = (): Look => {
        const nth = count[ground ? "grey" : source ? "red" : "signal"]++;
        const colour = ground ? "grey" : source ? "red" : (SIGNALS[nth % SIGNALS.length] as string);
        const round = ground || source ? nth : Math.floor(nth / SIGNALS.length);
        const [words, dash] = LINES[round % LINES.length] as (typeof LINES)[number];
        return { colour, dash, words: `${colour}, ${words}` };
      };
      return wires.map((wire): [string, Look] => {
        const said = wire.colour?.trim() ?? "";
        const name = said.toLowerCase();
        const colour = Object.hasOwn(KNOWN, name) && KNOWN[name];
        if (colour) return [wire.id, { colour, words: said }];
        made ??= make();
        return [wire.id, said ? { ...made, words: `${said}, drawn ${made.words}` } : made];
      });
    }),
  );
}
