// Joining two pins by hand in the drawing: what may be joined, which colour a new wire gets, and where the
// arrow keys go.
import type { PinAt, Project } from "@openform/contracts";
import type { WireCheck } from "@openform/twin";
import { broughtBy, refused } from "./Change";
import type { Picture } from "./layout";
import { netsOf, type PinKey, pinKey } from "./nets";

/** What a wire from the first pin to another would be. */
export interface Would {
  /** Why it cannot be. */
  no?: string;
  /** The problems that it would bring. It may still be made, after a second press. */
  brings: string[];
}

export const atOf = (key: PinKey): PinAt => {
  const [instance_id, pin_id] = JSON.parse(key) as [string, string];
  return { instance_id, pin_id };
};

/** The same answers as the lists give, for every pin that is drawn. */
export function judged(project: Project, picture: Picture, from: PinKey, now: WireCheck["problems"]) {
  return new Map<PinKey, Would>(
    picture.pieces.flatMap((piece) =>
      piece.pins.map((pin): [PinKey, Would] => {
        const key = pinKey({ instance_id: piece.id, pin_id: pin.id });
        const ends: [PinAt, PinAt] = [atOf(from), atOf(key)];
        const no = refused(project, ends);
        return [key, no ? { no, brings: [] } : { brings: broughtBy(project, { from: ends[0], to: ends[1] }, now) }];
      }),
    ),
  );
}

const SIGNALS = ["yellow", "green", "blue", "orange", "white", "purple"];

/** Black for a ground and red for a supply, as people wire. Another gets the signal colour used least. */
export function colourFor(project: Project, from: PinAt, to: PinAt): string {
  const ends = new Set([pinKey(from), pinKey(to)]);
  const with_ = { ...project, wires: [...project.wires, { id: "new", from, to }] };
  const net = netsOf(with_).find((n) => n.pins.some((p) => ends.has(pinKey(p.at))));
  if (net?.ground) return "black";
  if (net?.source) return "red";
  const used = (colour: string) => project.wires.filter((w) => w.colour?.toLowerCase() === colour).length;
  return [...SIGNALS].sort((a, b) => used(a) - used(b))[0] as string;
}

export type Way = "ArrowUp" | "ArrowDown" | "ArrowLeft" | "ArrowRight";

/** The pin that an arrow key leads to: the nearest that way, and rather straight ahead than to a side. */
export function nextPin(picture: Picture, from: PinKey, way: Way): PinKey {
  const all = picture.pieces.flatMap((piece) =>
    piece.pins.map((pin) => ({ key: pinKey({ instance_id: piece.id, pin_id: pin.id }), x: pin.x, y: pin.y })),
  );
  const here = all.find((p) => p.key === from);
  if (!here) return from;
  const down = way === "ArrowUp" || way === "ArrowDown";
  const sign = way === "ArrowUp" || way === "ArrowLeft" ? -1 : 1;
  let best = { key: from, far: Number.POSITIVE_INFINITY };
  for (const pin of all) {
    const ahead = sign * (down ? pin.y - here.y : pin.x - here.x);
    const aside = Math.abs(down ? pin.x - here.x : pin.y - here.y);
    const far = ahead + aside * 3;
    if (ahead > 0 && far < best.far) best = { key: pin.key, far };
  }
  return best.key;
}
