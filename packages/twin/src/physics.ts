// The elastic and free things of a run: lines that pull, and what falls or flies.
import type { InstanceId, JointId } from "@openform/contracts";
import { energy, type Line, points, stretch, towards, type Where } from "./lines.ts";
import type { Flying, Loose } from "./loose.ts";
import type { Mechanism } from "./motion.ts";
import type { Problems } from "./problems.ts";
import { add, dot, length, minus, type Pose, scale, type Vector } from "./space.ts";

/** What is not lost inside the rubber or the metal on the way back: rubber loses much as heat. */
const GIVEN_BACK = { "rubber-band": 0.7, string: 0.5, spring: 0.95 };
/** Rubber breaks at about six times its length. */
const RUBBER_MOST = 6;
/** In seconds. One tick of the twin. */
const STEP = 0.001;
/** In degrees or mm. The energy is compared this far to each side. */
const NUDGE = 0.01;

export interface LineNow {
  /** The way it runs now. */
  points: Vector[];
  /** In N. */
  tension_n: number;
  state: "taut" | "slack" | "flying" | "snapped";
  /** How far it has flown since it was let go, in mm. */
  flew_mm?: number;
}

interface State {
  line: Line;
  /** The side of `lets_go` that the joint started on. */
  side?: number;
  flying?: Flying | undefined;
  snapped?: boolean;
  last?: number;
  /** For each spot in the middle that rests on a loose piece: the side of the straight line it began on. */
  rests: Map<number, Vector>;
}

export class Physics {
  readonly #mechanism: Mechanism;
  readonly #loose: Loose | undefined;
  readonly #problems: Problems;
  readonly #where: Where;
  readonly #lines: State[];

  constructor(mechanism: Mechanism, lines: Line[], loose: Loose | undefined, where: Where, problems: Problems) {
    this.#mechanism = mechanism;
    this.#loose = loose;
    this.#where = where;
    this.#problems = problems;
    this.#lines = lines.map((given) => {
      // A stiff line on a light piece would shake it apart at this step. The whole line is softened to what
      // the step can follow, so that what it pulls with and what it does are the same.
      const lightest = Math.min(
        ...given.ties.map((t) => (loose?.has(t.instance_id) ? loose.mass(t.instance_id) : Infinity)),
      );
      const line = { ...given, stiffness: Math.min(given.stiffness, (0.25 * lightest) / STEP ** 2 / 1000) };
      const start = line.letsGo && mechanism.position(line.letsGo.joint_id) - line.letsGo.position;
      const way = points(line, where);
      const rests = new Map<number, Vector>();
      line.ties.forEach((tie, n) => {
        if (!way || n === 0 || n === line.ties.length - 1 || !loose?.has(tie.instance_id)) return;
        rests.set(n, aside(way, n));
      });
      return { line, rests, ...(start !== undefined && { side: Math.sign(start) }) };
    });
  }

  free() {
    this.#loose?.free();
  }

  get joints(): JointId[] {
    const ids = this.#lines.flatMap(({ line }) => [
      ...line.ties.flatMap((t) => this.#mechanism.chain(t.instance_id).map((j) => j.id)),
      ...(line.winds ? [line.winds.joint_id] : []),
    ]);
    return [...new Set(ids.map((id) => this.#mechanism.lead(id)[0]))];
  }

  /**
   * The torque or force that it takes to hold a joint against the lines, in the units of `Load.hold`,
   * and how fast that grows as the joint moves.
   */
  hold(joint: JointId): { hold: number; stiffness: number } {
    const pulling = this.#lines.filter((s) => !s.flying && !s.snapped);
    if (!pulling.length) return { hold: 0, stiffness: 0 };
    const at = this.#mechanism.position(joint);
    const total = (position: number) => {
      this.#mechanism.move(joint, position);
      return pulling.reduce((sum, { line }) => sum + energy(line, this.#mechanism, this.#where), 0);
    };
    const [more, less, here] = [total(at + NUDGE), total(at - NUDGE), total(at)];
    this.#mechanism.move(joint, at);
    return { hold: (more - less) / (2 * NUDGE), stiffness: Math.max(0, (more - 2 * here + less) / NUDGE ** 2) };
  }

  /** Breaks what is pulled too hard, before any motor is asked to hold it. */
  snap(now: number) {
    for (const state of this.#lines) {
      if (state.flying || state.snapped) continue;
      const { line } = state;
      const way = points(line, this.#where);
      if (!way) continue;
      const over = stretch(line, way, this.#mechanism);
      const newtons = line.stiffness * over;
      const rubber = line.kind === "rubber-band" && over > (RUBBER_MOST - 1) * line.free;
      if (newtons <= line.breaks && !rubber) continue;
      state.snapped = true;
      this.#problems.begin(
        now,
        "snapped",
        `${line.name} snapped. It was pulled with about ${newtons.toFixed(1)} N to ${Math.round(over)} mm past its length. Use a longer or stronger one, or stretch it less.`,
        [],
        `snapped ${line.id}`,
      );
    }
  }

  /** One step. True while anything moves. */
  step(seconds: number, moved: ((pose: Pose) => Pose) | undefined): boolean {
    for (const state of this.#lines) {
      if (state.flying || state.snapped) continue;
      const { line } = state;
      const way = points(line, this.#where);
      if (!way) continue;
      const over = stretch(line, way, this.#mechanism);
      const newtons = line.stiffness * over;
      if (line.letsGo && state.side !== undefined) {
        const side = Math.sign(this.#mechanism.position(line.letsGo.joint_id) - line.letsGo.position);
        if (side !== state.side) {
          this.#letGo(state, way, over);
          continue;
        }
      }
      this.#pull(state, way, newtons, over, seconds);
      state.last = over;
    }
    return this.#loose?.step(seconds, moved) ?? false;
  }

  /** The last end lets go, and the line flies past its first end with what the stretch had stored. */
  #letGo(state: State, way: Vector[], over: number) {
    const { line } = state;
    const first = way[0] as Vector;
    const last = way.at(-1) as Vector;
    // N/mm × mm² is mJ, and with kg that gives m/s.
    const joules = (0.5 * line.stiffness * over * over * GIVEN_BACK[line.kind]) / 1000;
    const speed = Math.sqrt((2 * joules) / line.kg) * 1000;
    const from = scale(add(first, last), 0.5);
    state.flying = this.#loose?.throw(from, scale(towards(last, first), speed), line.kg);
    state.snapped = !state.flying;
  }

  #pull(state: State, way: Vector[], newtons: number, over: number, seconds: number) {
    const loose = this.#loose;
    if (!loose) return;
    const { line } = state;
    // A stiff line on a light piece would shake it apart at this step, so it is softened to what the step can follow.
    const rate = state.last === undefined ? 0 : (over - state.last) / seconds;
    line.ties.forEach((tie, n) => {
      if (!loose.has(tie.instance_id)) return;
      const resting = state.rests.get(n);
      if (resting && (newtons === 0 ? state.last !== undefined && state.last > 0 : dot(aside(way, n), resting) <= 0)) {
        state.rests.delete(n);
        line.ties = line.ties.filter((_, m) => m !== n);
        return;
      }
      const kg = loose.mass(tie.instance_id);
      // Enough damping that a string does not bounce for ever, in N for each mm/s.
      const damping = newtons === 0 ? 0 : 0.6 * Math.sqrt((line.stiffness * kg) / 1000);
      const pull = Math.max(0, Math.abs(newtons) + damping * rate) * Math.sign(newtons || 1);
      const here = way[n];
      if (!here) return;
      let force: Vector = [0, 0, 0];
      for (const other of [way[n - 1], way[n + 1]]) {
        if (other) force = add(force, scale(towards(here, other), pull));
      }
      loose.pull(tie.instance_id, force, here, seconds);
    });
  }

  /** What the lines pull on the pieces that are held up by the product, in N at a spot. */
  pulls(): { piece: InstanceId; at: Vector; force: Vector }[] {
    return this.#lines.flatMap(({ line, flying, snapped }) => {
      const way = !flying && !snapped && points(line, this.#where);
      if (!way) return [];
      const newtons = line.stiffness * stretch(line, way, this.#mechanism);
      if (!newtons) return [];
      return line.ties.flatMap(({ instance_id }, n) => {
        if (this.#loose?.has(instance_id)) return [];
        const here = way[n] as Vector;
        let force: Vector = [0, 0, 0];
        for (const other of [way[n - 1], way[n + 1]]) {
          if (other) force = add(force, scale(towards(here, other), newtons));
        }
        return [{ piece: instance_id, at: here, force }];
      });
    });
  }

  frame(): Record<InstanceId, LineNow> {
    return Object.fromEntries(
      this.#lines.map(({ line, flying, snapped }) => {
        if (flying) {
          const { x, y, z } = flying.body.translation();
          const at: Vector = [x, y, z];
          const flew = length(minus(at, flying.from));
          return [
            line.id,
            { points: [add(at, [-5, 0, 0]), add(at, [5, 0, 0])], tension_n: 0, state: "flying", flew_mm: flew },
          ];
        }
        const way = points(line, this.#where) ?? [];
        const newtons = snapped ? 0 : line.stiffness * stretch(line, way, this.#mechanism);
        const state = snapped ? "snapped" : newtons ? "taut" : "slack";
        return [line.id, { points: snapped ? [] : way, tension_n: newtons, state }];
      }),
    );
  }
}

/** How far spot `n` is off the straight line between its two neighbours. */
function aside(way: Vector[], n: number): Vector {
  const a = way[n - 1] as Vector;
  const along = towards(a, way[n + 1] as Vector);
  const from = minus(way[n] as Vector, a);
  return minus(from, scale(along, dot(from, along)));
}
