// Wires from a SKiDL script. The records stay the only source: a script is read into what it would change, and only
// the user's press writes it (record 0042).
import type { Instance, Part, PinAt, PinRole, Project, Quantity, Wire } from "@openform/contracts";
import { type Circuit, CircuitBox, type GivenPiece, type NewPart, ScriptProblem } from "@openform/script";
import { type PinKey, pinKey } from "./nets";

/** Runs scripts. Tests have one of their own. */
export type Circuits = Pick<CircuitBox, "run" | "end">;

export function newCircuits(): Circuits {
  return new CircuitBox(async () => (await import("@openform/script/app")).load("circuits"));
}

/** One for the whole app, which gives each project a Python of its own like the one for shapes. */
export const circuits: Circuits = newCircuits();

/** What a script would change. Nothing of it is in the project yet. */
export interface Proposal {
  parts: Part[];
  instances: Instance[];
  wires: Wire[];
  /** Wires that are there, between pieces that the script speaks of, and that it does not have. */
  others: Wire[];
  notes: string[];
}

/** The pieces that a wire can go to, as a script finds them. */
export function piecesOf({ parts, instances }: Project): GivenPiece[] {
  const byId = new Map(parts.map((p) => [p.id, p]));
  return instances.flatMap(({ id, name, part_id }) => {
    const pins = byId.get(part_id)?.pins ?? [];
    return pins.length ? [{ id, name, pins: pins.map((pin) => ({ id: pin.id, label: pin.label })) }] : [];
  });
}

/** Which pins are one. */
class Groups {
  readonly #up = new Map<PinKey, PinKey>();
  of(key: PinKey): PinKey {
    let at = key;
    for (let next = this.#up.get(at); next !== undefined; next = this.#up.get(at)) {
      // Each step hangs a pin one higher, so that the way stays short however many pins are one.
      const above = this.#up.get(next);
      if (above !== undefined) this.#up.set(at, above);
      at = next;
    }
    return at;
  }
  /** Says whether they were apart before. */
  join(a: PinKey, b: PinKey): boolean {
    const [one, two] = [this.of(a), this.of(b)];
    if (one !== two) this.#up.set(one, two);
    return one !== two;
  }
}

/** Which pin of a net the wires go out from: the one that sets its voltage, if there is one. */
const FIRST: PinRole[] = ["ground", "source", "output", "input_or_output", "supply", "input", "passive"];

/** What the common parts are called in plain words. */
const NAMES: Record<string, string> = {
  R: "Resistor",
  R_Small: "Resistor",
  R_US: "Resistor",
  C: "Capacitor",
  C_Small: "Capacitor",
  C_Polarized: "Capacitor with a plus side",
  C_Polarized_Small: "Capacitor with a plus side",
  CP: "Capacitor with a plus side",
  L: "Coil",
  D: "Diode",
  D_Schottky: "Schottky diode",
  D_Zener: "Zener diode",
  Battery_Cell: "Battery cell",
  R_Potentiometer: "Potentiometer",
  R_Photo: "Light sensor",
  SW_Push: "Push button",
  SW_SPST: "Switch",
  SW_SPDT: "Changeover switch",
};

const OHMS = /^(\d+(?:\.\d+)?)\s*(k|M)?\s*(?:Ω|ohms?|R)?$/i;

/** Such as 4700 for "4.7k". Undefined for anything that can be read in two ways. */
export function ohmsOf(value: string): number | undefined {
  const [, number, times] = OHMS.exec(value.trim()) ?? [];
  // A small m could be a thousandth.
  if (number === undefined || times === "m") return undefined;
  return Number(number) * (times === undefined ? 1 : times === "M" ? 1e6 : 1e3);
}

const unknown = (reason: string) => ({ state: "unknown", reason }) as const;

const isResistor = ({ name, pins }: NewPart) => /^R(_Small|_US)?$/.test(name) && pins.length === 2;

/** A part as the script describes it. All that it does not say is unknown. */
function partOf(id: string, name: string, count: number, from: NewPart, date: string): Part {
  const none: Quantity = unknown("From a script. Nobody has checked or measured it.");
  const resists = isResistor(from);
  const ohms = resists ? ohmsOf(from.value) : undefined;
  const taken = new Set<string>();
  return {
    id,
    name,
    count,
    mass: { from: "supplied", mass: none, centre_of_gravity: none, inertia: none },
    pins: from.pins.map(({ num, label, role }, n) => {
      // The simulation finds a resistor's ends by these.
      const wanted = resists ? (["a", "b"][n] as string) : idOf(num);
      let own = wanted;
      for (let again = 2; taken.has(own); again++) own = `${wanted}_${again}`;
      taken.add(own);
      return {
        id: own,
        label,
        role,
        can: [],
        volts: none,
        max_amps: none,
        place: unknown("From a script, which does not say where it is."),
      };
    }),
    joined_pins: [],
    shared_limits: [],
    settings:
      ohms === undefined
        ? {}
        : {
            resistance: {
              kind: "measured",
              value: {
                state: "known",
                number: ohms,
                unit: "ohm",
                evidence: {
                  supplied_by: "user",
                  obtained: "estimate",
                  source: "The value in the script for the wiring. Not measured.",
                  as_printed: from.value,
                  date,
                },
              },
            },
          },
    ...(resists && { twin_model: "resistor" }),
  };
}

const idOf = (num: string) => num.replace(/[^\w-]+/g, "_").slice(0, 40) || "pin";

function grouped<T>(all: Iterable<T>, by: (one: T) => string): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const one of all) {
    const key = by(one);
    const group = groups.get(key);
    if (group) group.push(one);
    else groups.set(key, [one]);
  }
  return groups;
}

/** What a part from a script is called, such as "Resistor 220". */
const nameFor = ({ name, value }: NewPart) => [NAMES[name] ?? name, value].filter(Boolean).join(" ") || "Part";

/** Whether the project's part may well be the one that the script describes. */
function isLike(part: Part, from: NewPart): boolean {
  const { kind, value } = part.settings.resistance ?? {};
  const known = kind === "measured" && value?.state === "known" && value.unit === "ohm" ? value.number : undefined;
  if (known !== undefined && isResistor(from)) return from.value === "" || ohmsOf(from.value) === known;
  // A second part of one name got a number behind it.
  const own = part.name.toLowerCase().replace(/ \(\d+\)$/, "");
  const its = nameFor(from).toLowerCase();
  return own === its || (from.value === "" && own.startsWith(`${its} `));
}

const free = (taken: Set<string>, name: string) => {
  for (let n = 1; ; n++) {
    const made = n === 1 ? name : `${name} (${n})`;
    if (taken.has(made.toLowerCase())) continue;
    taken.add(made.toLowerCase());
    return made;
  }
};

/** What the project would need to be wired as the script says. `pieces` are those that the script was given. */
export function proposed(
  circuit: Circuit,
  pieces: readonly GivenPiece[],
  project: Project,
  date: string,
  newId: () => string,
): Proposal {
  const notes = [...circuit.notes];
  const pinsAt: PinAt[][] = pieces.map((piece) => piece.pins.map((pin) => ({ instance_id: piece.id, pin_id: pin.id })));
  const partById = new Map(project.parts.map((p) => [p.id, p]));
  const used = new Set(circuit.used.map((n) => pieces[n]?.id));

  // A part that the script named like a piece that is there is that piece, so that a script can be read again.
  const fresh: { part: NewPart; at: number }[] = [];
  for (const [n, part] of circuit.parts.entries()) {
    const at = pieces.length + n;
    const [same, more] = part.named ? pieces.filter((piece) => piece.name === part.ref) : [];
    if (!same || more) {
      fresh.push({ part, at });
      continue;
    }
    pinsAt[at] = part.pins.map((pin, k) => {
      // Several pins can have one label, such as GND. Then the number tells them apart, or else their order.
      const alike = same.pins.filter((p) => p.label === pin.label);
      const nth = part.pins.slice(0, k).filter((p) => p.label === pin.label).length;
      const own =
        alike.find((p) => p.id === idOf(pin.num)) ?? alike[nth] ?? alike[0] ?? same.pins.find((p) => p.id === pin.num);
      if (!own) {
        throw new ScriptProblem(
          "refused",
          `The script describes ${part.ref} with a pin ${pin.label}, and the piece ${part.ref} of the project has no such pin. Take it with Part("project", "${part.ref}"), or give the new part another ref.`,
        );
      }
      return { instance_id: same.id, pin_id: own.id };
    });
    used.add(same.id);
    const own = partById.get(project.instances.find((i) => i.id === same.id)?.part_id ?? "");
    if (own && !isLike(own, part)) {
      notes.push(
        `The script describes ${part.ref} as “${nameFor(part)}”. In the project ${part.ref} is “${own.name}”, and that stays. Only its wires are taken from the script.`,
      );
    }
  }

  const parts: Part[] = [];
  const instances: Instance[] = [];
  const partNames = new Set(project.parts.map((p) => p.name.toLowerCase()));
  const pieceNames = new Set(project.instances.map((i) => i.name.toLowerCase()));
  const kinds = grouped(fresh, ({ part: { name, value, pins } }) => JSON.stringify([name, value, pins]));
  for (const all of kinds.values()) {
    const [{ part: from }] = all as [(typeof all)[number]];
    const part = partOf(newId(), free(partNames, nameFor(from)), all.length, from, date);
    parts.push(part);
    for (const { part: one, at } of all) {
      const instance: Instance = {
        id: newId(),
        part_id: part.id,
        name: free(pieceNames, one.ref || part.name),
        place: unknown("From a script, which does not say where it is."),
        held: false,
      };
      instances.push(instance);
      pinsAt[at] = part.pins.map((pin) => ({ instance_id: instance.id, pin_id: pin.id }));
    }
  }
  const counted = fresh.filter(({ part }) => !part.named).map(({ part }) => part.ref);
  if (counted.length) {
    notes.push(
      `The script gives ${counted.join(", ")} no ref of ${counted.length > 1 ? "their" : "its"} own, so reading it again would add ${counted.length > 1 ? "them" : "it"} again. Write for example ref="${counted[0]}".`,
    );
  }

  // Two pictures: what the script joins, and what is joined once its new wires are there.
  const [wanted, now] = [new Groups(), new Groups()];
  const roles = new Map<PinKey, PinRole>();
  for (const { id, part_id } of [...project.instances, ...instances]) {
    const part = partById.get(part_id) ?? parts.find((p) => p.id === part_id);
    for (const pin of part?.pins ?? []) roles.set(pinKey({ instance_id: id, pin_id: pin.id }), pin.role);
    for (const [first, ...rest] of part?.joined_pins ?? []) {
      for (const pin of rest) {
        const [a, b] = [first as string, pin].map((pin_id) => pinKey({ instance_id: id, pin_id })) as [string, string];
        wanted.join(a, b);
        now.join(a, b);
      }
    }
  }
  const nets = circuit.nets.map((net) => net.pins.map(([piece, pin]) => pinsAt[piece]?.[pin] as PinAt));
  for (const [first, ...rest] of nets) for (const at of rest) wanted.join(pinKey(first as PinAt), pinKey(at));

  const others: Wire[] = [];
  for (const wire of project.wires) {
    const [a, b] = [pinKey(wire.from), pinKey(wire.to)];
    const speaksOfBoth = used.has(wire.from.instance_id) && used.has(wire.to.instance_id);
    if (speaksOfBoth && wanted.of(a) !== wanted.of(b)) others.push(wire);
    else now.join(a, b);
  }
  const rank = (at: PinAt) => FIRST.indexOf(roles.get(pinKey(at)) ?? "passive");
  const wires = nets.flatMap((net) => {
    const [first, ...rest] = [...net].sort((a, b) => rank(a) - rank(b)) as [PinAt, ...PinAt[]];
    return rest.flatMap((to): Wire[] =>
      now.join(pinKey(first), pinKey(to)) ? [{ id: newId(), from: first, to }] : [],
    );
  });
  return { parts, instances, wires, others, notes };
}

/** The product with a proposal in it. */
export function withIt(project: Project, { parts, instances, wires, others }: Proposal, takeAway: boolean): Project {
  const gone = new Set(takeAway ? others.map((w) => w.id) : []);
  return {
    ...project,
    parts: [...project.parts, ...parts],
    instances: [...project.instances, ...instances],
    wires: [...project.wires.filter((w) => !gone.has(w.id)), ...wires],
  };
}

/** For a person, and an agent gets the same. */
const RUN_S = 60;

export async function read(
  code: string,
  project: Project,
  date: string,
  newId: () => string,
  stop?: AbortSignal,
  box: Circuits = circuits,
  owner?: object,
): Promise<Proposal> {
  const pieces = piecesOf(project);
  return proposed(await box.run({ code, pieces }, RUN_S, stop, undefined, owner), pieces, project, date, newId);
}

const KEYWORDS = new Set(
  "and as assert async await break class continue def del elif else except finally for from global if import in is lambda none nonlocal not or pass raise return true false try while with yield".split(
    " ",
  ),
);
const quoted = (text: string) => JSON.stringify(text);

/** The wiring as it is now, as a script to go on from. */
export function scriptOf(project: Project): string {
  const pieces = piecesOf(project);
  const taken = new Set<string>();
  const called = new Map<string, string>();
  for (const { id, name } of pieces) {
    const plain = name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "_")
      .replace(/^_+|_+$/g, "");
    const word = !plain || /^\d/.test(plain) || KEYWORDS.has(plain) ? `x_${plain}` : plain;
    let own = word;
    for (let n = 2; taken.has(own); n++) own = `${word}_${n}`;
    taken.add(own);
    called.set(id, own);
  }
  const names = pieces.map((p) => p.name);
  const pinOf = ({ instance_id, pin_id }: PinAt) => {
    const pins = pieces.find((p) => p.id === instance_id)?.pins ?? [];
    const label = pins.find((p) => p.id === pin_id)?.label ?? "";
    const labels = pins.map((p) => p.label);
    const clear = label !== "" && labels.filter((l) => l === label).length === 1;
    // An id that is the label of another pin would mean that one. Its place in the list means only this one.
    const way = clear ? label : labels.includes(pin_id) ? `pin_${pins.findIndex((p) => p.id === pin_id) + 1}` : pin_id;
    return `${called.get(instance_id)}[${quoted(way)}]`;
  };
  // By the wires alone, so that pins which are one inside a part are not wired again.
  const groups = new Groups();
  for (const { from, to } of project.wires) groups.join(pinKey(from), pinKey(to));
  const pins = new Map(project.wires.flatMap(({ from, to }) => [from, to].map((at) => [pinKey(at), at] as const)));
  const nets = grouped(pins.values(), (at) => groups.of(pinKey(at)));
  const wiring = [...nets.values()].map(
    ([first, ...rest]) => `${pinOf(first as PinAt)} += ${rest.map(pinOf).join(", ")}`,
  );
  return [
    "from skidl import *",
    "",
    ...(pieces.length ? ["# The pieces of the project. A pin is found by what is printed beside it."] : []),
    ...pieces.map(({ id, name }) => {
      const clear = names.filter((n) => n === name).length === 1;
      return `${called.get(id)} = Part("project", ${quoted(clear ? name : id)})`;
    }),
    ...(pieces.length ? [""] : []),
    ...(wiring.length
      ? ["# What is joined now.", ...wiring]
      : [
          "# Describe a new part and join it, such as:",
          '# r1 = Part("Device", "R", value="220", ref="R1")',
          '# gnd = Net("GND")',
          '# gnd += r1["1"]',
        ]),
    "",
  ].join("\n");
}
