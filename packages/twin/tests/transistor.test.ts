// A light that a transistor switches, as a lamp has it.
import { expect, it } from "vitest";
import * as b from "./build.ts";

const fet = b.part("fet", "mosfet", [b.pin("gate", "passive"), b.pin("drain", "passive"), b.pin("source", "passive")]);
const bjt = b.part("bjt", "npn", [
  b.pin("base", "passive"),
  b.pin("collector", "passive"),
  b.pin("emitter", "passive"),
]);

const lit = (transistor: typeof fet, control: string, load: string, ground: string, hex: string) => {
  const twin = b.twin({
    pieces: {
      uno: b.uno,
      q: transistor,
      led: b.light,
      r: b.resistor(220),
      rb: b.resistor(1000),
      pull: b.resistor(10_000),
    },
    wires: [
      "uno.d9 rb.a",
      `rb.b q.${control}`,
      `q.${control} pull.a`,
      "pull.b uno.gnd-1",
      "uno.5v r.a",
      "r.b led.plus",
      `led.minus q.${load}`,
      `q.${ground} uno.gnd-2`,
    ],
    hex,
  });
  twin.runTo(0.5);
  return twin.frame();
};

it.each<[string, typeof fet, string, string, string]>([
  ["MOSFET", fet, "gate", "drain", "source"],
  ["NPN transistor", bjt, "base", "collector", "emitter"],
])("a light behind a %s is lit only while the pin is high", (_, transistor, control, load, ground) => {
  const on = lit(transistor, control, load, ground, b.setPins({ ddrb: 0b10, portb: 0b10 }));
  expect(on.readings.led).toMatchObject({ lit: "yes", share: expect.closeTo(1, 1) });
  expect(on.readings.q).toEqual({ kind: "transistor", on: true });
  expect(on.problems).toEqual([]);
  const off = lit(transistor, control, load, ground, b.setPins({ ddrb: 0b10 }));
  expect(off.readings.led).toMatchObject({ lit: "no" });
  expect(off.readings.q).toEqual({ kind: "transistor", on: false });
});

/** What analogWrite(9, 64) sets up: a quarter of the time high, about a thousand times a second. */
const dimmed = b.rawHex([
  ...[0xe002, 0xb904], // Pin 9 is an output
  ...[0xe801, 0x9300, 0x0080], // TCCR1A
  ...[0xe400, 0x9300, 0x0088], // OCR1AL = 64
  ...[0xe00b, 0x9300, 0x0081], // TCCR1B
  0xcfff,
]);

it("a light that the program dims is lit for a part of the time", () => {
  const frame = lit(fet, "gate", "drain", "source", dimmed);
  expect(frame.readings.led).toMatchObject({ lit: "yes", share: expect.closeTo(0.25, 1) });
});

it("says of a gate that nothing sets that a real one could switch by itself", () => {
  const twin = b.twin({ pieces: { uno: b.uno, q: fet }, wires: ["q.source uno.gnd-1"] });
  twin.runTo(0.2);
  expect(twin.frame().limits.join(" ")).toContain("Nothing sets the gate");
});
