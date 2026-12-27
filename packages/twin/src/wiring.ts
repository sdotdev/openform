import type { Pin, PinAt, Project } from "@openform/contracts";
import type { Net } from "./circuit.ts";
import { MODELS } from "./parts/index.ts";
import type { Problems } from "./problems.ts";
import { inAmps, inVolts, known, type Piece, type PinKey, pieces, pinKey, range } from "./values.ts";

/** A wire that a supply or the ground holds at a voltage. */
export interface Rail {
  volts: number;
  /** The supplies on it. Empty for ground. */
  from: PinAt[];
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
  ground: Net | undefined;
  /** Whether a piece's ground and supply pins have what they need. */
  powered(instance: string): boolean;
}

const list = (names: string[]) =>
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

  const firstGround = board === undefined ? undefined : own(board, "ground")[0];
  const ground = firstGround && net(firstGround);
  const grounded = (instance: string) => {
    const grounds = own(instance, "ground");
    return ground !== undefined && grounds.length > 0 && grounds.some((at) => net(at) === ground);
  };
  const rails = new Map<Net, Rail>();
  if (ground !== undefined) rails.set(ground, { volts: 0, from: [] });
  for (const id of all.keys()) {
    // Without a shared ground, the voltage of a supply means nothing to the rest.
    if (!grounded(id)) continue;
    for (const at of own(id, "source")) {
      const place = net(at);
      const rail = rails.get(place);
      if (rail) rail.from.push(at);
      else rails.set(place, { volts: known(pin(at)?.volts) ?? Number.NaN, from: [at] });
    }
  }
  return {
    pieces: all,
    net,
    pinsOn: (n) => members[n] ?? [],
    pin,
    name: (at) => `${all.get(at.instance_id)?.instance.name ?? at.instance_id} ${pin(at)?.label ?? at.pin_id}`,
    rails,
    ground,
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
) {
  const { name, net, pin, rails, ground, pinsOn } = wiring;
  const begin = (kind: Parameters<Problems["begin"]>[1], text: string, pins: PinAt[] = []) =>
    problems.begin(0, kind, text, pins);
  const wired = new Set(project.wires.flatMap((w) => [pinKey(w.from), pinKey(w.to)]));
  const someGround = board && wiring.pieces.get(board.id)?.part.pins.find((p) => p.role === "ground");
  const boardGround = board && someGround && { instance_id: board.id, pin_id: someGround.id };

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

    if (!board || used.length === 0) continue;

    const grounds = part.pins.filter((p) => p.role === "ground");
    if (instance.id !== board.id && grounds.length > 0 && !grounds.some((p) => net(at(p)) === ground)) {
      const [first] = grounds;
      if (first && boardGround) {
        begin(
          "missing_ground",
          `${name(at(first))} is not joined to ${name(boardGround)}. They need a shared ground, or neither can read the other's voltages.`,
          [at(first), boardGround],
        );
      }
      continue;
    }
    for (const p of part.pins) {
      const rail = rails.get(net(at(p)));
      const accepted = range(p.volts);
      if (p.role === "supply" && instance.id !== board.id) {
        if (!rail) {
          begin("not_powered", `${name(at(p))} is not joined to a supply, so ${instance.name} is off.`, [at(p)]);
        } else if (Number.isNaN(rail.volts)) {
          limits.add(`${name(at(p))} is on a supply of unknown voltage, so ${instance.name} stays off.`);
        } else if (!accepted) {
          limits.add(
            `The record of ${instance.name} gives no range for ${p.label}, so its supply voltage is not checked.`,
          );
        } else if (rail.volts < accepted.low || rail.volts > accepted.high) {
          const [from] = rail.from;
          const giver = from ? name(from) : "Ground";
          begin(
            "wrong_voltage",
            `${giver} gives ${inVolts(rail.volts)}, and ${name(at(p))} needs ${inVolts(accepted.low)} to ${inVolts(accepted.high)}.`,
            from ? [from, at(p)] : [at(p)],
          );
        }
      }
      // An output that is set to 5 V must not reach an input that can only take 3.3 V.
      if (p.role === "input" || p.role === "input_or_output") {
        const most = instance.id === board.id && board.pins.includes(p.id) ? board.mostVolts : accepted?.high;
        const givers = pinsOn(net(at(p))).filter((other) => {
          const role = pin(other)?.role;
          return (
            other.instance_id !== instance.id && (role === "output" || role === "input_or_output" || role === "source")
          );
        });
        for (const giver of givers) {
          const volts = known(pin(giver)?.volts);
          if (volts === undefined) continue;
          if (most === undefined) {
            limits.add(`The record of ${instance.name} does not say how much voltage ${p.label} can take.`);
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
        if (instance.id === board.id || !p.can.includes(ability)) continue;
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

  for (const [place, rail] of rails) {
    const all = [...rail.from];
    if (place === ground && boardGround) all.unshift(boardGround);
    const voltage = (at: PinAt) => (at === boardGround ? 0 : (known(pin(at)?.volts) ?? Number.NaN));
    const [first] = all;
    const other = first && all.find((at) => Math.abs(voltage(at) - voltage(first)) > 0.01);
    if (first && other) {
      begin(
        "short",
        `${name(first)} and ${name(other)} are joined, and one gives ${inVolts(voltage(first))} and the other ${inVolts(voltage(other))}. This is a short circuit. Do not plug it in.`,
        [first, other],
      );
    }
  }
  if (board) checkMotors(wiring, begin, limits);
}

/** Compares what motors take when they are stuck with what feeds them. */
function checkMotors(
  wiring: Wiring,
  begin: (kind: "too_much_current", text: string, pins: PinAt[]) => void,
  limits: Set<string>,
) {
  const { pin, net, name, pinsOn, rails } = wiring;
  const stuck = (piece: Piece) => {
    const known_ = (piece.part.actuator?.ratings ?? []).map((r) => known(r.stall_amps));
    const numbers = known_.filter((n) => n !== undefined);
    return numbers.length > 0 ? Math.max(...numbers) : undefined;
  };
  // Everything that one supply feeds, at its worst.
  for (const rail of rails.values()) {
    const [from] = rail.from;
    if (!from) continue;
    const most = known(pin(from)?.max_amps);
    let sum = 0;
    const eaters: string[] = [];
    const at: PinAt[] = [];
    for (const eater of pinsOn(net(from))) {
      const piece = wiring.pieces.get(eater.instance_id);
      if (!piece || pin(eater)?.role !== "supply") continue;
      const amps = piece.part.actuator ? stuck(piece) : known(pin(eater)?.max_amps);
      if (amps === undefined) {
        limits.add(
          `How much current ${piece.instance.name} takes is not known, so ${name(from)} is not fully checked.`,
        );
        continue;
      }
      sum += amps;
      eaters.push(piece.instance.name);
      at.push(eater);
    }
    if (eaters.length === 0) continue;
    if (most === undefined) limits.add(`How much current ${name(from)} can give is not known.`);
    else if (sum > most) {
      begin(
        "too_much_current",
        `${list(eaters)} can take ${inAmps(sum)} from ${name(from)} at worst, and it gives ${inAmps(most)}. Use a separate supply, and join the grounds.`,
        [from, ...at],
      );
    }
  }
  // A plain motor straight on an output, or on a driver that is too small.
  for (const piece of wiring.pieces.values()) {
    if (piece.part.actuator?.control.control !== "voltage") continue;
    const amps = stuck(piece);
    for (const p of piece.part.pins) {
      const at = { instance_id: piece.instance.id, pin_id: p.id };
      for (const other of pinsOn(net(at))) {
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
