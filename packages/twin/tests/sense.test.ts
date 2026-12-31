import assert from "node:assert/strict";
import { test } from "vitest";
import type { Surroundings } from "../src/parts/model.ts";
import { buzzer, distance } from "../src/parts/sense.ts";

function around(volts: Record<string, number>) {
  const clock = { seconds: 0 };
  const waiting: { at: number; what: () => void }[] = [];
  const held: { pin: string; volts: number | undefined; at: number }[] = [];
  const it = {
    name: "s",
    get seconds() {
      return clock.seconds;
    },
    powered: true,
    volts: (pin: string) => ({ state: "known", volts: volts[pin] ?? 0 }),
    hold: (pin: string, v: number | undefined) => held.push({ pin, volts: v, at: clock.seconds }),
    after: (seconds: number, what: () => void) => waiting.push({ at: clock.seconds + seconds, what }),
    wallAhead: () => 500,
    unsure: () => {},
  } as unknown as Surroundings;
  const run = () => {
    for (let next = waiting.shift(); next; next = waiting.shift()) {
      clock.seconds = next.at;
      next.what();
    }
  };
  return { it, clock, held, run };
}

test("the echo is as long as the way to the wall and back", () => {
  const volts = { trig: 5, vcc: 5 };
  const { it, clock, held, run } = around(volts);
  const part = distance.start(it);
  part.changed?.();
  clock.seconds = 10e-6;
  volts.trig = 0;
  part.changed?.();
  run();
  const [, up, down] = held;
  assert.equal(up?.volts, 5);
  assert.ok(Math.abs((down?.at ?? 0) - (up?.at ?? 0) - 50 * 58e-6) < 1e-9);
  part.input?.({ input: "dial", instance_id: "s", share: 0.25 });
  assert.deepEqual(part.read(), { kind: "distance", cm: 100, by_hand: true });
});

test("a buzzer says the note of the square wave on it", () => {
  const volts = { plus: 0, minus: 0 };
  const { it, clock } = around(volts);
  const part = buzzer.start(it);
  for (let i = 0; i < 6; i++) {
    clock.seconds = i * 0.001136;
    volts.plus = i % 2 ? 0 : 5;
    part.changed?.();
  }
  assert.deepEqual(part.read(), { kind: "sound", hz: 440 });
  clock.seconds += 1;
  assert.deepEqual(part.read(), { kind: "sound", hz: 0 });
});
