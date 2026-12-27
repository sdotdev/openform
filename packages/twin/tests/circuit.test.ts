import { describe, expect, it } from "vitest";
import { type Element, type Source, solve } from "../src/circuit.ts";

const supply = (net: number, volts: number, more: Partial<Source> = {}): Source => ({
  key: `s${net}-${volts}`,
  net,
  volts,
  ohms: 0,
  on: true,
  strong: true,
  ...more,
});
const ohms = (a: number, b: number, value: number | undefined): Element => ({ kind: "resistor", a, b, ohms: value });
const led = (a: number, b: number, forward: number | undefined = 2): Element => ({ kind: "light", a, b, forward });
const rails = [supply(0, 0), supply(1, 5)];

describe("known answers", () => {
  it("a light behind a resistor takes (5 − 2) / 220 A", () => {
    const [r, l] = [ohms(1, 2, 220), led(2, 0)];
    const answer = solve([r, l], rails);
    expect(answer.amps(l)).toBeCloseTo(3 / 220, 6);
    expect(answer.amps(r)).toBeCloseTo(3 / 220, 6);
    expect(answer.net(2).volts).toBeCloseTo(2, 4);
    expect(answer.given.map((g) => g.amps)).toEqual([expect.closeTo(-3 / 220, 6), expect.closeTo(3 / 220, 6)]);
  });

  it("two resistors share the voltage", () => {
    expect(solve([ohms(1, 2, 1000), ohms(2, 0, 3000)], rails).net(2).volts).toBeCloseTo(3.75, 6);
  });

  it("two lights in a row take off both their voltages", () => {
    const l = led(2, 3);
    expect(solve([ohms(1, 2, 100), l, led(3, 0)], rails).amps(l)).toBeCloseTo(1 / 100, 5);
  });

  it("three lights in a row need 6 V, so none is lit at 5 V", () => {
    const l = led(2, 3);
    expect(solve([ohms(1, 2, 100), l, led(3, 4), led(4, 0)], rails).amps(l)).toBe(0);
  });

  it("of two lights side by side, the one with the lower voltage takes it all", () => {
    const [low, high] = [led(2, 0, 1.8), led(2, 0, 3)];
    const answer = solve([ohms(1, 2, 220), low, high], rails);
    expect(answer.amps(low)).toBeCloseTo(3.2 / 220, 5);
    expect(answer.amps(high)).toBe(0);
  });

  it("a light the wrong way round takes nothing", () => {
    const l = led(0, 2);
    expect(solve([ohms(1, 2, 220), l], rails).amps(l)).toBe(0);
  });

  it("nothing limits a light with no resistor", () => {
    const l = led(1, 0);
    expect(solve([l], rails).amps(l)).toBe(Number.POSITIVE_INFINITY);
  });

  it("a pull-up gives 5 V, until a switch joins the wire to ground", () => {
    const contact = { kind: "switch" as const, a: 2, b: 0, closed: false };
    const pull = supply(2, 5, { ohms: 35_000, strong: false });
    expect(solve([contact], [supply(0, 0), pull]).net(2)).toEqual({ state: "known", volts: expect.closeTo(5, 5) });
    const closed = solve([{ ...contact, closed: true }], [supply(0, 0), pull]);
    expect(closed.net(2)).toEqual({ state: "known", volts: 0 });
    expect(closed.given[0]?.amps).toBeCloseTo(-5 / 35_000, 9);
  });
});

describe("what nobody can know stays unknown", () => {
  it("a wire that nothing sets floats, also behind a light that is off", () => {
    expect(solve([ohms(2, 3, 100)], rails).net(2)).toEqual({ state: "floating" });
    expect(solve([led(1, 2)], rails).net(2)).toEqual({ state: "floating" });
  });
  it("an unknown resistance makes its voltages and currents unknown, but not those a supply holds", () => {
    const l = led(2, 0);
    const answer = solve([ohms(1, 2, undefined), l], rails);
    expect(answer.net(2)).toEqual({ state: "unknown" });
    expect(answer.amps(l)).toBeUndefined();
    expect(answer.net(1)).toEqual({ state: "known", volts: 5 });
    expect(answer.given.map((g) => g.amps)).toEqual([undefined, undefined]);
  });
  it("an unknown supply voltage does too", () => {
    const answer = solve([ohms(1, 2, 100), ohms(2, 0, 100)], [supply(0, 0), supply(1, Number.NaN)]);
    expect(answer.net(1)).toEqual({ state: "unknown" });
    expect(answer.net(2)).toEqual({ state: "unknown" });
  });
  it("two pins that disagree leave the wire without a voltage, and both are named", () => {
    const [a, b] = [supply(2, 5, { key: "a", strong: false }), supply(2, 0, { key: "b", strong: false })];
    const answer = solve([], [a, b]);
    expect(answer.net(2)).toEqual({ state: "fought" });
    expect(answer.fights).toEqual([[a, b]]);
  });
  it("a supply wins over a pin, whichever comes first", () => {
    const pin = supply(1, 0, { key: "pin", strong: false });
    for (const both of [
      [pin, supply(1, 5)],
      [supply(1, 5), pin],
    ]) {
      const answer = solve([], both);
      expect(answer.net(1)).toEqual({ state: "known", volts: 5 });
      expect(answer.fights).toHaveLength(1);
    }
  });
});

it("random circuits of resistors and lights obey the laws of physics", () => {
  // A small fixed generator, so that a failure comes back.
  let seed = 7;
  const random = () => {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return seed / 2147483648;
  };
  let lit = 0;
  let solved = 0;
  for (let round = 0; round < 500; round++) {
    const nets = 3 + Math.floor(random() * 5);
    const net = () => Math.floor(random() * nets);
    const elements: Element[] = [];
    // Every wire gets a resistor to somewhere, so currents have a limit.
    for (let n = 2; n < nets; n++) elements.push(ohms(n, Math.floor(random() * n), 100 + random() * 10_000));
    for (let n = 0; n < 5; n++) {
      const [a, b] = [net(), net()];
      if (a === b || (a < 2 && b < 2)) continue;
      elements.push(random() < 0.5 ? led(a, b, 1.5 + random() * 2) : ohms(a, b, 100 + random() * 10_000));
    }
    const answer = solve(elements, rails);
    // Lights in a row from 5 V to ground, with no resistor.
    if (elements.some((e) => answer.amps(e) === Number.POSITIVE_INFINITY)) continue;
    solved++;
    const volts = (n: number) => answer.net(n).volts ?? Number.NaN;
    for (let n = 2; n < nets; n++) {
      let sum = 0;
      for (const e of elements)
        sum += e.a === n ? (answer.amps(e) ?? Number.NaN) : e.b === n ? -(answer.amps(e) ?? Number.NaN) : 0;
      expect(Math.abs(sum), `current into wire ${n} of circuit ${round}`).toBeLessThan(1e-6);
    }
    for (const e of elements) {
      if (e.kind !== "light") continue;
      const amps = answer.amps(e) ?? Number.NaN;
      const across = volts(e.a) - volts(e.b);
      if (amps !== 0) {
        lit++;
        expect(amps).toBeGreaterThan(0);
        expect(across).toBeCloseTo(e.forward ?? Number.NaN, 3);
      } else expect(across).toBeLessThan((e.forward ?? Number.NaN) + 1e-3);
    }
  }
  expect(solved).toBeGreaterThan(400);
  expect(lit).toBeGreaterThan(50);
});
