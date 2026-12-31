// The 28BYJ-48 stepper with its ULN2003 driver board: a motor that goes where the order of its four coils says.
import type { PartModel } from "./model.ts";

const INPUTS = ["in1", "in2", "in3", "in4"] as const;
/** Which coils are on, IN1 as the lowest bit, in the order of half steps. */
const HALF_STEPS = [0b0001, 0b0011, 0b0010, 0b0110, 0b0100, 0b1100, 0b1000, 0b1001];
/** Of its output shaft. Its gears make it 4076, and everybody counts 4096. */
const PER_TURN = 4096;

export const stepper: PartModel = {
  name: "stepper",
  pins: [...INPUTS, "vcc", "ground"],
  settings: {},
  currents: "The most its record says it draws, whether it moves or holds.",
  leavesOut: [
    "Its strength: it follows every step, whatever the load and however fast. A real one loses steps.",
    "Its play, and the small difference between 4076 and 4096 half steps in a turn.",
  ],
  start(around) {
    let phase: number | undefined;
    let target = 0;
    let position = 0;
    return {
      changed() {
        if (around.powered !== true) {
          phase = undefined;
          return;
        }
        const ground = around.volts("ground").volts ?? 0;
        const coils = INPUTS.reduce(
          (all, pin, n) => all | ((around.volts(pin).volts ?? 0) - ground > 2 ? 1 << n : 0),
          0,
        );
        const next = HALF_STEPS.indexOf(coils);
        // Between two steps of a sketch, or with every coil off, the rotor stays by the last one.
        if (next < 0) return;
        if (phase !== undefined) {
          const by = ((next - phase + 12) % 8) - 4;
          // Halfway round its eight steps, nobody knows which way it goes.
          if (by !== -4) target += (by * 360) / PER_TURN;
        }
        phase = next;
      },
      motor: {
        get position() {
          return position;
        },
        aim: () => target,
        put(reached) {
          // Stopped by something, it loses the steps that it could not make.
          position = reached;
          target = reached;
        },
      },
      read: () => ({ kind: "motor", position }),
    };
  },
};
