import type { Pin, PinAt, Project } from "@openform/contracts";
import { Groups, type Net } from "./circuit.ts";
import { MODELS } from "./parts/index.ts";
import type { Problems } from "./problems.ts";
import { inAmps, inVolts, known, type Piece, type PinKey, pieces, pinKey, range } from "./values.ts";

/** A wire that a supply or the ground holds at a voltage. */
export interface Rail {
  /** Against the ground of its own circuit. NaN when nobody knows. */
  volts: number;
  /** The ground pin or the supply that sets it. */
  at: PinAt;
  /** The supplies on it. Empty for ground. */
  from: PinAt[];
}

/** What can go wrong between two supplies on one wire. */
interface Clash {
  pins: [PinAt, PinAt];
  volts: [number, number];
}

export interface Wiring {
  pieces: Map<string, Piece>;
  /** Which pins are joined, by wires or inside a part. Every pin has a net, also one with no wire. */
  net(at: PinAt): Net;
  pinsOn(net: Net): PinAt[];
  pin(at: PinAt): Pin | undefined;
  /** Such as "Shoulder servo GND". */
  name(at: PinAt): string;
  rails: Map<Net, Rail>;
  clashes: Clash[];
  /**
   * The pin whose voltage counts as 0 for this piece. Circuits that nothing joins
   * have a ground each. Undefined when nothing in its circuit is a supply.
   */
  ground(instance: string): PinAt | undefined;
  /** Whether it shares that ground, so that its voltages mean something to the rest. */
  grounded(instance: string): boolean;
  /** This wire, and those that a switch can join to it. It does not go on past a supply. */
  straight(net: Net): Net[];
  /** Whether a piece's ground and supply pins have what they need. */
  powered(instance: string): boolean;
}

export const list = (names: string[]) =>
  names.length < 2 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;

/** Reads the wires, without looking for mistakes yet. */
export function readWiring(project: Project, board: string | undefined): Wiring {
  const all = pieces(project);
  const up = new Map<PinKey, PinKey>();
  const find = (key: PinKey): PinKey => {
    let top = key;
    for (let next = up.get(top); next !== undefined; next = up.get(top)) top = next;
    return top;
  };
  const join = (a: PinAt, b: PinAt) => {
    const [one, two] = [find(pinKey(a)), find(pinKey(b))];
    if (one !== two) up.set(one, two);
  };
  for (const { instance, part } of all.values()) {
    for (const [first, ...rest] of part.joined_pins) {
      for (const pin of rest) {
        if (first !== undefined)
          join({ instance_id: instance.id, pin_id: first }, { instance_id: instance.id, pin_id: pin });
      }
    }
  }
  for (const wire of project.wires) join(wire.from, wire.to);

  const numbers = new Map<PinKey, Net>();
  const members: PinAt[][] = [];
  const pins = new Map<PinKey, Pin>();
  for (const { instance, part } of all.values()) {
    for (const pin of part.pins) {
      const at = { instance_id: instance.id, pin_id: pin.id };
      pins.set(pinKey(at), pin);
      const top = find(pinKey(at));
      let net = numbers.get(top);
      if (net === undefined) {
        net = members.length;
        numbers.set(top, net);
        members.push([]);
      }
      members[net]?.push(at);
    }
  }
  let spare = members.length;
  const net = (at: PinAt) => {
    const top = find(pinKey(at));
    let found = numbers.get(top);
    if (found === undefined) {
      // A pin that the record leaves out. It gets a net of its own, so that nothing touches it.
      found = spare++;
      numbers.set(top, found);
    }
    return found;
  };
  const pin = (at: PinAt) => pins.get(pinKey(at));
  const own = (instance: string, role: Pin["role"]) =>
    (all.get(instance)?.part.pins ?? [])
      .filter((p) => p.role === role)
      .map((p) => ({ instance_id: instance, pin_id: p.id }));

  // Pieces that touch, directly or through others, are one circuit.
  const touching = new Groups();
  for (const { instance, part } of all.values()) {
    const [first, ...rest] = part.pins.map((p) => net({ instance_id: instance.id, pin_id: p.id }));
    for (const other of rest) if (first !== undefined) touching.join(first, other);
  }
  const circuit = (instance: string) => {
    const first = all.get(instance)?.part.pins[0];
    return first && touching.find(net({ instance_id: instance, pin_id: first.id }));
  };
  // The board's ground counts as 0 wherever there is a board.
  const suppliers = [...all.keys()].filter((id) => own(id, "source").length > 0 && own(id, "ground").length > 0);
  if (board !== undefined && own(board, "ground").length > 0) suppliers.unshift(board);
  const rails = new Map<Net, Rail>();
  const clashes: Clash[] = [];
  const zero = new Map<Net, PinAt>();
  for (const id of suppliers) {
    const [at] = own(id, "ground");
    const mine = circuit(id);
    if (!at || mine === undefined || zero.has(mine)) continue;
    zero.set(mine, at);
    rails.set(net(at), { volts: 0, at, from: [] });
  }
  // A supply counts from its own ground, which can sit on top of another supply, as batteries in a row do.
  const placed = new Set<string>();
  for (let more = true; more; ) {
    more = false;
    for (const id of suppliers) {
      const base = own(id, "ground").flatMap((at) => rails.get(net(at)) ?? [])[0];
      if (placed.has(id) || !base) continue;
      placed.add(id);
      more = true;
      for (const at of own(id, "source")) {
        const volts = base.volts + (known(pin(at)?.volts) ?? Number.NaN);
        const rail = rails.get(net(at));
        if (!rail) rails.set(net(at), { volts, at, from: [at] });
        else {
          rail.from.push(at);
          if (Math.abs(rail.volts - volts) > 0.01) clashes.push({ pins: [rail.at, at], volts: [rail.volts, volts] });
        }
      }
    }
  }
  const ground = (instance: string) => zero.get(circuit(instance) ?? -1);
  const grounded = (instance: string) => {
    if (placed.has(instance)) return true;
    const shared = ground(instance);
    return shared !== undefined && own(instance, "ground").some((at) => net(at) === net(shared));
  };
  const straight = (from: Net) => {
    const found = [from];
    for (const here of found) {
      if (rails.has(here)) continue;
      for (const at of members[here] ?? []) {
        for (const pair of MODELS.get(all.get(at.instance_id)?.part.twin_model ?? "")?.closes ?? []) {
          const ends = pair.map((pin_id) => net({ instance_id: at.instance_id, pin_id }));
          if (ends.includes(here)) for (const end of ends) if (!found.includes(end)) found.push(end);
        }
      }
    }
    return found;
  };
  return {
    pieces: all,
    net,
    pinsOn: (n) => members[n] ?? [],
    pin,
    name: (at) => `${all.get(at.instance_id)?.instance.name ?? at.instance_id} ${pin(at)?.label ?? at.pin_id}`,
    rails,
    clashes,
    ground,
    grounded,
    straight,
    powered(instance) {
      if (!grounded(instance)) return false;
      return own(instance, "supply").every((at) => {
        const volts = rails.get(net(at))?.volts;
        const accepted = range(pin(at)?.volts);
        if (volts === undefined || Number.isNaN(volts)) return false;
        return !accepted || (volts >= accepted.low && volts <= accepted.high);
      });
    },
  };
}

/**
 * Looks for mistakes that are there before anything runs. Those that depend on
 * the firmware are found during the run.
 *
 * `limits` gets what could not be checked, and why.
 */
export function checkWiring(
  project: Project,
  wiring: Wiring,
  board: { id: string; pins: readonly string[]; mostVolts: number } | undefined,
  problems: Problems,
  limits: Set<string>,
): Map<Net, Eaters> {
  const { name, net, pin, rails, ground, grounded, pinsOn } = wiring;
  const begin = (kind: Parameters<Problems["begin"]>[1], text: string, pins: PinAt[] = []) =>
    problems.begin(0, kind, text, pins);
  const wired = new Set(project.wires.flatMap((w) => [pinKey(w.from), pinKey(w.to)]));

  for (const { instance, part } of wiring.pieces.values()) {
    const at = (p: Pin | string): PinAt => ({ instance_id: instance.id, pin_id: typeof p === "string" ? p : p.id });
    const isWired = (p: Pin) => pinsOn(net(at(p))).some((other) => wired.has(pinKey(other)));
    const used = part.pins.filter(isWired);

    if (part.twin_model !== undefined && instance.id !== board?.id) {
      const model = MODELS.get(part.twin_model);
      if (!model) {
        const text =
          part.twin_model === "uno-r3"
            ? `${instance.name} has no firmware in this run, so it does nothing.`
            : `This openform has no simulation called "${part.twin_model}", so ${instance.name} does nothing here.`;
        begin("no_model", text);
      }
      const absent = model?.pins.filter((id) => !part.pins.some((p) => p.id === id)) ?? [];
      if (model && absent.length > 0) {
        begin(
          "wrong_pin",
          `The simulation "${model.name}" needs a pin called ${list(absent.map((id) => `"${id}"`))}, and the record of ${instance.name} has none.`,
        );
      }
    } else if (part.twin_model === undefined && used.length > 0 && !part.pins.some((p) => p.role === "source")) {
      limits.add(`${instance.name} is wired, but its record names no simulation. What it does is not shown.`);
    }

    if (used.length === 0) continue;

    const sources = part.pins.filter((p) => p.role === "source");
    for (const p of sources.filter(isWired)) {
      if (known(p.volts) !== undefined) continue;
      begin(
        "unknown_value",
        `The voltage that ${name(at(p))} gives is not known, so nobody can say how what it feeds behaves.`,
        [at(p)],
      );
    }
    const zero = ground(instance.id);
    const [first] = part.pins.filter((p) => p.role === "ground");
    if (!first && sources.length > 0) {
      begin(
        "unknown_value",
        `The record of ${instance.name} has no ground pin, so what its supply does is not simulated.`,
        sources.map(at),
      );
    }
    if (first && zero && !grounded(instance.id)) {
      if (sources.some((p) => net(at(p)) === net(zero))) {
        begin(
          "not_simulated",
          `${instance.name} is the other way round: it gives a voltage below ${name(zero)}. The twin cannot simulate that yet.`,
          [at(first), zero],
        );
      } else {
        begin(
          "missing_ground",
          `${name(at(first))} is not joined to ${name(zero)}. They need a shared ground, or neither can read the other's voltages.`,
          [at(first), zero],
        );
      }
      continue;
    }
    for (const p of part.pins) {
      const rail = rails.get(net(at(p)));
      if (p.role === "supply" && instance.id !== board?.id) {
        const accepted = range(p.volts);
        if (!rail) {
          begin(
            "not_powered",
            `${name(at(p))} is not joined straight to a supply, so ${instance.name} is off in the twin.`,
            [at(p)],
          );
        } else if (Number.isNaN(rail.volts)) {
          limits.add(`${name(at(p))} is on a supply of unknown voltage, so ${instance.name} stays off.`);
        } else if (!accepted) {
          limits.add(
            `The record of ${instance.name} gives no range for ${p.label}, so its supply voltage is not checked.`,
          );
        } else if (rail.volts < accepted.low || rail.volts > accepted.high) {
          begin(
            "wrong_voltage",
            `${name(rail.at)} gives ${inVolts(rail.volts)}, and ${name(at(p))} needs ${inVolts(accepted.low)} to ${inVolts(accepted.high)}.`,
            [rail.at, at(p)],
          );
        }
      }
      // An output that is set to 5 V must not reach an input that can only take 3.3 V.
      if (p.role === "input" || p.role === "input_or_output") {
        const isChip = instance.id === board?.id && board.pins.includes(p.id);
        const givers = pinsOn(net(at(p))).filter((other) => {
          const role = pin(other)?.role;
          return (
            other.instance_id !== instance.id && (role === "output" || role === "input_or_output" || role === "source")
          );
        });
        for (const giver of givers) {
          const volts = pin(giver)?.role === "source" ? rail?.volts : known(pin(giver)?.volts);
          if (volts === undefined || Number.isNaN(volts)) {
            // A supply without a figure is a problem already.
            if (pin(giver)?.role === "source") continue;
            limits.add(
              `The voltage that ${name(giver)} gives is not known, so whether it suits ${name(at(p))} is not checked before the run.`,
            );
            continue;
          }
          const accepted = isChip ? undefined : range(p.volts);
          const most = isChip ? board.mostVolts : accepted?.high;
          if (most === undefined) {
            limits.add(unknownMost(instance.name, p.label));
          } else if (volts > most) {
            begin(
              "wrong_voltage",
              `${name(giver)} gives ${inVolts(volts)}, and ${name(at(p))} takes ${inVolts(most)} at most. This can break it.`,
              [giver, at(p)],
            );
          } else if (accepted && volts < accepted.low && p.role === "input") {
            begin(
              "wrong_voltage",
              `${name(giver)} gives ${inVolts(volts)}, and ${name(at(p))} needs at least ${inVolts(accepted.low)} to see a high signal.`,
              [giver, at(p)],
            );
          }
        }
      }
      for (const [ability, what] of [
        ["i2c_data", "I2C data (SDA)"],
        ["i2c_clock", "I2C clock (SCL)"],
      ] as const) {
        if (!board || instance.id === board.id || !p.can.includes(ability)) continue;
        const wrong = pinsOn(net(at(p))).find((o) => o.instance_id === board.id && !pin(o)?.can.includes(ability));
        if (wrong) {
          begin(
            "wrong_pin",
            `${name(at(p))} carries ${what}, and ${name(wrong)} cannot. Move the wire to a pin that can.`,
            [at(p), wrong],
          );
        }
      }
    }
  }

  for (const { pins, volts } of wiring.clashes) {
    const [one, two] = [name(pins[0]), name(pins[1])];
    begin(
      "short",
      `${one} and ${two} are joined, and one gives ${inVolts(volts[0])} and the other ${inVolts(volts[1])}. This is a short circuit. Do not plug it in.`,
      pins,
    );
  }
  return checkMotors(wiring, begin, limits);
}

export const unknownMost = (piece: string, pin: string) =>
  `The record of ${piece} does not say how much voltage ${pin} can take.`;

/** What a supply feeds that the circuit does not work out, at its worst. */
export interface Eaters {
  amps: number;
  names: string[];
  pins: PinAt[];
}

/** Compares what motors take when they are stuck with what feeds them. */
function checkMotors(
  wiring: Wiring,
  begin: (kind: "too_much_current", text: string, pins: PinAt[]) => void,
  limits: Set<string>,
): Map<Net, Eaters> {
  const { pin, net, name, pinsOn, rails, straight } = wiring;
  const stuck = (piece: Piece) => {
    const known_ = (piece.part.actuator?.ratings ?? []).map((r) => known(r.stall_amps));
    const numbers = known_.filter((n) => n !== undefined);
    return numbers.length > 0 ? Math.max(...numbers) : undefined;
  };
  const all = new Map<Net, Eaters>();
  const eat = (rail: Net, piece: Piece, at: PinAt, amps: number | undefined) => {
    const [from] = rails.get(rail)?.from ?? [];
    if (!from) return;
    if (amps === undefined) {
      limits.add(`How much current ${piece.instance.name} takes is not known, so ${name(from)} is not fully checked.`);
      return;
    }
    const mine = all.get(rail) ?? { amps: 0, names: [], pins: [] };
    all.set(rail, mine);
    mine.amps += amps;
    mine.names.push(piece.instance.name);
    mine.pins.push(at);
  };

  for (const [place, rail] of rails) {
    if (rail.from.length === 0) continue;
    for (const at of pinsOn(place)) {
      const piece = wiring.pieces.get(at.instance_id);
      if (!piece || pin(at)?.role !== "supply") continue;
      eat(place, piece, at, piece.part.actuator ? stuck(piece) : known(pin(at)?.max_amps));
    }
  }
  // A plain motor straight on a supply, on an output, or on a driver that is too small.
  for (const piece of wiring.pieces.values()) {
    if (piece.part.actuator?.control.control !== "voltage") continue;
    const ends = piece.part.pins.map((p) => ({ instance_id: piece.instance.id, pin_id: p.id }));
    // With one end loose, nothing flows.
    if (ends.some((at) => pinsOn(net(at)).length < 2)) continue;
    const amps = stuck(piece);
    const fed = new Set<Net>();
    for (const at of ends) {
      for (const place of straight(net(at))) {
        if (rails.has(place)) {
          if (!fed.has(place)) eat(place, piece, at, amps);
          fed.add(place);
          continue;
        }
        for (const other of pinsOn(place)) {
          const giver = pin(other);
          if (giver?.role !== "output" && giver?.role !== "input_or_output") continue;
          const most = known(giver.max_amps);
          if (amps === undefined || most === undefined) {
            limits.add(`Whether ${name(other)} can drive ${piece.instance.name} is not known.`);
          } else if (amps > most) {
            begin(
              "too_much_current",
              `${piece.instance.name} takes up to ${inAmps(amps)}, and ${name(other)} gives ${inAmps(most)} at most. Put a stronger motor driver between them.`,
              [other, at],
            );
          }
        }
      }
    }
  }
  for (const [place, { amps, names, pins }] of all) {
    const [from] = rails.get(place)?.from ?? [];
    if (!from) continue;
    const most = known(pin(from)?.max_amps);
    if (most === undefined) limits.add(unknownGive(name(from)));
    else if (amps > most) {
      begin(
        "too_much_current",
        `${list(names)} can take ${inAmps(amps)} from ${name(from)} at worst, and it gives ${inAmps(most)}. Use a separate supply, and join the grounds.`,
        [from, ...pins],
      );
    }
  }
  return all;
}

export const unknownGive = (pin: string) => `How much current ${pin} can give is not known.`;
