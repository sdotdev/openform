// A sensor that measures how far things are, and a buzzer that makes sound.
import type { PartModel } from "./model.ts";

/** HC-SR04: what its datasheet gives. */
const LEAST_TRIGGER = 10e-6;
/** It sends eight cycles of 40 kHz before the echo pin rises. */
const BURST = 8 / 40_000;
const SECONDS_PER_CM = 58e-6;
const LEAST_CM = 2;
const MOST_CM = 400;

export const distance: PartModel = {
  name: "ultrasonic",
  pins: ["vcc", "trig", "echo", "ground"],
  outputs: ["echo"],
  settings: {},
  currents: "It takes what its record says at worst. The wiring check adds that.",
  leavesOut: [
    "It measures to the walls of the floor when the product has wheels, and otherwise what a run sets by hand. It does not see the product's own pieces.",
    "Soft and slanted things, which a real one often misses.",
  ],
  start(around) {
    /** A share of its range, once a person set it. */
    let set: number | undefined;
    let rose: number | undefined;
    let high = false;
    let busy = false;
    const now = () => {
      const seen = set === undefined ? around.wallAhead([1, 0, 0]) : undefined;
      const cm = set !== undefined ? set * MOST_CM : seen === undefined ? MOST_CM : seen / 10;
      return Math.min(MOST_CM, Math.max(LEAST_CM, cm));
    };
    if (!around.after) {
      around.unsure(`${around.name} is not simulated on this board, because its echo cannot be timed finely enough.`);
    }
    around.hold("echo", 0);
    return {
      changed() {
        const trig = (around.volts("trig").volts ?? 0) > 2;
        const next = around.powered === true && trig;
        if (next === high) return;
        high = next;
        if (next) rose = around.seconds;
        else if (!busy && rose !== undefined && around.seconds - rose >= LEAST_TRIGGER - 1e-7) {
          const { after } = around;
          if (!after) return;
          busy = true;
          after(BURST, () => {
            around.hold("echo", around.volts("vcc").volts);
            after(now() * SECONDS_PER_CM, () => {
              around.hold("echo", 0);
              busy = false;
            });
          });
        }
      },
      input(input) {
        if (input.input === "dial") set = input.share;
      },
      read: () => ({ kind: "distance", cm: now(), by_hand: set !== undefined }),
    };
  },
};

/** How near something has to be for an infrared obstacle sensor to see it, in mm. Its trimmer sets 20 to 300. */
const OBSTACLE_MM = 150;
/** How often it looks again, in seconds. */
const LOOK = 0.02;

export const obstacle: PartModel = {
  name: "ir-obstacle",
  pins: ["vcc", "out", "ground"],
  outputs: ["out"],
  settings: {},
  currents: "It takes what its record says at worst. The wiring check adds that.",
  leavesOut: [
    "It sees the walls of the floor when the product has wheels, and otherwise a hand that a run puts there. Dark or shiny things, and lines on the floor, are not simulated.",
  ],
  start(around) {
    let hand = false;
    let low = false;
    const look = () => {
      const seen = around.wallAhead([1, 0, 0]);
      low = around.powered === true && (hand || (seen !== undefined && seen < OBSTACLE_MM));
      around.hold("out", low ? 0 : around.volts("vcc").volts);
    };
    if (!around.after) around.unsure(`${around.name} only follows what is in front of it on an Uno.`);
    const again = () => {
      look();
      around.after?.(LOOK, again);
    };
    // At rest its output is high. It looks for the first time once the floor is there.
    around.hold("out", around.volts("vcc").volts);
    around.after?.(LOOK, again);
    return {
      changed: look,
      input(input) {
        if (input.input !== "press" && input.input !== "let_go") return;
        hand = input.input === "press";
        around.change(look);
      },
      read: () => ({ kind: "obstacle", closed: low }),
    };
  },
};

/** A passive piezo buzzer: it sounds at the rate at which its voltage goes up and down, as tone() makes it. */
export const buzzer: PartModel = {
  name: "buzzer",
  pins: ["plus", "minus"],
  settings: {},
  currents: "A piezo takes next to nothing, so it is counted as taking none.",
  leavesOut: ["How loud it is. A real one is much louder near its own note."],
  start(around) {
    let high = false;
    let rose: number | undefined;
    let period: number | undefined;
    return {
      changed() {
        const plus = around.volts("plus").volts;
        const minus = around.volts("minus").volts;
        const next = plus !== undefined && minus !== undefined && plus - minus > 1.5;
        if (next === high) return;
        high = next;
        if (!next) return;
        if (rose !== undefined) period = around.seconds - rose;
        rose = around.seconds;
      },
      read() {
        // Quiet once a whole note's length, and a bit, has passed without the next rise. Below 20 Hz nobody hears it.
        const sounds =
          rose !== undefined && period !== undefined && period < 0.05 && around.seconds - rose < period * 2;
        return { kind: "sound", hz: sounds ? Math.round(1 / (period as number)) : 0 };
      },
    };
  },
};
