// A wire that is tied along the moving pieces of an example, so that it bends with them.
type Point = [number, number, number];

/** A way point, and the piece it is tied to. One with no piece stays where it is. */
export type Tie = [at: Point, on?: string];

/** A wire from `from` to `to` through the ties in that order, as the examples list their wires. */
export function tied(from: string, to: string, colour: string, way: Tie[]) {
  const wire: [string, string, string, Point[], (string | null)[]] = [
    from,
    to,
    colour,
    way.map(([at]) => at),
    way.map(([, on]) => on ?? null),
  ];
  return wire;
}
