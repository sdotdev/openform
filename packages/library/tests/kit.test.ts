// The starter kit's parts, from their records to a run on an Uno.
import type { Part, Project } from "@openform/contracts";
import { checkWires, firstRun, loadContact, Twin } from "@openform/twin";
import { beforeAll, expect, it } from "vitest";
import * as b from "../../twin/tests/build.ts";
import { known, recordOf } from "../src/index.ts";

beforeAll(loadContact);

const take = (id: string, chosen?: Record<string, number>): Part => {
  const entry = known(id);
  if (!entry) throw new Error(`There is no ${id}.`);
  return recordOf(entry, id, id, 9, chosen);
};

function run(pieces: Record<string, Part>, wires: string[], sketch = "dial") {
  const project: Project = {
    ...b.plan({ pieces, wires }).project,
    simulations: [],
    requirements: [],
    tasks: [],
    artifacts: [
      {
        id: "firmware",
        name: "The program",
        kind: "firmware",
        latest: {
          version: 1,
          made_at: "2026-12-28T10:00:00Z",
          made_by: { who: "openform" },
          sources: [],
          files: [{ path: "dial.hex", bytes: 1, sha256: "0".repeat(64) }],
        },
      },
    ],
  };
  expect(checkWires(project).problems.map((p) => p.text)).toEqual([]);
  const answer = firstRun(project);
  if (!answer.ready) throw new Error(JSON.stringify(answer.missing));
  // Only the test presses and turns, so what a first run would do is left out.
  const simulation = { ...answer.simulation, inputs: [] };
  const twin = new Twin({ project, simulation, firmware: { uno: b.firmware(sketch) } });
  const at = (seconds: number) => {
    twin.runTo(seconds);
    expect(twin.frame().problems).toEqual([]);
    return twin.frame().readings;
  };
  return { twin, at };
}

it("each colour of the RGB light lights by itself, and the slide switch moves the current over", {
  timeout: 60_000,
}, () => {
  const { twin, at } = run(
    {
      uno: take("arduino-uno-r3"),
      sw: take("slide-switch"),
      r1: take("resistor"),
      r2: take("resistor"),
      lamp: take("led-rgb-5mm"),
    },
    [
      "uno.5v sw.common",
      "sw.a r1.a",
      "sw.b r2.a",
      "r1.b lamp.red",
      "r2.b lamp.blue",
      "lamp.common uno.gnd-1",
      "uno.a0 uno.gnd-2",
    ],
  );
  expect(at(0.3).lamp).toMatchObject({ lit: "yes", colour: "#ff0000" });
  twin.give({ input: "press", instance_id: "sw" });
  expect(at(0.6).lamp).toMatchObject({ lit: "yes", colour: "#0000ff" });
});

it.each([
  ["photoresistor", "a"],
  ["thermistor", "a"],
])("a %s in a divider moves the voltage that the Uno reads", { timeout: 60_000 }, (id) => {
  const { twin, at } = run({ uno: take("arduino-uno-r3"), s: take(id), r: take("resistor", { resistance: 10_000 }) }, [
    "uno.5v s.a",
    "s.b uno.a0",
    "uno.a0 r.a",
    "r.b uno.gnd-1",
  ]);
  const volts = () => {
    const now = at(twin.frame().seconds + 0.2).r;
    return now?.kind === "resistor" ? (now.amps ?? 0) * 10_000 : 0;
  };
  const rest = volts();
  twin.give({ input: "dial", instance_id: "s", share: 1 });
  expect(volts()).toBeGreaterThan(rest + 1);
});

it.each(["water-level-sensor", "sound-sensor"])("a %s gives more the more it senses", { timeout: 60_000 }, (id) => {
  const { twin, at } = run({ uno: take("arduino-uno-r3"), s: take(id) }, [
    "uno.5v s.end_2",
    "uno.gnd-1 s.end_1",
    "uno.a0 s.wiper",
  ]);
  twin.give({ input: "dial", instance_id: "s", share: 0.8 });
  const now = at(0.3).s;
  expect(now?.kind === "sensor" && now.volts).toBeCloseTo(4, 1);
});

it("the joystick moves and is pressed", { timeout: 60_000 }, () => {
  const { twin, at } = run({ uno: take("arduino-uno-r3"), j: take("joystick") }, [
    "uno.5v j.power",
    "uno.gnd-1 j.ground",
    "uno.a0 j.x",
    "uno.a1 j.y",
    "uno.d2 j.press",
  ]);
  twin.give({ input: "dial", instance_id: "j", share: 1 });
  twin.give({ input: "press", instance_id: "j" });
  expect(at(0.3).j).toEqual({ kind: "joystick", x: 1, y: 1, pressed: true });
});

it("a motion sensor counts on a display through a shift register, and switches a relay", {
  timeout: 60_000,
}, () => {
  const segments = ["a", "b", "c", "d", "e", "f", "g"];
  const { twin, at } = run(
    {
      uno: take("arduino-uno-r3"),
      pir: take("motion-hc-sr501"),
      relay: take("relay-5v"),
      chip: take("shift-register-74hc595"),
      digit: take("seven-segment"),
      lamp: take("led-green-5mm"),
      r: take("resistor"),
      ...Object.fromEntries(segments.map((s) => [`r${s}`, take("resistor")])),
    },
    [
      "uno.5v pir.vcc",
      "uno.gnd-1 pir.ground",
      "pir.out uno.d6",
      "uno.5v relay.vcc",
      "uno.gnd-1 relay.ground",
      "uno.d5 relay.signal",
      "uno.5v relay.com",
      "relay.no r.a",
      "r.b lamp.plus",
      "lamp.minus uno.gnd-2",
      "uno.5v chip.power",
      "uno.5v chip.clear",
      "uno.gnd-1 chip.ground",
      "uno.gnd-1 chip.enable",
      "uno.d2 chip.data",
      "uno.d3 chip.clock",
      "uno.d4 chip.latch",
      ...segments.flatMap((s, n) => [`chip.q${n} r${s}.a`, `r${s}.b digit.${s}`]),
      "digit.common uno.gnd-2",
    ],
    "kit",
  );
  const rest = at(0.1);
  expect(rest.digit).toEqual({ kind: "text", text: "Shows 0" });
  expect(rest.lamp).toMatchObject({ lit: "no" });
  twin.give({ input: "press", instance_id: "pir" });
  const moving = at(0.4);
  expect(moving.digit).toEqual({ kind: "text", text: "Shows 1" });
  expect(moving.lamp).toMatchObject({ lit: "yes" });
  twin.give({ input: "let_go", instance_id: "pir" });
  expect(at(0.7).lamp).toMatchObject({ lit: "no" });
  twin.give({ input: "press", instance_id: "pir" });
  expect(at(1).digit).toEqual({ kind: "text", text: "Shows 2" });
});

it("a sketch lights four digits, fills a matrix and turns a stepper", { timeout: 120_000 }, () => {
  const segments = ["a", "b", "c", "d", "e", "f", "g", "dp"];
  const { at } = run(
    {
      uno: take("arduino-uno-r3"),
      digits: take("seven-segment-4"),
      matrix: take("led-matrix-max7219"),
      motor: take("stepper-28byj-48"),
      // The matrix and the motor together take more than a USB port gives.
      battery: take("battery-4aa-nimh"),
      ...Object.fromEntries(segments.map((s) => [`r${s}`, take("resistor", { resistance: 2200 })])),
    },
    [
      ...segments.flatMap((s, n) => [`uno.d${n} r${s}.a`, `r${s}.b digits.${s}`]),
      ...[1, 2, 3, 4].map((n) => `uno.a${n - 1} digits.digit_${n}`),
      "uno.5v matrix.vcc",
      "uno.gnd-1 matrix.ground",
      "uno.d11 matrix.data",
      "uno.d10 matrix.select",
      "uno.d13 matrix.clock",
      "battery.plus motor.vcc",
      "battery.minus motor.ground",
      "battery.minus uno.gnd-2",
      "uno.d8 motor.in1",
      "uno.d9 motor.in2",
      "uno.a4 motor.in3",
      "uno.a5 motor.in4",
    ],
    "display",
  );
  const shown = at(3);
  expect(shown.digits).toEqual({ kind: "text", text: "Shows 12.34" });
  expect(shown.matrix).toMatchObject({ kind: "pixels", on: true });
  const { bits } = shown.matrix as { bits: Uint8Array };
  expect([...bits]).toEqual([0x81, 0, 0, 0, 0, 0, 0, 0xf0]);
  expect(shown.motor).toEqual({ kind: "motor", position: expect.closeTo(90, 1) });
  expect(at(4.5).digits).toEqual({ kind: "text", text: "Dark" });
});

it("a sketch reads a clock or a motion chip over I2C, and a DHT11", { timeout: 120_000 }, () => {
  for (const [chip, light] of [
    ["clock-ds1307", "d8"],
    ["motion-mpu6050", "d9"],
  ] as const) {
    const { at, twin } = run(
      {
        uno: take("arduino-uno-r3"),
        chip: take(chip),
        dht: take("humidity-dht11"),
        seen: take("led-green-5mm"),
        warm: take("led-red-5mm"),
        r1: take("resistor"),
        r2: take("resistor"),
      },
      [
        "uno.5v chip.power",
        "uno.gnd-1 chip.ground",
        "uno.a4 chip.data",
        "uno.a5 chip.clock",
        "uno.5v dht.vcc",
        "uno.gnd-2 dht.ground",
        "uno.d2 dht.data",
        `uno.${light} r1.a`,
        "r1.b seen.plus",
        "seen.minus uno.gnd-1",
        "uno.d10 r2.a",
        "r2.b warm.plus",
        "warm.minus uno.gnd-1",
      ],
      "chips",
    );
    const shown = at(0.5);
    expect(shown.seen).toMatchObject({ lit: "yes" });
    expect(shown.warm).toMatchObject({ lit: "yes" });
    twin.give({ input: "dial", instance_id: "dht", share: 1 });
    expect(at(1).warm).toMatchObject({ lit: "no" });
  }
});

it("a keypad, a remote and a card each reach the sketch", { timeout: 60_000 }, () => {
  const { twin, at } = run(
    {
      uno: take("arduino-uno-r3"),
      pad: take("keypad-4x4"),
      ir: take("ir-receiver-vs1838b"),
      rfid: take("card-reader-rc522"),
    },
    [
      ...[1, 2, 3, 4].map((n) => `uno.d${n + 3} pad.r${n}`),
      ...[1, 2, 3, 4].map((n) => `uno.a${n - 1} pad.c${n}`),
      "uno.5v ir.vcc",
      "ir.signal uno.d2",
      "ir.ground uno.gnd-1",
      "uno.3v3 rfid.power",
      "uno.gnd-2 rfid.ground",
      "uno.d9 rfid.reset",
      "uno.d10 rfid.select",
      "uno.d11 rfid.data",
      "rfid.reply uno.d12",
      "uno.d13 rfid.clock",
    ],
    "handheld",
  );
  const printed = () => twin.frame().serial.text;
  at(0.2);
  for (const [instance_id, key] of [
    ["pad", "8"],
    ["ir", "1"],
    ["rfid", "fob"],
  ] as const) {
    twin.give({ input: "press", instance_id, key });
    at(twin.frame().seconds + 0.2);
    twin.give({ input: "let_go", instance_id, key });
    at(twin.frame().seconds + 0.1);
  }
  expect(printed()).toContain("K8");
  expect(printed()).toContain("I0C");
  expect(printed()).toContain("C0A1B2C3D 92");
  expect(() => twin.give({ input: "press", instance_id: "pad", key: "x" })).toThrow("The keys of pad are");
});
