// One part on its own, without a board or wires.
import { MODELS } from "../src/index.ts";
import type { Surroundings } from "../src/parts/model.ts";
import type * as b from "./build.ts";

/** Stands in for the circuit around one part. The test sets the time and the voltages. */
export function bench(part: typeof b.servo) {
  const model = MODELS.get(part.twin_model ?? "");
  if (!model) throw new Error("There is no such model.");
  const volts: Record<string, number> = { power: 5 };
  const problems: string[] = [];
  const solved: string[] = [];
  const bench = { seconds: 0, volts, problems, solved };
  const around: Surroundings = {
    part,
    name: part.id,
    pinName: (pin) => pin,
    get seconds() {
      return bench.seconds;
    },
    powered: true,
    net: () => 0,
    volts: (pin) => {
      const at = volts[pin];
      return at === undefined ? { state: "floating" } : { state: "known", volts: at };
    },
    add: (element) => element,
    hold: () => {},
    change: (what) => what(),
    amps: () => 0,
    closed: () => false,
    problem: (kind) => {
      problems.push(kind);
      return kind;
    },
    solved: (problem) => {
      if (problem) solved.push(problem);
    },
    held: () => true,
    unsure: () => {},
    after: undefined,
    wallAhead: () => undefined,
    transmit: () => {},
    power: () => {},
  };
  return {
    ...bench,
    run: model.start(around),
    wait: (seconds: number) => {
      bench.seconds += seconds;
    },
  };
}

/** A servo that gets pulses of any length, 20 ms apart. */
export function pulsed(part: typeof b.servo) {
  const made = bench(part);
  return {
    ...made,
    pulse(microseconds: number) {
      made.volts.signal = 5;
      made.run.changed?.();
      made.wait(microseconds * 1e-6);
      made.volts.signal = 0;
      made.run.changed?.();
      made.wait(0.02 - microseconds * 1e-6);
    },
    see() {
      const now = made.run.read();
      if (now.kind !== "servo") throw new Error("Not a servo.");
      return now;
    },
  };
}
