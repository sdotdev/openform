// What the wires join, read from the records alone: the picture, the list and the files for other programs use this.
import type { Instance, Part, Pin, PinAt, PinRole, Project, Wire } from "@openform/contracts";

export type PinKey = string;
export const pinKey = ({ instance_id, pin_id }: PinAt): PinKey => JSON.stringify([instance_id, pin_id]);

export interface Joined {
  at: PinAt;
  piece: Instance;
  part: Part;
  pin: Pin;
  /** Nothing is wired to this pin itself. It is one with another pin inside its part. */
  inside: boolean;
}

/** Pins that are one for the current, through wires and inside parts. */
export interface Net {
  /** The same as long as the same pins are in it. */
  id: PinKey;
  name: string;
  /** What decides its voltage. A net can be both, and that is a short circuit. */
  ground: boolean;
  source: boolean;
  pins: Joined[];
  wires: Wire[];
}

/** Which one of its pins a net is called after. */
const FIRST: PinRole[] = ["ground", "source", "output", "input_or_output", "supply", "input", "passive"];

/** Every net that has a wire. Those of the supplies come first, and then by name. */
export function netsOf(project: Project): Net[] {
  const parts = new Map(project.parts.map((p) => [p.id, p]));
  const all = new Map<PinKey, Joined>();
  const wired = new Set(project.wires.flatMap((w) => [pinKey(w.from), pinKey(w.to)]));
  const up = new Map<PinKey, PinKey>();
  const top = (key: PinKey) => {
    let at = key;
    for (let next = up.get(at); next !== undefined; next = up.get(at)) at = next;
    return at;
  };
  const join = (a: PinKey, b: PinKey) => {
    const [one, two] = [top(a), top(b)];
    if (one !== two) up.set(one, two);
  };
  for (const piece of project.instances) {
    const part = parts.get(piece.part_id);
    if (!part) continue;
    const key = (pin_id: string) => pinKey({ instance_id: piece.id, pin_id });
    for (const pin of part.pins) {
      const at = { instance_id: piece.id, pin_id: pin.id };
      all.set(key(pin.id), { at, piece, part, pin, inside: !wired.has(key(pin.id)) });
    }
    for (const [first, ...rest] of part.joined_pins)
      for (const pin of rest) if (first !== undefined) join(key(first), key(pin));
  }
  for (const wire of project.wires) join(pinKey(wire.from), pinKey(wire.to));

  const nets = new Map<PinKey, { pins: Joined[]; wires: Wire[] }>();
  for (const wire of project.wires) {
    const net = nets.get(top(pinKey(wire.from))) ?? { pins: [], wires: [] };
    net.wires.push(wire);
    nets.set(top(pinKey(wire.from)), net);
  }
  for (const [key, joined] of all) nets.get(top(key))?.pins.push(joined);

  const found = [...nets.values()].flatMap(({ pins, wires }) => {
    const ranked = [...pins].sort((a, b) => FIRST.indexOf(a.pin.role) - FIRST.indexOf(b.pin.role));
    const [first] = ranked;
    if (!first) return [];
    const has = (role: PinRole) => pins.some((p) => p.pin.role === role);
    const id = pins.map((p) => pinKey(p.at)).sort()[0] as PinKey;
    return [{ id, name: nameOf(first), ground: has("ground"), source: has("source"), pins: ranked, wires }];
  });
  const rank = (net: Net) => (net.ground ? 0 : net.source ? 1 : 2);
  found.sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name, "en", { numeric: true }));
  return apart(found);
}

/** Such as "Uno ~9". */
export const nameOf = ({ piece, pin }: Pick<Joined, "piece" | "pin">) => `${piece.name} ${pin.label}`;

/** Two pins of a part can have the same label, such as both GND of a board. Then the nets are told apart by a number. */
function apart(nets: Net[]): Net[] {
  const seen = new Map<string, number>();
  const taken = new Set(nets.map((n) => n.name));
  return nets.map((net) => {
    let n = (seen.get(net.name) ?? 0) + 1;
    seen.set(net.name, n);
    if (n === 1) return net;
    while (taken.has(`${net.name} (${n})`)) n += 1;
    taken.add(`${net.name} (${n})`);
    return { ...net, name: `${net.name} (${n})` };
  });
}

/** Pieces that have pins, and no wire on any of them. */
export function notWired(project: Project): Instance[] {
  const wired = new Set(project.wires.flatMap((w) => [w.from.instance_id, w.to.instance_id]));
  const pinned = new Set(project.parts.filter((p) => p.pins.length > 0).map((p) => p.id));
  return project.instances.filter((i) => pinned.has(i.part_id) && !wired.has(i.id));
}
