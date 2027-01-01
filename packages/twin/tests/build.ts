// Builds small projects for tests. Every figure in them is made up for the test, and none describes a real product.
import { readFileSync } from "node:fs";
import type {
  Actuator,
  Instance,
  Joint,
  Part,
  Pin,
  Project,
  Quantity,
  Setting,
  Simulation,
  Unit,
  Wire,
} from "@openform/contracts";
import { example } from "@openform/contracts/example";
import { type Setup, type Shapes, Twin, type Weights } from "../src/index.ts";
import type { Vector } from "../src/space.ts";

export const firmware = (name: string) => readFileSync(new URL(`./firmware/${name}.hex`, import.meta.url), "utf8");
export const armHex = readFileSync(
  new URL("../../../tests/fixtures/projects/v4/firmware/arm.hex", import.meta.url),
  "utf8",
);

const evidence = { supplied_by: "user", obtained: "measured", date: "2026-12-27" } as const;
export const is = (number: number, unit: Unit, low?: number, high?: number): Quantity => ({
  state: "known",
  number,
  unit,
  ...(low !== undefined && high !== undefined && { range: { low, high } }),
  evidence,
});
export const nobodyKnows: Quantity = { state: "unknown", reason: "Left out for the test." };

export function pin(id: string, role: Pin["role"], volts = nobodyKnows, amps = nobodyKnows, can: Pin["can"] = []): Pin {
  return {
    id,
    label: id.toUpperCase(),
    role,
    can,
    volts,
    max_amps: amps,
    place: { state: "unknown", reason: "Test." },
  };
}

export function part(id: string, twin_model: string | undefined, pins: Pin[], more: Partial<Part> = {}): Part {
  const unknown = { state: "unknown", reason: "Test." } as const;
  return {
    id,
    name: id,
    count: 9,
    mass: { from: "supplied", mass: nobodyKnows, centre_of_gravity: unknown, inertia: unknown },
    pins,
    joined_pins: [],
    shared_limits: [],
    settings: {},
    ...(twin_model !== undefined && { twin_model }),
    ...more,
  };
}

const five = is(5, "V");
const signal = is(5, "V", 2.5, 5.5);
const measured = (value: Quantity): Setting => ({ kind: "measured", value });

export const uno = part(
  "uno",
  "uno-r3",
  [
    ...Array.from({ length: 14 }, (_, n) =>
      pin(`d${n}`, "input_or_output", five, is(0.02, "A"), n === 5 || n === 6 || n === 9 ? ["pwm"] : []),
    ),
    ...Array.from({ length: 6 }, (_, n) =>
      pin(
        `a${n}`,
        "input_or_output",
        five,
        is(0.02, "A"),
        n === 4 ? ["analog_in", "i2c_data"] : n === 5 ? ["analog_in", "i2c_clock"] : ["analog_in"],
      ),
    ),
    pin("5v", "source", five, is(0.4, "A")),
    pin("gnd-1", "ground", is(0, "V")),
    pin("gnd-2", "ground", is(0, "V")),
  ],
  { joined_pins: [["gnd-1", "gnd-2"]] },
);

const three = is(3.3, "V");
export const esp = part("esp", "esp32-s3", [
  ...[...Array.from({ length: 22 }, (_, n) => n), ...Array.from({ length: 16 }, (_, n) => n + 33)].map((n) =>
    pin(`io${n}`, "input_or_output", three, is(0.04, "A"), [
      "pwm" as const,
      "i2c_data" as const,
      "i2c_clock" as const,
      ...(n >= 1 && n <= 20 ? ["analog_in" as const] : []),
    ]),
  ),
  pin("3v3", "source", three, is(0.5, "A")),
  pin("5v", "source", five, is(0.5, "A")),
  pin("gnd-1", "ground", is(0, "V")),
]);

export const c3 = part("esp", "esp32-c3", [
  ...[...Array.from({ length: 11 }, (_, n) => n), 18, 19, 20, 21].map((n) =>
    pin(`io${n}`, "input_or_output", three, is(0.04, "A"), [
      "pwm" as const,
      "i2c_data" as const,
      "i2c_clock" as const,
      ...(n <= 4 ? ["analog_in" as const] : []),
    ]),
  ),
  pin("3v3", "source", three, is(0.5, "A")),
  pin("5v", "source", five, is(0.5, "A")),
  pin("gnd-1", "ground", is(0, "V")),
]);

export const pico = part("pico", "pico", [
  ...[...Array.from({ length: 23 }, (_, n) => n), 26, 27, 28].map((n) =>
    pin(`gp${n}`, "input_or_output", three, is(0.012, "A"), [
      "pwm" as const,
      "i2c_data" as const,
      "i2c_clock" as const,
      ...(n >= 26 ? ["analog_in" as const] : []),
    ]),
  ),
  pin("3v3", "source", three, is(0.3, "A")),
  pin("vbus", "source", five, is(0.5, "A")),
  pin("gnd-1", "ground", is(0, "V")),
]);

export const resistor = (ohms: number) =>
  part(`r${ohms}`, "resistor", [pin("a", "passive"), pin("b", "passive")], {
    settings: { resistance: measured(is(ohms, "ohm")) },
  });
export const light = part("light", "light", [pin("plus", "passive"), pin("minus", "passive")], {
  settings: { forward_voltage: measured(is(2, "V")), max_current: measured(is(0.02, "A")) },
});
export const button = part(
  "button",
  "push-button",
  ["a1", "a2", "b1", "b2"].map((id) => pin(id, "passive")),
  {
    joined_pins: [
      ["a1", "a2"],
      ["b1", "b2"],
    ],
  },
);
export const dial = part("dial", "dial", [pin("end_1", "passive"), pin("wiper", "passive"), pin("end_2", "passive")], {
  settings: { resistance: measured(is(10_000, "ohm")) },
});
const whole = (value: number): Setting => ({ kind: "whole", value });
export const endlessKnob = part(
  "endless",
  "rotary-encoder",
  ["a", "common", "b", "press_1", "press_2"].map((id) => pin(id, "passive")),
  { settings: { pulses_per_turn: whole(24), clicks_per_turn: whole(24) } },
);
const i2c = [
  pin("data", "input_or_output", signal, nobodyKnows, ["i2c_data"]),
  pin("clock", "input", signal, nobodyKnows, ["i2c_clock"]),
  pin("power", "supply", is(5, "V", 4.5, 5.5), is(0.03, "A")),
  pin("ground", "ground", is(0, "V")),
];
export const letters = part("letters", "character-screen", i2c, {
  settings: { address: whole(0x27), columns: whole(16), rows: whole(2) },
});
export const pixels = part("pixels", "ssd1306", i2c, {
  settings: { address: whole(0x3c), width: whole(128), height: whole(64) },
});

/** For a chip of 3.3 V and for one of 5 V. */
export const colours = part(
  "colours",
  "st7789",
  [
    ...["data", "clock", "select", "command", "reset", "backlight"].map((id) =>
      pin(
        id,
        "input",
        is(3.3, "V", 2.3, 5.5),
        nobodyKnows,
        id === "data" ? ["spi_data"] : id === "clock" ? ["spi_clock"] : [],
      ),
    ),
    pin("power", "supply", is(3.3, "V", 3, 5.5), is(0.02, "A")),
    pin("ground", "ground", is(0, "V")),
  ],
  { settings: { width: whole(240), height: whole(240), inverted_glass: whole(1) } },
);

/** The same screen for a chip of 3.3 V. */
export const pixels3: Part = {
  ...pixels,
  id: "pixels3",
  name: "pixels3",
  pins: [
    pin("data", "input_or_output", is(3.3, "V", 2.3, 3.6), nobodyKnows, ["i2c_data"]),
    pin("clock", "input", is(3.3, "V", 2.3, 3.6), nobodyKnows, ["i2c_clock"]),
    pin("power", "supply", is(3.3, "V", 3, 3.6), is(0.03, "A")),
    pin("ground", "ground", is(0, "V")),
  ],
};

export const servoActuator = (rating: Partial<Actuator["ratings"][number]> = {}): Actuator => ({
  moves: "turns",
  control: {
    control: "pulse",
    shortest: is(544e-6, "s"),
    position_at_shortest: is(0, "deg"),
    longest: is(2400e-6, "s"),
    position_at_longest: is(180, "deg"),
    shortest_accepted: is(400e-6, "s"),
    longest_accepted: is(2600e-6, "s"),
    longest_gap: is(0.1, "s"),
    dead_band: is(5e-6, "s"),
  },
  ratings: [
    {
      volts: five,
      stall_strength: is(150, "N*mm"),
      free_speed: is(600, "deg/s"),
      free_amps: is(0.1, "A"),
      stall_amps: is(0.3, "A"),
      idle_amps: is(0.01, "A"),
      ...rating,
    },
  ],
  inertia: nobodyKnows,
});
export const servo = part(
  "servo",
  "servo",
  [pin("signal", "input", signal), pin("power", "supply", is(5, "V", 4.8, 6)), pin("ground", "ground", is(0, "V"))],
  { actuator: servoActuator() },
);
export const motorActuator = (
  rating: Partial<Actuator["ratings"][number]> = {},
  inertia: Quantity = nobodyKnows,
): Actuator => ({
  moves: "turns",
  control: { control: "voltage" },
  ratings: [
    {
      volts: is(12, "V"),
      stall_strength: is(100, "N*mm"),
      free_speed: is(1200, "deg/s"),
      free_amps: is(0.1, "A"),
      stall_amps: is(1, "A"),
      idle_amps: nobodyKnows,
      ...rating,
    },
  ],
  inertia,
});
export const motor = part("motor", "dc-motor", [pin("a", "passive"), pin("b", "passive")], {
  actuator: motorActuator(),
});
export const driver = part(
  "driver",
  "motor-driver",
  [
    pin("in_1", "input", signal),
    pin("in_2", "input", signal),
    pin("enable", "input", signal),
    pin("out_1", "output", nobodyKnows, is(2, "A")),
    pin("out_2", "output", nobodyKnows, is(2, "A")),
    pin("motor_power", "supply", is(12, "V", 5, 35), is(2, "A")),
    pin("power", "supply", is(5, "V", 4.5, 5.5), is(0.03, "A")),
    pin("ground", "ground", is(0, "V")),
  ],
  { settings: { voltage_drop: measured(is(2, "V")) } },
);
export const battery = part("battery", undefined, [
  pin("plus", "source", is(12, "V"), is(5, "A")),
  pin("minus", "ground", is(0, "V")),
]);
export const plain = (id: string) => part(id, undefined, []);

/** The same part with a made-up mass in kg, a centre in mm, and moments in kg·mm² about that centre. */
export const weighs = (of: Part, kg: number, at_mm: Vector, moments?: Vector): Part => ({
  ...of,
  mass: {
    from: "supplied",
    mass: is(kg, "kg"),
    centre_of_gravity: { state: "known", at_mm, evidence },
    inertia: moments
      ? {
          state: "known",
          moments,
          products: [0, 0, 0],
          about_mm: at_mm,
          axes: [
            [1, 0, 0],
            [0, 1, 0],
            [0, 0, 1],
          ],
          evidence,
        }
      : { state: "unknown", reason: "Test." },
  },
});

export interface Plan {
  /** Pieces by id. The id is also the name. */
  pieces: Record<string, Part>;
  /** "uno.d9 servo.signal" joins two pins. */
  wires?: string[];
  joints?: Joint[];
  /** Where pieces sit. The others are not placed. */
  at?: Record<string, Vector>;
  held?: string[];
  run?: Partial<Simulation>;
  hex?: string | Uint8Array;
  shapes?: Shapes;
  closeness?: Setup["closeness"];
  weights?: Weights;
}

export function plan({
  pieces,
  wires = [],
  joints = [],
  at = {},
  held = [],
  run = {},
  hex,
  shapes,
  closeness,
  weights,
}: Plan): Setup {
  const parts = [...new Map(Object.values(pieces).map((p) => [p.id, p])).values()];
  const instances: Instance[] = Object.entries(pieces).map(([id, { id: part_id }]) => {
    const place = at[id];
    return {
      id,
      part_id,
      name: id,
      place: place ? { state: "known", at_mm: place, turn: [0, 0, 0, 1] } : { state: "unknown", reason: "Test." },
      held: held.includes(id),
    };
  });
  const end = (text = "") => {
    const [instance_id = "", pin_id = ""] = text.split(".");
    return { instance_id, pin_id };
  };
  const project: Project = {
    ...structuredClone(example),
    parts,
    instances,
    joints,
    wires: wires.map((text, n): Wire => {
      const [from, to] = text.split(" ");
      return { id: `w${n}`, from: end(from), to: end(to) };
    }),
  };
  const board = Object.entries(pieces).find(
    ([, p]) => ["uno-r3", "esp32-s3", "esp32-c3", "pico"].includes(p.twin_model ?? "") && hex !== undefined,
  )?.[0];
  const simulation: Simulation = {
    id: "test",
    name: "Test",
    boards: board === undefined ? [] : [{ instance_id: board, firmware: { artifact_id: "firmware", version: 1 } }],
    start: [],
    contact: "is_reported",
    inputs: [],
    seconds: 1,
    ...run,
  };
  return {
    project,
    simulation,
    firmware: board !== undefined && hex !== undefined ? { [board]: hex } : {},
    ...(shapes && { shapes }),
    ...(closeness && { closeness }),
    ...(weights && { weights }),
  };
}

export const twin = (what: Plan) => new Twin(plan(what));

export const turns = (
  id: string,
  parent: string,
  child: string,
  about_mm: Vector,
  more: Partial<Joint> = {},
): Joint => ({
  id,
  name: id,
  parent,
  child,
  moves: {
    motion: "turns",
    about_mm,
    axis: [0, 0, 1],
    lowest: is(0, "deg"),
    highest: is(180, "deg"),
    friction: nobodyKnows,
    to_start: nobodyKnows,
  },
  ...more,
});

export const box = (x: number, y: number, z: number, at_mm: Vector = [0, 0, 0]) => [
  { solid: "box" as const, half_mm: [x / 2, y / 2, z / 2] as Vector, at_mm },
];
/** A flat ring about z, such as a bearing, cut into pieces without dents. */
export const ring = (pieces: number, inner: number, outer: number, high: number) =>
  Array.from({ length: pieces }, (_, n) => ({
    solid: "hull" as const,
    points_mm: [n, n + 1].flatMap((at) =>
      [inner, outer].flatMap((r) =>
        [-high / 2, high / 2].map((z): Vector => {
          const angle = (at / pieces) * 2 * Math.PI;
          return [r * Math.cos(angle), r * Math.sin(angle), z];
        }),
      ),
    ),
  }));
export const drivenBy = (id: string, ratio = 1, offset = 0) => ({
  driven_by: { motor: id, ratio, offset, efficiency: nobodyKnows },
});

/** A hex file made of raw instructions, for firmware that needs no compiler. */
export function rawHex(words: number[]): string {
  const lines: string[] = [];
  const line = (address: number, type: number, data: number[]) => {
    const record = [data.length, address >> 8, address & 0xff, type, ...data];
    record.push(-record.reduce((sum, byte) => sum + byte, 0) & 0xff);
    lines.push(`:${record.map((byte) => byte.toString(16).padStart(2, "0")).join("")}`);
  };
  const bytes = words.flatMap((word) => [word & 0xff, word >> 8]);
  for (let at = 0; at < bytes.length; at += 16) line(at, 0, bytes.slice(at, at + 16));
  line(0, 1, []);
  return lines.join("\n");
}

/** Sets registers, then waits for ever. Port B holds pins 8 to 13, and port D pins 0 to 7. `spi` is its set-up and one byte. */
export function setPins({ ddrb = 0, portb = 0, ddrd = 0, portd = 0, spi = [] as number[] }): string {
  // ldi r16, value (0xE000) and out port, r16 (0xB800).
  const load = (value: number) => 0xe000 | ((value & 0xf0) << 4) | (value & 0x0f);
  const out = (port: number) => 0xb900 | ((port & 0x30) << 5) | (port & 0x0f);
  const set = (port: number, value: number) => [load(value), out(port)];
  const send = spi.flatMap((value, n) => set(n ? 0x2e : 0x2c, value));
  return rawHex([...set(0x05, portb), ...set(0x04, ddrb), ...set(0x0b, portd), ...set(0x0a, ddrd), ...send, 0xcfff]);
}

/** Sends the letter "a" at a million bits a second, for ever. */
export const chatter = () =>
  rawHex([
    ...[0xe008, 0x9300, 0x00c1], // Turn the sender on
    0xe611,
    ...[0x9120, 0x00c0, 0xff25, 0xcffc], // Wait until there is room
    ...[0x9310, 0x00c6, 0xcff9],
  ]);

/** The example project with its own firmware, which the contracts promise to every package. */
export function exampleSetup(more: Partial<Setup> = {}): Setup {
  const [simulation] = example.simulations;
  if (!simulation) throw new Error("The example has no run.");
  return { project: example, simulation, firmware: { board: armHex }, ...more };
}
export const fromExample = (more: Partial<Setup> = {}) => new Twin(exampleSetup(more));
