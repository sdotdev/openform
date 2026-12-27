// Models on their own, with exact signals that no firmware gives on purpose.
import { describe, expect, it } from "vitest";
import { MODELS } from "../src/index.ts";
import type { Surroundings } from "../src/parts/model.ts";
import * as b from "./build.ts";

/** Stands in for the circuit around one part. The test sets the time and the voltages. */
function bench(part: typeof b.servo) {
  const model = MODELS.get(part.twin_model ?? "");
  if (!model) throw new Error("There is no such model.");
  const volts: Record<string, number> = { power: 5 };
  const problems: string[] = [];
  const bench = { seconds: 0, volts, problems };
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
    solved: () => {},
    held: () => true,
    unsure: () => {},
  };
  return {
    ...bench,
    run: model.start(around),
    wait: (seconds: number) => {
      bench.seconds += seconds;
    },
  };
}

describe("servo", () => {
  const start = (part = b.servo) => {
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
  };

  it("544 µs is 0°, 1472 is 90 and 2400 is 180, and it stops there", () => {
    for (const [pulse, target] of [
      [544, 0],
      [1472, 90],
      [2400, 180],
      [2500, 180],
      [450, 0],
    ] as const) {
      const servo = start();
      servo.pulse(pulse);
      expect(servo.see().target, `${pulse} µs`).toBeCloseTo(target, 6);
    }
  });
  it("ignores pulses that are too short or too long to be meant", () => {
    const servo = start();
    servo.pulse(1472);
    servo.pulse(300);
    servo.pulse(5000);
    expect(servo.see().target).toBeCloseTo(90, 6);
  });
  it("ignores a change inside its dead band of 5 µs", () => {
    const servo = start();
    servo.pulse(1472);
    servo.pulse(1476);
    expect(servo.see().target).toBeCloseTo(90, 6);
    servo.pulse(1478);
    expect(servo.see().target).toBeCloseTo(90 + (6 / 1856) * 180, 6);
  });
  it("lets go when no pulse comes for as long as its record says", () => {
    const servo = start();
    servo.pulse(2400);
    servo.wait(0.05);
    expect(servo.see().signal).toBe("present");
    expect(servo.run.motor?.aim(0.001, undefined)).toBeCloseTo(0.6, 9);
    servo.wait(0.05);
    expect(servo.see().signal).toBe("lost");
    expect(servo.run.motor?.aim(0.001, undefined)).toBe(0);
  });
  it("without that figure, it does not claim to know", () => {
    const actuator = b.servoActuator();
    const control = { ...actuator.control, longest_gap: b.nobodyKnows } as typeof actuator.control;
    const servo = start({ ...b.servo, actuator: { ...actuator, control } });
    expect(servo.see().signal).toBe("none");
    servo.pulse(2400);
    expect(servo.see().signal).toBe("present");
    servo.wait(0.1);
    expect(servo.see().signal).toBe("unknown");
  });
});

describe("character screen", () => {
  const start = () => {
    const made = bench(b.letters);
    const { i2c } = made.run;
    if (!i2c) throw new Error("Not on the bus.");
    const half = (bits: number) => {
      i2c.write(bits | 0x0c);
      i2c.write(bits | 0x08);
    };
    const send = (value: number, rs = 0, wait = 50e-6) => {
      half((value & 0xf0) | rs);
      half(((value << 4) & 0xf0) | rs);
      made.wait(wait);
    };
    // The start of the datasheet's figure 24: three times 8 bits, then 4 bits.
    for (const first of [0x30, 0x30, 0x30, 0x20]) {
      half(first);
      made.wait(5e-3);
    }
    send(0x28);
    send(0x0c);
    send(0x01, 0, 2e-3);
    send(0x06);
    const say = (text: string) => {
      for (const letter of text) send(letter.charCodeAt(0), 1);
    };
    const rows = () => {
      const now = made.run.read();
      return now.kind === "characters" ? now.rows.map((row) => row.trimEnd()) : [];
    };
    return { ...made, send, say, rows, i2c };
  };

  it("writes, moves, shifts, clears and goes dark", () => {
    const screen = start();
    screen.say("one");
    screen.send(0xc5);
    screen.say("two");
    expect(screen.rows()).toEqual(["one", "     two"]);
    screen.send(0x18);
    expect(screen.rows()).toEqual(["ne", "    two"]);
    screen.send(0x02, 0, 2e-3);
    screen.say("T");
    expect(screen.rows()).toEqual(["Tne", "     two"]);
    screen.send(0x08);
    expect(screen.rows()).toEqual(["", ""]);
    screen.send(0x0c);
    screen.send(0x01, 0, 2e-3);
    expect(screen.rows()).toEqual(["", ""]);
    expect(screen.problems).toEqual([]);
  });
  it("runs from the end of the first line into the second, after 40 letters", () => {
    const screen = start();
    screen.say("x".repeat(40));
    screen.say("y");
    expect(screen.rows()).toEqual(["x".repeat(16), "y"]);
  });
  it("keeps the letters that a sketch draws", () => {
    const screen = start();
    screen.send(0x48);
    for (const dots of [1, 2, 4, 8, 16, 8, 4, 2]) screen.send(dots, 1);
    screen.send(0x80);
    screen.send(1, 1);
    expect(screen.run.read()).toMatchObject({ drawn: expect.arrayContaining([[1, 2, 4, 8, 16, 8, 4, 2]]) });
    expect(screen.rows()[0]).toBe("②");
  });
  it("loses what comes while it is busy, and says so", () => {
    const screen = start();
    screen.send(0x01);
    screen.say("lost");
    expect(screen.rows()[0]).toBe("");
    expect(screen.problems).toContain("too_fast");
  });
});

describe("pixel screen", () => {
  const start = () => {
    const made = bench(b.pixels);
    const { i2c } = made.run;
    if (!i2c) throw new Error("Not on the bus.");
    const order = (...bytes: number[]) => {
      i2c.start(true);
      for (const byte of [0x00, ...bytes]) i2c.write(byte);
    };
    const paint = (...bytes: number[]) => {
      i2c.start(true);
      for (const byte of [0x40, ...bytes]) i2c.write(byte);
    };
    /** The lit pixels, as "x,y". */
    const lit = () => {
      const now = made.run.read();
      if (now.kind !== "pixels") throw new Error("Not pixels.");
      const found: string[] = [];
      for (let y = 0; y < 64; y++) {
        for (let x = 0; x < 128; x++)
          if (((now.bits[y * 16 + (x >> 3)] ?? 0) << (x & 7)) & 0x80) found.push(`${x},${y}`);
      }
      return found;
    };
    order(0x8d, 0x14, 0xa1, 0xc8, 0xaf);
    return { ...made, order, paint, lit };
  };
  it("puts a dot where each way of addressing says", () => {
    const pages = start();
    pages.order(0xb2, 0x05, 0x11); // Band 2, column 0x15
    pages.paint(0b10);
    expect(pages.lit()).toEqual(["21,17"]);

    const window = start();
    window.order(0x20, 0x00, 0x21, 10, 11, 0x22, 1, 2); // Two columns, two bands, across first
    window.paint(1, 0, 0, 1);
    expect(window.lit()).toEqual(["10,8", "11,16"]);

    const down = start();
    down.order(0x20, 0x01, 0x21, 10, 11, 0x22, 1, 2); // The same, down first
    down.paint(1, 0, 0, 1);
    expect(down.lit()).toEqual(["10,8", "11,16"]);
    down.paint(0, 1);
    expect(down.lit()).toEqual(["10,16", "11,16"]);
  });
  it("mirrors, turns, moves and inverts the picture", () => {
    const screen = start();
    screen.order(0xb0, 0x00, 0x10);
    screen.paint(1);
    expect(screen.lit()).toEqual(["0,0"]);
    screen.order(0xa0);
    expect(screen.lit()).toEqual(["127,0"]);
    screen.order(0xa1, 0xc0);
    expect(screen.lit()).toEqual(["0,63"]);
    screen.order(0xc8, 0x40 | 60);
    expect(screen.lit()).toEqual(["0,4"]);
    screen.order(0x40, 0xa7);
    expect(screen.lit()).toHaveLength(128 * 64 - 1);
    screen.order(0xa6, 0xa5);
    expect(screen.lit()).toHaveLength(128 * 64);
    screen.order(0xae);
    expect(screen.lit()).toHaveLength(0);
  });
  it("takes an order that is cut into several messages", () => {
    const screen = start();
    for (const byte of [0x20, 0x00, 0x21, 5, 5, 0x22, 3, 3]) screen.order(byte);
    screen.paint(1);
    expect(screen.lit()).toEqual(["5,24"]);
  });
  it("stays dark without its charge pump, and says so", () => {
    const screen = start();
    screen.order(0x8d, 0x10, 0xa5);
    screen.run.tick?.(0.001);
    expect(screen.lit()).toEqual([]);
    expect(screen.problems).toEqual(["not_powered"]);
  });
});
