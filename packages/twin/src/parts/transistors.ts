// Transistors that switch a load: the switch between two legs that the third one closes.

import { settingNumber } from "../values.ts";
import type { PartModel, Surroundings } from "./model.ts";

/** A gate at or above this is on, and at or below the other off, when the record gives no figure. */
const ON_VOLTS = 3;
const OFF_VOLTS = 1;
/** What a base needs before it switches anything worth naming. */
const LEAST_BASE_AMPS = 1e-5;
/** How long a control leg may be left alone before it is said. Every pin floats while a board starts. */
const STARTING_SECONDS = 0.05;

function read(on: boolean) {
  return { kind: "transistor" as const, on };
}

/** An N-channel MOSFET used as a switch on the low side. */
export const mosfet: PartModel = {
  name: "mosfet",
  pins: ["gate", "drain", "source"],
  settings: { on_voltage: "The voltage from gate to source at which it is fully on, in V" },
  units: { on_voltage: "V" },
  closes: [["drain", "source"]],
  currents: "Drain and source are joined while the gate is high enough above the source, and apart while it is not.",
  leavesOut: [
    "An N-channel MOSFET as a switch only: no P-channel, and nothing in between on and off.",
    "Its resistance when on, the diode inside it, heat, and the time it takes to switch.",
  ],
  start(around: Surroundings) {
    const given = settingNumber(around.part, "on_voltage");
    const path = around.add({ kind: "switch", a: around.net("drain"), b: around.net("source"), closed: false });
    let asked = false;
    return {
      // A gate that nothing ever sets gives no change after the start, so it is looked at once more.
      tick() {
        if (asked || around.seconds <= STARTING_SECONDS) return;
        asked = true;
        this.changed?.();
      },
      changed() {
        const gate = around.volts("gate");
        const source = around.volts("source").volts;
        if (gate.volts === undefined || source === undefined) {
          if (gate.state === "floating" && around.seconds > STARTING_SECONDS) {
            around.unsure(
              `Nothing sets the gate of ${around.name} at times. A real one can then switch by itself. A resistor from gate to source holds it off.`,
            );
          }
          if (path.closed) around.change(() => (path.closed = false));
          return;
        }
        const over = gate.volts - source;
        const closed = given !== undefined ? over >= given : over >= ON_VOLTS;
        if (given === undefined && over > OFF_VOLTS && over < ON_VOLTS) {
          around.unsure(
            `The gate of ${around.name} is at ${over.toFixed(1)} V, and nobody gave the voltage at which it is on, so it counts as off.`,
          );
        }
        if (closed !== path.closed) around.change(() => (path.closed = closed));
      },
      read: () => read(path.closed),
    };
  },
};

/** An NPN transistor used as a switch: current into the base joins collector and emitter. */
export const npn: PartModel = {
  name: "npn",
  pins: ["base", "collector", "emitter"],
  settings: {},
  closes: [["collector", "emitter"]],
  currents:
    "The base takes off 0.7 V towards the emitter. While current flows there, collector and emitter are joined.",
  leavesOut: [
    "An NPN transistor as a switch only: its gain, the voltage it keeps when on, and heat.",
    "Whether the base current is enough for the load.",
  ],
  start(around) {
    const emitter = around.net("emitter");
    const base = around.add({ kind: "light", a: around.net("base"), b: emitter, forward: 0.7 });
    const path = around.add({ kind: "switch", a: around.net("collector"), b: emitter, closed: false });
    let tooMuch: string | undefined;
    return {
      changed() {
        const amps = around.amps(base);
        const closed = amps !== undefined && amps > LEAST_BASE_AMPS;
        if (amps === Number.POSITIVE_INFINITY) {
          tooMuch = around.problem(
            "too_much_current",
            `Nothing limits the current into the base of ${around.name}. Put a resistor in line with it, or it will burn out.`,
            ["base"],
          );
        } else {
          around.solved(tooMuch);
        }
        if (closed !== path.closed) around.change(() => (path.closed = closed));
      },
      read: () => read(path.closed),
    };
  },
};
