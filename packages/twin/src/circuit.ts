/**
 * Works out the voltage of every wire and the current through every part of a
 * circuit made of supplies, chip pins, resistors, switches and lights.
 *
 * How: supplies and output pins hold their wire at a fixed voltage. The rest
 * follows from Kirchhoff's current law. A light passes no current below its
 * forward voltage, and drops exactly that voltage above it. A motor is a
 * resistance behind the voltage that it makes itself.
 *
 * Left out: the resistance inside supplies and chip pins, so currents come out
 * slightly high and warnings slightly early; the slope of a light's curve; and
 * capacitance and inductance, so every change is instant.
 */

export type Net = number;

export type Element =
  | { kind: "resistor"; a: Net; b: Net; ohms: number | undefined }
  | { kind: "switch"; a: Net; b: Net; closed: boolean }
  | { kind: "light"; a: Net; b: Net; forward: number | undefined; ohms?: number }
  /** A motor: a resistance, and the voltage that it makes itself while it turns, against a to b. */
  | { kind: "winding"; a: Net; b: Net; ohms: number; back: number };

/** Something that holds its net at a voltage, or pulls it there through a resistance. */
export interface Source {
  key: string;
  net: Net;
  /** NaN when it drives the net and nobody knows at which voltage. */
  volts: number;
  /** Zero for a supply or an output pin. */
  ohms: number;
  on: boolean;
  /** A supply or ground, which wins over a pin when both hold one net. */
  strong: boolean;
}

export type NetState =
  /** `volts` holds. */
  | "known"
  /** Nothing sets it. */
  | "floating"
  /** Two sources disagree about it. */
  | "fought"
  /** It depends on a figure that nobody knows. */
  | "unknown";

export interface Solution {
  net(net: Net): { state: NetState; volts?: number };
  /** Whether a source holds this net itself, so that its voltage stays however much current it gives. */
  holds(net: Net): boolean;
  /**
   * How far a wire that nothing sets is pulled up through lights that are off. They pass
   * next to nothing, but that is enough to put a voltage on an input. Undefined when nothing does.
   */
  pulled(net: Net): number | undefined;
  /** Through each element from a to b. Infinity when nothing limits it, undefined when it is not known. */
  amps(element: Element): number | undefined;
  /** Whether current can flow through it, because something joins its two sides or sets the voltage on both. */
  closed(element: Element): boolean;
  /** What each group of sources on one wire gives together. Negative when it takes current in. */
  given: { sources: Source[]; amps: number | undefined }[];
  /** Pairs of sources that hold one wire at different voltages. */
  fights: [Source, Source][];
}

/** A light that conducts, closed so tightly that its own drop is all that counts. */
const LIGHT_OHMS = 1e-3;
/** What leaks through a light that is off. It only gives lights in a row a voltage to start from. */
const LEAK = 1e-9;
/** More than this means that nothing in the circuit limits the current. */
const NO_LIMIT_AMPS = 20;
const SAME_VOLTS = 0.01;
const MOST_KEPT = 256;

export class Groups {
  readonly #of = new Map<Net, Net>();
  find(net: Net): Net {
    let top = net;
    for (let up = this.#of.get(top); up !== undefined && up !== top; up = this.#of.get(top)) top = up;
    // Straight to the top next time.
    for (let here = net; here !== top; ) {
      const up = this.#of.get(here) ?? top;
      this.#of.set(here, top);
      here = up;
    }
    return top;
  }
  join(a: Net, b: Net) {
    this.#of.set(this.find(a), this.find(b));
  }
}

function solveLinear(matrix: number[][], right: number[]): number[] {
  const n = right.length;
  for (let column = 0; column < n; column++) {
    let best = column;
    for (let row = column + 1; row < n; row++) {
      if (Math.abs(matrix[row]?.[column] ?? 0) > Math.abs(matrix[best]?.[column] ?? 0)) best = row;
    }
    [matrix[column], matrix[best]] = [matrix[best] as number[], matrix[column] as number[]];
    [right[column], right[best]] = [right[best] as number, right[column] as number];
    const pivot = matrix[column] as number[];
    for (let row = column + 1; row < n; row++) {
      const line = matrix[row] as number[];
      const share = (line[column] as number) / (pivot[column] as number);
      if (share === 0) continue;
      for (let k = column; k < n; k++) line[k] = (line[k] as number) - share * (pivot[k] as number);
      right[row] = (right[row] as number) - share * (right[column] as number);
    }
  }
  for (let row = n - 1; row >= 0; row--) {
    const line = matrix[row] as number[];
    let sum = right[row] as number;
    for (let k = row + 1; k < n; k++) sum -= (line[k] as number) * (right[k] as number);
    right[row] = sum / (line[row] as number);
  }
  return right;
}

/** Solves one connected piece of a circuit. */
export function solve(elements: readonly Element[], sources: readonly Source[]): Solution {
  const groups = new Groups();
  for (const element of elements) if (element.kind === "switch" && element.closed) groups.join(element.a, element.b);

  const fixed = new Map<Net, { sources: Source[]; volts: number }>();
  const fights: [Source, Source][] = [];
  const fought = new Set<Net>();
  for (const source of sources) {
    if (!source.on || source.ohms > 0) continue;
    const net = groups.find(source.net);
    const held = fixed.get(net);
    if (!held) {
      fixed.set(net, { sources: [source], volts: source.volts });
      continue;
    }
    const other = held.sources.find((s) => Math.abs(s.volts - source.volts) > SAME_VOLTS);
    if (other) {
      fights.push([other, source]);
      fought.add(net);
    }
    held.sources.push(source);
    if (source.strong || Number.isNaN(source.volts)) held.volts = source.volts;
  }
  // A supply is stiff enough to hold its voltage against a chip pin. Between two pins, nobody can say.
  for (const [net, held] of fixed) {
    const strong = held.sources.filter((s) => s.strong);
    if (!fought.has(net)) continue;
    const agree = strong.length > 0 && strong.every((s) => Math.abs(s.volts - (strong[0]?.volts ?? 0)) <= SAME_VOLTS);
    held.volts = agree ? (strong[0]?.volts ?? Number.NaN) : Number.NaN;
  }

  interface Branch {
    a: Net;
    b: Net;
    siemens: number;
    /** The voltage it takes off from a to b. */
    drop: number;
    element: Element;
    /** For a light. Undefined when a voltage beside it is not known, so that nobody can say. */
    lit?: boolean | undefined;
  }
  const branches: Branch[] = [];
  const pulls: { net: Net; siemens: number; volts: number }[] = [];
  /** Motors with both ends joined. What they make themselves flows round, and brakes them. */
  const shorted = new Map<Element, number>();
  let missing = false;
  for (const element of elements) {
    if (element.kind === "switch") continue;
    const a = groups.find(element.a);
    const b = groups.find(element.b);
    if (a === b) {
      if (element.kind === "winding") shorted.set(element, -element.back / element.ohms);
      continue;
    }
    if (element.kind === "resistor") {
      if (element.ohms === undefined) missing = true;
      else branches.push({ a, b, siemens: 1 / element.ohms, drop: 0, element });
    } else if (element.kind === "winding") {
      branches.push({ a, b, siemens: 1 / element.ohms, drop: element.back, element });
    } else if (element.forward === undefined) missing = true;
    else branches.push({ a, b, siemens: LEAK, drop: 0, element, lit: false });
  }
  for (const source of sources) {
    if (source.on && source.ohms > 0) {
      pulls.push({ net: groups.find(source.net), siemens: 1 / source.ohms, volts: source.volts });
    }
  }

  const free: Net[] = [];
  const place = new Map<Net, number>();
  const meet = (net: Net) => {
    if (fixed.has(net) || place.has(net)) return;
    place.set(net, free.length);
    free.push(net);
  };
  for (const { a, b } of branches) {
    meet(a);
    meet(b);
  }
  for (const { net } of pulls) meet(net);

  let volts: number[] = [];
  const at = (net: Net) => fixed.get(net)?.volts ?? volts[place.get(net) ?? -1] ?? Number.NaN;
  const lights = branches.filter((branch) => branch.element.kind === "light");
  // Each round turns at most one light on or off, starting with the clearest case, so it settles.
  for (let round = 0; round <= 4 * lights.length + 1; round++) {
    const matrix = free.map(() => free.map(() => 0));
    const right = free.map(() => 0);
    for (let n = 0; n < free.length; n++) (matrix[n] as number[])[n] = 1e-12;
    const add = (row: number | undefined, other: Net, siemens: number, offset: number) => {
      if (row === undefined) return;
      const line = matrix[row] as number[];
      line[row] = (line[row] as number) + siemens;
      const column = place.get(other);
      if (column === undefined) right[row] = (right[row] as number) + siemens * at(other);
      else line[column] = (line[column] as number) - siemens;
      right[row] = (right[row] as number) + siemens * offset;
    };
    for (const { a, b, siemens, drop } of branches) {
      add(place.get(a), b, siemens, drop);
      add(place.get(b), a, siemens, -drop);
    }
    for (const { net, siemens, volts: pulled } of pulls) {
      const row = place.get(net);
      if (row === undefined) continue;
      (matrix[row] as number[])[row] = ((matrix[row] as number[])[row] as number) + siemens;
      right[row] = (right[row] as number) + siemens * pulled;
    }
    volts = solveLinear(matrix, right);
    let worst: Branch | undefined;
    let most = 1e-9;
    for (const light of lights) {
      const forward = light.element.kind === "light" ? (light.element.forward ?? 0) : 0;
      const over = at(light.a) - at(light.b) - forward;
      const wrong = light.lit ? -over : over;
      if (wrong > most) {
        most = wrong;
        worst = light;
      }
    }
    if (!worst) break;
    worst.lit = !worst.lit;
    worst.siemens = worst.lit ? 1 / ((worst.element.kind === "light" && worst.element.ohms) || LIGHT_OHMS) : LEAK;
    worst.drop = worst.lit && worst.element.kind === "light" ? (worst.element.forward ?? 0) : 0;
  }

  for (const light of lights) if (Number.isNaN(at(light.a) - at(light.b))) light.lit = undefined;

  // A net has a voltage only when something real ties it to a source, not a leak.
  const tied = new Groups();
  for (const branch of branches) if (branch.lit !== false) tied.join(branch.a, branch.b);
  const live = new Set([...fixed.keys(), ...pulls.map((p) => p.net)].map((net) => tied.find(net)));

  const through = new Map<Element, number | undefined>(shorted);
  const sensible = (amps: number) => {
    if (Number.isNaN(amps)) return undefined;
    return Math.abs(amps) > NO_LIMIT_AMPS ? Math.sign(amps) * Number.POSITIVE_INFINITY : amps;
  };
  for (const { a, b, siemens, drop, element, lit } of branches) {
    through.set(element, sensible(lit === false ? 0 : (at(a) - at(b) - drop) * siemens));
  }

  const given = [...fixed].map(([net, held]) => {
    let amps = 0;
    for (const branch of branches) {
      if (branch.lit === false || (branch.a !== net && branch.b !== net)) continue;
      const flow = (at(branch.a) - at(branch.b) - branch.drop) * branch.siemens;
      amps += branch.a === net ? flow : -flow;
    }
    for (const pull of pulls) if (pull.net === net) amps += (held.volts - pull.volts) * pull.siemens;
    return { sources: held.sources, amps: missing ? undefined : sensible(amps) };
  });

  return {
    net(net) {
      const group = groups.find(net);
      const held = fixed.get(group);
      if (held) {
        if (!Number.isNaN(held.volts)) return { state: "known", volts: held.volts };
        return { state: fought.has(group) ? "fought" : "unknown" };
      }
      if (missing) return { state: "unknown" };
      const value = at(group);
      if (!place.has(group) || !live.has(tied.find(group))) return { state: "floating" };
      return Number.isNaN(value) ? { state: "unknown" } : { state: "known", volts: value };
    },
    amps(element) {
      if (missing) return undefined;
      // Known to nobody is not the same as none.
      return through.has(element) ? through.get(element) : 0;
    },
    closed(element) {
      if (shorted.has(element)) return true;
      const rest = new Groups();
      for (const branch of branches) {
        if (branch.element !== element && branch.lit !== false) rest.join(branch.a, branch.b);
      }
      const set = new Set([...fixed.keys(), ...pulls.map((p) => p.net)].map((net) => rest.find(net)));
      const [a, b] = [element.a, element.b].map((net) => rest.find(groups.find(net))) as [Net, Net];
      return a === b || (set.has(a) && set.has(b));
    },
    pulled(net) {
      const best = new Map<Net, number>();
      for (const [held, { volts: at }] of fixed) if (!Number.isNaN(at)) best.set(held, at);
      const raise = (to: Net, volts: number) => {
        if (fixed.has(to) || volts <= (best.get(to) ?? Number.NEGATIVE_INFINITY)) return false;
        best.set(to, volts);
        return true;
      };
      for (let more = true; more; ) {
        more = false;
        for (const { a, b, element } of branches) {
          const drop = element.kind === "light" ? (element.forward ?? 0) : 0;
          if (raise(b, (best.get(a) ?? Number.NEGATIVE_INFINITY) - drop)) more = true;
          if (element.kind !== "light" && raise(a, best.get(b) ?? Number.NEGATIVE_INFINITY)) more = true;
        }
      }
      return best.get(groups.find(net));
    },
    holds: (net) => fixed.has(groups.find(net)),
    given,
    fights,
  };
}

/** The parts of a circuit that one change can reach, with the answers for the states it was in lately. */
export class Island {
  readonly elements: Element[] = [];
  readonly sources: Source[] = [];
  readonly nets = new Set<Net>();
  solution: Solution = solve([], []);
  readonly #kept = new Map<string, Solution>();

  update() {
    let key = "";
    for (const s of this.sources) key += s.on ? `${s.volts}/${s.ohms},` : "-,";
    for (const e of this.elements) {
      if (e.kind === "switch") key += e.closed ? "1," : "0,";
      else if (e.kind === "resistor") key += `${e.ohms},`;
      else if (e.kind === "winding") key += `${e.back},`;
    }
    let solution = this.#kept.get(key);
    if (!solution) {
      solution = solve(this.elements, this.sources);
      // A dial has endless positions, so old answers must go.
      if (this.#kept.size >= MOST_KEPT) this.#kept.clear();
      this.#kept.set(key, solution);
    }
    const changed = solution !== this.solution;
    this.solution = solution;
    return changed;
  }
}

/** Splits a circuit where a supply holds a wire, because no change can pass through there. */
export function islands(elements: readonly Element[], sources: readonly Source[]): Island[] {
  const rails = new Map(sources.filter((s) => s.strong && s.on).map((s) => [s.net, s]));
  const groups = new Groups();
  for (const { a, b } of elements) if (!rails.has(a) && !rails.has(b)) groups.join(a, b);
  const all = new Map<Net, Island>();
  const island = (net: Net) => {
    const key = groups.find(net);
    let found = all.get(key);
    if (!found) {
      found = new Island();
      all.set(key, found);
    }
    found.nets.add(net);
    return found;
  };
  const strong = sources.filter((s) => s.strong);
  for (const element of elements) {
    // Something between two supplies is an island of its own, under one of their names.
    const home = rails.has(element.a) ? element.b : element.a;
    const mine = island(home);
    mine.elements.push(element);
    for (const net of [element.a, element.b]) {
      mine.nets.add(net);
      if (!rails.has(net)) continue;
      for (const s of strong) if (s.net === net && !mine.sources.includes(s)) mine.sources.push(s);
    }
  }
  for (const source of sources) {
    const mine = island(source.net);
    if (!mine.sources.includes(source)) mine.sources.push(source);
  }
  return [...all.values()];
}
