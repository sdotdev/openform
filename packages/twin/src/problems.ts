import type { PinAt } from "@openform/contracts";

export type ProblemKind =
  | "missing_ground"
  | "not_powered"
  | "wrong_voltage"
  | "wrong_pin"
  | "outputs_fight"
  | "used_twice"
  | "short"
  | "too_much_current"
  | "two_supplies"
  | "floating"
  | "unclear_level"
  | "backwards"
  | "same_address"
  | "too_fast"
  | "stalled"
  | "snapped"
  | "tips"
  | "overloaded"
  | "unsupported"
  | "wire_pulled"
  | "wire_twisted"
  | "wire_caught"
  | "unknown_value"
  | "no_model"
  | "not_simulated";

export interface Problem {
  kind: ProblemKind;
  /** What is wrong and what to do, in plain words. */
  text: string;
  /** The pins it is about, so that an arrow can point at them. */
  pins: PinAt[];
  /** In simulated time. Wiring problems are there from the start, at 0. */
  first_seconds: number;
  last_seconds: number;
  /** How often it began. */
  times: number;
  /** Whether it is happening now. */
  now: boolean;
}

/** Keeps one entry for each problem, however often it comes back, so a long run needs no more memory. */
export class Problems {
  readonly #all = new Map<string, Problem>();

  /** `about` names what it is about, for a text whose figures change. */
  begin(seconds: number, kind: ProblemKind, text: string, pins: PinAt[] = [], about?: string) {
    const key = `${kind}|${pins.map((p) => `${p.instance_id}/${p.pin_id}`).join()}|${pins.length ? "" : (about ?? text)}`;
    const old = this.#all.get(key);
    if (!old) {
      this.#all.set(key, { kind, text, pins, first_seconds: seconds, last_seconds: seconds, times: 1, now: true });
    } else {
      if (!old.now) {
        old.times++;
        // Its figures can be others this time.
        old.text = text;
      }
      old.now = true;
      old.last_seconds = seconds;
    }
    return key;
  }

  end(seconds: number, key: string) {
    const problem = this.#all.get(key);
    if (!problem?.now) return;
    problem.now = false;
    problem.last_seconds = seconds;
  }

  /** What `begin` gave for every problem until now. */
  keys(): Set<string> {
    return new Set(this.#all.keys());
  }

  list(): Problem[] {
    return [...this.#all.values()].map((problem) => ({ ...problem }));
  }
}
