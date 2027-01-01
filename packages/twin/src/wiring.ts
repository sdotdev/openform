import type { Pin, PinAbility, PinAt, Project } from "@openform/contracts";
import { Groups, type Net } from "./circuit.ts";
import { lineKind } from "./lines.ts";
import { boardOf, MODELS, modelOf } from "./parts/index.ts";
import { windingOhms } from "./parts/motors.ts";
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
  /** Whether a piece's ground and supply pins have what they need. Unknown when a supply's voltage is. */
  powered(instance: string): boolean | "unknown";
  /** Pairs of grounds that a signal or a supply needs joined, and that are not. */
  apart: [PinAt, PinAt][];
  /** Supplies whose voltage against the rest the twin cannot work out. */
  lost: string[];
  /** The most that everything on a rail can give together. */
  strength(rail: Rail): number | undefined;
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
  /** Pins that were cut off, with the net of their own. */
  const alone = new Map<PinKey, Net>();
  const net = (at: PinAt) => {
    const cut = alone.get(pinKey(at));
    if (cut !== undefined) return cut;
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

  // The board's ground counts as 0 wherever there is a board.
  const suppliers = [...all.keys()].filter((id) => own(id, "source").length > 0 && own(id, "ground").length > 0);
  if (board !== undefined && own(board, "ground").length > 0) {
    suppliers.splice(0, suppliers.length, board, ...suppliers.filter((id) => id !== board));
  }
  // Current only flows in a loop. Where two halves with a supply each are joined in one place only, nothing
  // flows, and neither half can tell the voltages of the other. So they are cut apart there.
  const apart: Wiring["apart"] = [];
  for (const { piece, net: from, here, there } of loneJoins([...all.values()], net, new Set(suppliers))) {
    const moved = (members[from] ?? []).filter((at) => at.instance_id === piece);
    const roles = moved.map((at) => pin(at)?.role);
    members[from] = (members[from] ?? []).filter((at) => at.instance_id !== piece);
    const place = spare++;
    members[place] = moved;
    for (const at of moved) alone.set(pinKey(at), place);
    // A signal needs a shared ground, and so does a supply with nothing on its other side.
    const signal = roles.some((role) => role !== "passive" && role !== "ground" && role !== "source");
    const loose = roles.includes("source") && own(piece, "ground").every((at) => (members[net(at)] ?? []).length < 2);
    if (!signal && !loose) continue;
    const sides = [suppliers.find((id) => here.has(id) && !there.has(id)), suppliers.find((id) => there.has(id))];
    const ends = sides.flatMap((id) => (id === undefined ? [] : own(id, "ground").slice(0, 1)));
    // The board's comes last, as the one to join to.
    ends.sort((a, b) => suppliers.indexOf(b.instance_id) - suppliers.indexOf(a.instance_id));
    const [one, two] = ends;
    if (one && two && !apart.some(([a, b]) => pinKey(a) === pinKey(one) && pinKey(b) === pinKey(two)))
      apart.push([one, two]);
  }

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
  // One that shares only its other side with a supply counts down from there.
  const placed = new Set<string>();
  for (let more = true; more; ) {
    more = false;
    for (const id of suppliers) {
      if (placed.has(id)) continue;
      let base = own(id, "ground").flatMap((at) => rails.get(net(at)) ?? [])[0];
      const [low] = own(id, "ground");
      const [high, another] = own(id, "source");
      const top = high && !another && rails.get(net(high));
      if (!base && low && high && top) {
        base = { volts: top.volts - (known(pin(high)?.volts) ?? Number.NaN), at: low, from: [] };
        rails.set(net(low), base);
      }
      if (!base) continue;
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
  // Anything else needs more than this circuit model can do, and then nobody knows its voltages here.
  const lost = suppliers.filter((id) => !placed.has(id));
  for (const id of lost) {
    for (const at of [...own(id, "ground"), ...own(id, "source")]) {
      if (!rails.has(net(at))) rails.set(net(at), { volts: Number.NaN, at, from: [] });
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
    apart,
    lost,
    strength(rail) {
      let sum = 0;
      for (const at of rail.from) sum += known(pin(at)?.max_amps) ?? Number.NaN;
      return Number.isNaN(sum) ? undefined : sum;
    },
    powered(instance) {
      if (!grounded(instance)) return false;
      let sure = true;
      for (const at of own(instance, "supply")) {
        const volts = rails.get(net(at))?.volts;
        if (volts === undefined) return false;
        if (Number.isNaN(volts)) sure = false;
        const accepted = range(pin(at)?.volts);
        if (accepted && (volts < accepted.low || volts > accepted.high)) return false;
      }
      return sure || "unknown";
    },
  };
}

/** One pin, or several on one net, that alone join a piece to supplies it has no loop with. */
interface LoneJoin {
  piece: string;
  net: Net;
  /** All supplies that this circuit has, and those on the far side of the join. */
  here: Side;
  there: Side;
}
interface Side {
  has(supply: string): boolean;
  size: number;
}

/** Where the search below stands at one point. */
interface Step {
  point: string | Net;
  from: string | Net | undefined;
  /** When it got here, and the earliest point that can be reached from here without the line it came by. */
  mine: number;
  earliest: number;
  /** How many supplies it had met before. */
  met: number;
  next: Iterator<string | Net> | undefined;
}

/** Finds the joins whose loss would leave a supply on both sides. In graph theory these are bridges. */
function loneJoins(all: readonly Piece[], net: (at: PinAt) => Net, suppliers: ReadonlySet<string>): LoneJoin[] {
  // Pieces and nets are the points, and each net that a piece has a pin on is a line.
  const lines = new Map<string | Net, Set<string | Net>>();
  const draw = (a: string | Net, b: string | Net) => lines.set(a, (lines.get(a) ?? new Set()).add(b));
  for (const { instance, part } of all) {
    for (const { id } of part.pins) {
      const place = net({ instance_id: instance.id, pin_id: id });
      draw(instance.id, place);
      draw(place, instance.id);
    }
  }
  const order = new Map<string | Net, number>();
  /** The supplies, in the order they were met. Those beyond a point come one after another. */
  const met = new Map<string, number>();
  const between = (from: number, to: number) => {
    const has = (id: string) => (met.get(id) ?? -1) >= from && (met.get(id) ?? -1) < to;
    return { has, size: to - from };
  };
  const joins: LoneJoin[] = [];
  for (const start of lines.keys()) {
    if (order.has(start)) continue;
    const first = met.size;
    const found: Omit<LoneJoin, "here">[] = [];
    /** Goes deep into the circuit without calling itself, because a circuit can be thousands of pieces long. */
    const way: Step[] = [];
    const enter = (point: string | Net, from: string | Net | undefined) => {
      way.push({
        point,
        from,
        mine: order.size,
        earliest: order.size,
        met: met.size,
        next: lines.get(point)?.values(),
      });
      order.set(point, order.size);
      if (typeof point === "string" && suppliers.has(point)) met.set(point, met.size);
    };
    enter(start, undefined);
    for (let step = way.at(-1); step; step = way.at(-1)) {
      const next = step.next?.next();
      if (next && !next.done) {
        if (next.value === step.from) continue;
        const seen = order.get(next.value);
        if (seen === undefined) enter(next.value, step.point);
        else step.earliest = Math.min(step.earliest, seen);
        continue;
      }
      way.pop();
      const before = way.at(-1);
      if (!before) break;
      before.earliest = Math.min(before.earliest, step.earliest);
      if (step.earliest <= before.mine || step.met === met.size) continue;
      const there = between(step.met, met.size);
      if (typeof before.point === "string") found.push({ piece: before.point, net: step.point as Net, there });
      else found.push({ piece: step.point as string, net: before.point, there });
    }
    const here = between(first, met.size);
    for (const join of found) if (join.there.size < here.size) joins.push({ ...join, here });
  }
  return joins;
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

    if (part.behaviour && !MODELS.has(part.twin_model ?? "") && !boardOf(part)) {
      if (!modelOf(part)) {
        begin(
          "no_model",
          `The code of ${instance.name} does not cite a datasheet by its web address, so it is not run and ${instance.name} does nothing here.`,
        );
      }
    } else if (part.twin_model !== undefined && instance.id !== board?.id && !lineKind(part)) {
      const model = MODELS.get(part.twin_model);
      if (!model) {
        const text = boardOf(part)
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
      const unmarked = (model?.outputs ?? []).filter((id) => part.pins.some((p) => p.id === id && p.role !== "output"));
      if (unmarked.length > 0) {
        begin(
          "wrong_pin",
          `The simulation "${model?.name}" sets ${list(unmarked.map((id) => `"${id}"`))}, and the record of ${instance.name} does not mark ${unmarked.length > 1 ? "them as outputs" : "it as an output"}. Correct the record. Until then it does nothing here.`,
          unmarked.map(at),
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
    if (!first && instance.id === board?.id) {
      begin(
        "missing_ground",
        `The record of ${instance.name} has no ground pin, so nothing can share its ground, and what it feeds stays off. Add that pin to the record.`,
        sources.map(at),
      );
    } else if (!first && sources.length > 0) {
      begin(
        "unknown_value",
        `The record of ${instance.name} has no ground pin, so what its supply does is not simulated.`,
        sources.map(at),
      );
    }
    if (first && zero && !grounded(instance.id) && !wiring.lost.includes(instance.id)) {
      begin(
        "missing_ground",
        `${name(at(first))} is not joined to ${name(zero)}. They need a shared ground, or neither can read the other's voltages.`,
        [at(first), zero],
      );
      continue;
    }
    if (first && !zero && instance.id !== board?.id && part.pins.some((p) => p.role === "supply")) {
      begin(
        "not_powered",
        `${name(at(first))} is not joined to the ground of any supply, so ${instance.name} is off in the twin.`,
        [at(first)],
      );
      continue;
    }
    for (const p of part.pins) {
      const rail = rails.get(net(at(p)));
      // The board runs on USB, so its own supply pins may be empty.
      if (p.role === "supply" && (rail || instance.id !== board?.id)) {
        const accepted = range(p.volts);
        if (!rail) {
          begin(
            "not_powered",
            `${name(at(p))} is not joined straight to a supply, so ${instance.name} is off in the twin.`,
            [at(p)],
          );
        } else if (Number.isNaN(rail.volts)) {
          limits.add(
            `${name(at(p))} is on a supply of unknown voltage, so nobody can say whether ${instance.name} works.`,
          );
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
        if (rail && rail.volts < LOWEST_VOLTS) {
          begin("wrong_voltage", tooLow(name(at(p)), rail.volts), [rail.at, at(p)]);
        }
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

  checkShared(wiring, board?.id, begin, limits);
  for (const [one, two] of wiring.apart) {
    begin(
      "missing_ground",
      `${name(one)} is not joined to ${name(two)}. They need a shared ground, or neither can read the other's voltages.`,
      [one, two],
    );
  }
  for (const id of wiring.lost) {
    const { instance, part } = wiring.pieces.get(id) as Piece;
    begin(
      "not_simulated",
      `The ground of ${instance.name} is not joined straight to the other supplies. The twin cannot work out the voltages around it yet, so they are not known.`,
      part.pins.filter((p) => p.role === "ground").map((p) => ({ instance_id: id, pin_id: p.id })),
    );
  }
  for (const { pins, volts } of wiring.clashes) {
    const [one, two] = [name(pins[0]), name(pins[1])];
    begin(
      "short",
      `${one} and ${two} are joined, and one gives ${inVolts(volts[0])} and the other ${inVolts(volts[1])}. This is a short circuit. Do not plug it in.`,
      pins,
    );
  }
  checkSafety(wiring, board?.id, begin, limits);
  return checkMotors(wiring, board?.id, begin, limits);
}

/** A USB 2.0 port gives this much to a device that agrees nothing else with it. */
const USB_AMPS = 0.5;
/** From this much on, a light needs somewhere for its heat to go. */
const HOT_WATTS = 1;

/**
 * What can hurt a finished product and no voltage shows: two supplies that feed
 * each other, a light that runs hot and a supply that nothing protects. Heat is
 * not worked out, so those are named as not checked.
 */
function checkSafety(
  { pieces: all, net, pin, name, rails }: Wiring,
  board: string | undefined,
  begin: (kind: "two_supplies", text: string, pins: PinAt[]) => void,
  limits: Set<string>,
) {
  for (const { from, volts } of rails.values()) {
    const usb = from.find((at) => at.instance_id === board);
    const other = from.find((at) => at.instance_id !== board);
    // At different voltages it is a short circuit, which is said already.
    if (usb && other && Math.abs(volts - (known(pin(other)?.volts) ?? Number.NaN)) <= 0.01)
      begin(
        "two_supplies",
        `${name(usb)} and ${name(other)} are joined. With the board's USB cable in as well, the two supplies feed each other. Power the board from one of them only, or put a diode between them.`,
        [usb, other],
      );
  }
  const named = (pattern: RegExp) =>
    [...all.values()].some(({ instance, part }) => pattern.test(`${instance.name} ${part.name}`));
  let most = 0;
  for (const { instance, part } of all.values()) {
    if (instance.id === board) continue;
    let amps = 0;
    let volts = 0;
    for (const p of part.pins) {
      amps = Math.max(amps, known(p.max_amps) ?? 0);
      const here = rails.get(net({ instance_id: instance.id, pin_id: p.id }))?.volts ?? 0;
      volts = Math.max(volts, Number.isNaN(here) ? 0 : here);
    }
    if (part.pins.some((p) => p.role === "supply")) most += amps;
    // A light record says what it takes in its settings, and its legs are on no rail.
    const set = (name: string) => {
      const setting = part.settings[name];
      return (setting?.kind === "measured" && known(setting.value)) || 0;
    };
    const watts = Math.max(amps * volts, set("forward_voltage") * set("max_current"));
    const light = part.twin_model === "light" || /\bLED\b|\blamp\b/i.test(part.name);
    if (light && watts >= HOT_WATTS && !named(/heat ?sink/i))
      limits.add(
        `${instance.name} takes about ${Math.round(watts * 10) / 10} W and gets hot. No part is a heatsink, and openform does not work out heat. Check the maker's datasheet.`,
      );
  }
  if (most > USB_AMPS && !named(/\bfuse\b|polyfuse|\bPTC\b/i))
    limits.add(
      `The product can take ${inAmps(most)} and no part is a fuse. openform does not check what happens when a wire is shorted.`,
    );
}

/** Several parts may listen on these at once, because each message says who it is for. */
const BUS: readonly PinAbility[] = ["i2c_data", "i2c_clock", "spi_data", "spi_clock"];

/** Looks for wires with more on them than they are for. */
function checkShared(
  { pieces: all, net, pinsOn, pin, name, rails }: Wiring,
  board: string | undefined,
  begin: (kind: "short" | "outputs_fight" | "used_twice", text: string, pins: PinAt[]) => void,
  limits: Set<string>,
) {
  /** Pins that are one inside their part count once. */
  const once = (pins: PinAt[]) =>
    pins.filter((at, n) => {
      const same = all.get(at.instance_id)?.part.joined_pins.find((group) => group.includes(at.pin_id));
      return !pins.slice(0, n).some((b) => b.instance_id === at.instance_id && same?.includes(b.pin_id));
    });
  const onBus = (at: PinAt) => pin(at)?.can.some((ability) => BUS.includes(ability)) ?? false;
  /** Whether this wire, or what is behind one part with two ends such as a diode, goes to a pin of the board. */
  const isRead = (at: PinAt, besides: Net) => {
    const there = net(at);
    if (there === besides) return false;
    const onBoard = (n: Net) =>
      n !== besides && pinsOn(n).some((o) => o.instance_id === board && pin(o)?.role === "input_or_output");
    return (
      onBoard(there) ||
      pinsOn(there).some((o) => {
        const ends = all.get(o.instance_id)?.part.pins ?? [];
        return ends.length === 2 && ends.some((p) => onBoard(net({ instance_id: o.instance_id, pin_id: p.id })));
      })
    );
  };
  const nets = new Set<Net>();
  for (const { instance, part } of all.values())
    for (const p of part.pins) nets.add(net({ instance_id: instance.id, pin_id: p.id }));
  for (const here of nets) {
    const pins = once(pinsOn(here));
    const outputs = pins.filter((at) => pin(at)?.role === "output");
    const rail = rails.get(here);
    if (rail) {
      for (const at of outputs)
        begin(
          "short",
          `${name(at)} sets its own voltage, and it is joined to ${name(rail.at)}. As soon as the two differ, this is a short circuit. Take that wire away.`,
          [at, rail.at],
        );
      continue;
    }
    const [one, two] = outputs;
    if (outputs.length > 1 && outputs.every(onBus))
      limits.add(
        `${list(outputs.map(name))} share one wire of a bus. That works only while no more than one of them is selected at a time, which is not checked.`,
      );
    else if (one && two)
      begin(
        "outputs_fight",
        `${name(one)} and ${name(two)} both set the voltage of one wire. When they differ, this can break them. Give each a wire of its own.`,
        outputs,
      );
    const [own, second] = pins.filter((at) => at.instance_id === board && pin(at)?.role === "input_or_output");
    if (own && second)
      begin(
        "used_twice",
        `${name(own)} and ${name(second)} are joined. When the firmware sets one high and the other low, this can break ${all.get(own.instance_id)?.instance.name}. Use only one of them there.`,
        [own, second],
      );
    if (!own) continue;
    const users = pins.filter((at) => {
      if (at.instance_id === board) return false;
      const role = pin(at)?.role;
      const model = MODELS.get(all.get(at.instance_id)?.part.twin_model ?? "");
      return (
        role === "input" ||
        role === "input_or_output" ||
        role === "output" ||
        // A switch puts a voltage on the wire when somebody presses it.
        Boolean(model?.closes?.some((pair) => pair.includes(at.pin_id)))
      );
    });
    // The keys of a grid count as one. Each joins two pins of the board, which looks at one row after another.
    const isKey = ({ instance_id, pin_id }: PinAt) =>
      MODELS.get(all.get(instance_id)?.part.twin_model ?? "")?.closes?.some(
        (pair) => pair.includes(pin_id) && pair.some((id) => isRead({ instance_id, pin_id: id }, here)),
      );
    const who = new Set(users.map((at) => at.instance_id));
    if (new Set(users.map((at) => (isKey(at) ? "" : at.instance_id))).size < 2 || users.every(onBus)) continue;
    begin(
      "used_twice",
      `${name(own)} is used by ${list([...who].map((id) => all.get(id)?.instance.name ?? id))}, so they share one signal. Move one to a free pin if they should work apart.`,
      [own, ...users],
    );
  }
}

/** An input a little below ground does no harm. The ATmega328P datasheet allows this much. */
export const LOWEST_VOLTS = -0.5;
export const tooLow = (pin: string, volts: number) =>
  `${pin} gets ${inVolts(volts)}, which is below its ground. This can break it.`;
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
  board: string | undefined,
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
  /** Without those whose current the circuit works out by itself. */
  const besides = new Map<Net, Eaters>();
  const eat = (rail: Net, piece: Piece, at: PinAt, amps: number | undefined) => {
    const [from] = rails.get(rail)?.from ?? [];
    if (!from) return;
    if (amps === undefined) {
      limits.add(`How much current ${piece.instance.name} takes is not known, so ${name(from)} is not fully checked.`);
      return;
    }
    const inCircuit = piece.part.twin_model === "dc-motor" && windingOhms(piece.part.actuator) !== undefined;
    for (const on of inCircuit ? [all] : [all, besides]) {
      const mine = on.get(rail) ?? { amps: 0, names: [], pins: [] };
      on.set(rail, mine);
      mine.amps += amps;
      mine.names.push(piece.instance.name);
      mine.pins.push(at);
    }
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
    // One with a supply pin of its own has its electronics in between, and was counted above.
    if (piece.part.pins.some((p) => p.role === "supply")) continue;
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
    const most = wiring.strength(rails.get(place) as Rail);
    if (most === undefined && from.instance_id === board && rails.get(place)?.volts === 5 && amps > USB_AMPS)
      begin(
        "too_much_current",
        `${list(names)} can take ${inAmps(amps)} from ${name(from)}, which comes from the board's USB cable. A plain USB port gives ${inAmps(USB_AMPS)}. Feed it from a supply of its own.`,
        [from, ...pins],
      );
    else if (most === undefined) limits.add(unknownGive(name(from)));
    else if (amps > most) {
      begin(
        "too_much_current",
        `${list(names)} can take ${inAmps(amps)} from ${name(from)} at worst, and it gives ${inAmps(most)}. Give it a power supply of its own, and connect that supply's ground (GND) to the board's ground.`,
        [from, ...pins],
      );
    }
  }
  return besides;
}

export const unknownGive = (pin: string) => `How much current ${pin} can give is not known.`;
