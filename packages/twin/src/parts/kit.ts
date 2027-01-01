// What a starter kit adds: sensors that follow a dial, other switches, lights of several in one case and a joystick.
import { settingNumber } from "../values.ts";
import type { PartModel, Surroundings } from "./model.ts";
import { dial, light, pressed } from "./simple.ts";

/** A module that gives a share of its supply, such as a water or sound sensor. A run sweeps it like a dial. */
export const analogSensor: PartModel = {
  ...dial,
  name: "analog-sensor",
  settings: { resistance: "Across its supply, in Ω" },
  currents: "Two resistors in a row between ground and supply, which what it senses shares out.",
  leavesOut: [
    "What it senses: a run sets the level by hand, from nothing to all.",
    "Its electronics, its noise, and the on-off output that some have.",
  ],
  start(around) {
    const running = dial.start(around);
    return {
      ...running,
      read: () => {
        const reading = running.read();
        return reading.kind === "dial" ? { ...reading, kind: "sensor" } : reading;
      },
    };
  },
};

/** A resistor that light or heat changes, evenly on a scale of factors. */
export const sensorResistor: PartModel = {
  name: "sensor-resistor",
  pins: ["a", "b"],
  settings: {
    at_rest: "In Ω, when a run has it at 0: dark, or cold",
    at_full: "In Ω, when a run has it at 1: bright, or hot",
  },
  units: { at_rest: "ohm", at_full: "ohm" },
  currents: "The voltage across it divided by its resistance.",
  leavesOut: ["What it senses: a run sets the level by hand.", "How slowly it follows, and its own heat."],
  start(around) {
    const rest = settingNumber(around.part, "at_rest");
    const full = settingNumber(around.part, "at_full");
    let share = 0;
    const ohms = () => (rest && full ? rest * (full / rest) ** share : undefined);
    const body = around.add({ kind: "resistor", a: around.net("a"), b: around.net("b"), ohms: ohms() });
    if (ohms() === undefined) {
      around.problem("unknown_value", `The resistance of ${around.name} is not known.`, ["a", "b"]);
    }
    return {
      input(input) {
        if (input.input !== "dial") return;
        share = input.share;
        around.change(() => {
          body.ohms = ohms();
        });
      },
      read: () => ({ kind: "sensor", share }),
    };
  },
};

export const tiltSwitch = pressed("tilt-switch", ["a", "b"], ["a", "b"]);

/** Its middle pin is joined to one side, and to the other while it is pushed over. */
export const slideSwitch: PartModel = {
  name: "slide-switch",
  pins: ["a", "common", "b"],
  settings: {},
  closes: [
    ["common", "a"],
    ["common", "b"],
  ],
  currents: "It passes whatever the circuit gives it, with no resistance of its own.",
  leavesOut: ["Bouncing, and the moment in which neither side is joined."],
  start(around) {
    const side = (to: string, closed: boolean) =>
      around.add({ kind: "switch", a: around.net("common"), b: around.net(to), closed });
    const a = side("a", true);
    const b = side("b", false);
    return {
      input(input) {
        if (input.input !== "press" && input.input !== "let_go") return;
        around.change(() => {
          b.closed = input.input === "press";
          a.closed = !b.closed;
        });
      },
      read: () => ({ kind: "switch", closed: b.closed }),
    };
  },
};

/** The switch in a battery's lead. Its two pins are one wire to the check of the wiring, and open it cuts all power. */
export const powerSwitch: PartModel = {
  name: "power-switch",
  pins: ["in", "out"],
  settings: {},
  currents: "It passes whatever the circuit gives it, with no resistance of its own.",
  // shortcut: every supply of the product goes off with it, which is wrong once one has two batteries and one switch.
  leavesOut: ["It cuts all power, also of a second supply or of a USB cable."],
  start(around) {
    let on = true;
    return {
      input(input) {
        if (input.input !== "press" && input.input !== "let_go") return;
        on = input.input === "press";
        around.power(on);
      },
      read: () => ({ kind: "power", closed: on }),
    };
  },
};

/** Lights in one case that share their minus side, each run by the model of a single light. */
export function lights(
  around: Surroundings,
  names: readonly string[],
  forward: (name: string) => string,
  common = "common",
  /** Sharing their bars with other digits, they have the wrong way round across them most of the time. */
  shared = false,
) {
  return names.map((name) => {
    const pin = (id: string) => (id === "plus" ? name : common);
    const volts = around.part.settings[forward(name)];
    // The single light's model, shown its own two pins and its own forward voltage.
    const one: Partial<Surroundings> = {
      part: { ...around.part, settings: { ...around.part.settings, ...(volts && { forward_voltage: volts }) } },
      name: `The ${name} light of ${around.name}`,
      pinName: (id) => around.pinName(pin(id)),
      net: (id) => around.net(pin(id)),
      volts: (id) => around.volts(pin(id)),
      problem: (kind, text, pins) => (shared && kind === "backwards" ? "" : around.problem(kind, text, pins?.map(pin))),
    };
    return light.start(new Proxy(around, { get: (of, key) => one[key as keyof Surroundings] ?? Reflect.get(of, key) }));
  });
}

const COLOURS = ["red", "green", "blue"] as const;

/** Three lights in one case that share their minus side, each run by the model of a single light. */
export const rgbLight: PartModel = {
  name: "rgb-light",
  pins: ["red", "common", "green", "blue"],
  settings: {
    red_forward_voltage: "The voltage across the red light when it is lit, in V",
    green_forward_voltage: "The same for green, in V",
    blue_forward_voltage: "The same for blue, in V",
    max_current: "The most each light can take all the time, in A",
  },
  units: { red_forward_voltage: "V", green_forward_voltage: "V", blue_forward_voltage: "V", max_current: "A" },
  currents: light.currents,
  leavesOut: [...light.leavesOut, "How the three colours mix: the glow shows which are lit, not how bright each is."],
  start(around) {
    const each = lights(around, COLOURS, (colour) => `${colour}_forward_voltage`);
    return {
      changed: () => {
        for (const one of each) one.changed?.();
      },
      tick: (seconds) => {
        for (const one of each) one.tick?.(seconds);
      },
      read: () => {
        const all = each.map((one) => one.read()).flatMap((r) => (r.kind === "light" ? [r] : []));
        const lit = all.map((r) => r.lit === "yes");
        const amps = all.map((r) => r.amps);
        const average = all.map((r) => r.average_amps);
        const sum = (of: (number | undefined)[]) =>
          of.every((n) => n !== undefined) ? of.reduce((a, b) => a + (b as number), 0) : undefined;
        const total = sum(amps);
        const mean = sum(average);
        return {
          kind: "light",
          ...(lit.includes(true) && { colour: `#${lit.map((on) => (on ? "ff" : "00")).join("")}` }),
          ...(total !== undefined && { amps: total }),
          ...(mean !== undefined && { average_amps: mean }),
          share: Math.max(...all.map((r) => r.share ?? 0)),
          lit: lit.includes(true) ? "yes" : all.some((r) => r.lit === "unknown") ? "unknown" : "no",
        };
      },
    };
  },
};

export const SEGMENTS = ["a", "b", "c", "d", "e", "f", "g", "dp"] as const;
/** The bars a to g that are lit for 0 to 9 and A to F, as one bit each, a the lowest. */
export const DIGITS = [0x3f, 0x06, 0x5b, 0x4f, 0x66, 0x6d, 0x7d, 0x07, 0x7f, 0x6f, 0x77, 0x7c, 0x39, 0x5e, 0x79, 0x71];

export const sevenSegment: PartModel = {
  name: "seven-segment",
  pins: [...SEGMENTS, "common"],
  settings: {
    forward_voltage: "The voltage across each bar when it is lit, in V",
    max_current: "The most each bar can take all the time, in A",
  },
  units: { forward_voltage: "V", max_current: "A" },
  currents: light.currents,
  leavesOut: light.leavesOut,
  start(around) {
    const each = lights(around, SEGMENTS, () => "forward_voltage");
    return {
      changed: () => {
        for (const one of each) one.changed?.();
      },
      tick: (seconds) => {
        for (const one of each) one.tick?.(seconds);
      },
      read: () => {
        const lit = each.map((one) => one.read()).map((r) => r.kind === "light" && r.lit === "yes");
        const bars = lit.slice(0, 7).reduce((all, on, n) => all | (on ? 1 << n : 0), 0);
        const sign = DIGITS.indexOf(bars);
        const on = SEGMENTS.filter((_, n) => lit[n]);
        const text =
          sign >= 0
            ? `Shows ${sign.toString(16).toUpperCase()}${lit[7] ? " and the dot" : ""}`
            : on.length
              ? `Lit: ${on.join(", ")}`
              : "Dark";
        return { kind: "text", text };
      },
    };
  },
};

/** Two knobs on one stick, and a button under it that joins its pin to ground. */
export const joystick: PartModel = {
  name: "joystick",
  pins: ["ground", "power", "x", "y", "press"],
  settings: { resistance: "Of each of its two knobs, in Ω" },
  units: { resistance: "ohm" },
  closes: [["press", "ground"]],
  currents: "Two dials between supply and ground, and a button from its pin to ground.",
  leavesOut: ["The spring back to the middle."],
  start(around) {
    const ohms = settingNumber(around.part, "resistance");
    const halves = ["x", "y"].map((axis) =>
      (["ground", "power"] as const).map((end) =>
        around.add({ kind: "resistor", a: around.net(axis), b: around.net(end), ohms }),
      ),
    );
    const press = around.add({ kind: "switch", a: around.net("press"), b: around.net("ground"), closed: false });
    const shares = [0.5, 0.5] as [number, number];
    const move = () => {
      if (ohms === undefined) return;
      for (const [n, [low, high]] of halves.entries()) {
        const share = shares[n] as number;
        if (low) low.ohms = Math.max(ohms * share, 0.01);
        if (high) high.ohms = Math.max(ohms * (1 - share), 0.01);
      }
    };
    move();
    if (ohms === undefined) {
      around.problem("unknown_value", `The resistance of ${around.name} is not known.`, ["x", "y"]);
    }
    return {
      input(input) {
        if (input.input === "dial") {
          if (input.axis !== "y") shares[0] = input.share;
          if (input.axis !== "x") shares[1] = input.share;
          around.change(move);
        } else if (input.input === "press" || input.input === "let_go") {
          around.change(() => {
            press.closed = input.input === "press";
          });
        }
      },
      read: () => ({ kind: "joystick", x: shares[0], y: shares[1], pressed: press.closed }),
    };
  },
};
