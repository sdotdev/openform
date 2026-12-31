// Parts that act on the signals of a board: a motion sensor, a relay and a shift register.
import type { PartModel } from "./model.ts";

/** HC-SR501. A press in a run is someone moving in front of it. */
export const motionSensor: PartModel = {
  name: "motion-sensor",
  pins: ["vcc", "out", "ground"],
  outputs: ["out"],
  settings: {},
  currents: "It takes next to nothing.",
  leavesOut: [
    "The minute it takes to settle after power on, how long it stays high, and the pause after that: it is high for as long as a run holds it.",
  ],
  start(around) {
    let moving = false;
    const set = () => around.hold("out", around.powered === true ? (moving ? 3.3 : 0) : undefined);
    set();
    return {
      input(input) {
        if (input.input !== "press" && input.input !== "let_go") return;
        moving = input.input === "press";
        set();
      },
      read: () => ({ kind: "text", text: moving ? "Sees movement" : "Sees nothing" }),
    };
  },
};

/** A module that drives the coil of an SRD-05VDC through its own transistor. */
export const relay: PartModel = {
  name: "relay",
  pins: ["signal", "vcc", "ground", "no", "com", "nc"],
  settings: {},
  closes: [
    ["com", "no"],
    ["com", "nc"],
  ],
  currents: "Its coil is 70 Ω across its supply while it is on. Its contacts pass what the circuit gives them.",
  leavesOut: [
    "The 10 ms it takes to move, the bouncing of its contacts, and the small current into S.",
    "Whether the voltage and current on its contacts are more than they can take.",
  ],
  start(around) {
    const between = (a: string, b: string, closed: boolean) =>
      around.add({ kind: "switch", a: around.net(a), b: around.net(b), closed });
    const no = between("com", "no", false);
    const nc = between("com", "nc", true);
    const coil = around.add({
      kind: "resistor",
      a: around.net("vcc"),
      b: around.net("ground"),
      ohms: Number.POSITIVE_INFINITY,
    });
    let on = false;
    return {
      changed() {
        const signal = (around.volts("signal").volts ?? 0) - (around.volts("ground").volts ?? 0);
        const next = around.powered === true && signal > 2;
        if (next === on) return;
        on = next;
        around.change(() => {
          no.closed = on;
          nc.closed = !on;
          coil.ohms = on ? 70 : Number.POSITIVE_INFINITY;
        });
      },
      read: () => ({ kind: "text", text: on ? "On: COM is joined to NO" : "Off: COM is joined to NC" }),
    };
  },
};

const OUTPUTS = ["q0", "q1", "q2", "q3", "q4", "q5", "q6", "q7"] as const;

/** SN74HC595: bits go in at each rise of the clock, and reach the outputs at a rise of the latch. */
export const shiftRegister: PartModel = {
  name: "shift-register",
  pins: ["data", "clock", "latch", "clear", "enable", "power", "ground", ...OUTPUTS, "next"],
  outputs: [...OUTPUTS, "next"],
  settings: {},
  currents: "An output gives what the circuit takes from it. The chip's own current is next to nothing.",
  leavesOut: ["How long each step takes, and the sum of the current through all its outputs."],
  start(around) {
    let bits = 0;
    let stored = 0;
    let clock = false;
    let latch = false;
    let shown = "";
    /** Unknown when nothing drives the pin. */
    const high = (pin: string) => {
      const volts = around.volts(pin).volts;
      const supply = around.volts("power").volts;
      return volts === undefined || supply === undefined ? undefined : volts > supply / 2;
    };
    const show = () => {
      const powered = around.powered === true;
      const supply = around.volts("power").volts ?? 0;
      const enabled = powered && high("enable") === false;
      const next = `${powered} ${enabled} ${stored} ${bits >> 7} ${supply}`;
      if (next === shown) return;
      shown = next;
      for (const [n, pin] of OUTPUTS.entries()) {
        around.hold(pin, enabled ? ((stored >> n) & 1) * supply : undefined);
      }
      around.hold("next", powered ? (bits >> 7) * supply : undefined);
    };
    return {
      changed() {
        if (around.powered !== true) {
          bits = stored = 0;
          return show();
        }
        const clocked = high("clock") === true;
        const latched = high("latch") === true;
        // The latch takes what was there before this same edge, as on the chip when both are one wire.
        if (latched && !latch) {
          stored = bits;
          for (const [pin, name, to] of [
            ["clear", "SRCLR", "5 V"],
            ["enable", "OE", "ground"],
          ] as const) {
            if (high(pin) === undefined) {
              around.problem("unknown_value", `${name} of ${around.name} is not wired. Join it to ${to}.`, [pin]);
            }
          }
        }
        if (high("clear") === false) bits = 0;
        else if (clocked && !clock) bits = ((bits << 1) | (high("data") ? 1 : 0)) & 0xff;
        clock = clocked;
        latch = latched;
        show();
      },
      read: () => ({ kind: "text", text: `Outputs QH to QA: ${stored.toString(2).padStart(8, "0")}` }),
    };
  },
};
