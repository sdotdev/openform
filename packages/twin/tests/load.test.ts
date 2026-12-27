// Weight, friction and inertia against calculations by hand. Every part here is made up, and none is a real product.
import type { Joint, Part, Quantity } from "@openform/contracts";
import { beforeAll, describe, expect, it } from "vitest";
import { type Effort, loadContact, type Reading, Twin } from "../src/index.ts";
import { Loads } from "../src/load.ts";
import { Mechanism } from "../src/motion.ts";
import type { Vector } from "../src/space.ts";
import { readWiring } from "../src/wiring.ts";
import { pulsed } from "./bench.ts";
import * as b from "./build.ts";

beforeAll(loadContact);

const G = 9.80665;
const reading = <K extends Reading["kind"]>(twin: Twin, id: string, kind: K) => {
  const found = twin.frame().readings[id];
  if (found?.kind !== kind) throw new Error(`${id} is not a ${kind}.`);
  return found as Extract<Reading, { kind: K }>;
};
const limits = (twin: Twin) => twin.frame().limits.join("\n");
const stalls = (twin: Twin) => twin.frame().problems.filter((p) => p.kind === "stalled");
const drives = (motor: string, ratio = 1, efficiency: Quantity = b.is(1, "1")) => ({
  driven_by: { motor, ratio, offset: 0, efficiency },
});
const free = { friction: b.is(0, "N*mm"), to_start: b.is(0, "N*mm") };
const turning = (more: Partial<Joint>, rubs: object = free, axis: Vector = [0, 0, 1]) =>
  b.turns("shoulder", "base", "arm", [0, 0, 0], {
    moves: {
      motion: "turns",
      about_mm: [0, 0, 0],
      axis,
      lowest: b.is(-1e6, "deg"),
      highest: b.is(1e6, "deg"),
      ...free,
      ...rubs,
    },
    ...more,
  });
const lifting = (more: Partial<Joint>, highest = 1e6): Joint => ({
  id: "lift",
  name: "lift",
  parent: "base",
  child: "arm",
  moves: {
    motion: "slides",
    axis: [0, 0, 1],
    lowest: b.is(-1e6, "mm"),
    highest: b.is(highest, "mm"),
    friction: b.is(0, "N"),
    to_start: b.is(0, "N"),
  },
  ...more,
});

const servoWires = ["uno.d9 servo.signal", "uno.5v servo.power", "uno.gnd-1 servo.ground"];
/** The sketch sends the servo to 0 degrees, and to 135 when the button goes down at 0.5 s. */
const withServo = (
  arm: Part,
  joint: Joint,
  up: Vector = [0, 1, 0],
  more: Partial<b.Plan> = {},
  servo = b.servo,
): b.Plan => ({
  pieces: { uno: b.uno, button: b.button, base: b.plain("base"), servo, arm },
  wires: [...servoWires, "uno.d2 button.a1", "button.b1 uno.gnd-1"],
  joints: [joint],
  at: { base: [0, 0, 0] as Vector, arm: [0, 0, 0] as Vector },
  hex: b.armHex,
  run: { up, inputs: [{ at_seconds: 0.5, input: { input: "press" as const, instance_id: "button" } }] },
  ...more,
});
const armOf = (kg: number, at_mm: Vector = [100, 0, 0]) => b.weighs(b.plain("arm"), kg, at_mm, [0, 0, 0]);
const runFor = (what: b.Plan, seconds: number) => {
  const twin = b.twin(what);
  twin.runTo(seconds);
  return twin;
};
/** The 150 N·mm of the test servo hold this many kg, 100 mm away from its axis. */
const HOLDS = 150 / (G * 100);

describe("the load at which a servo stalls", () => {
  it.each([
    ["straight on it", HOLDS, 1, 1],
    ["behind gears of 2 to 1", 2 * HOLDS, 0.5, 1],
    ["behind gears that lose a fifth", 1.6 * HOLDS, 0.5, 0.8],
    ["behind gears that turn it round", 2 * HOLDS, -0.5, 1],
  ])("%s: 1% below the calculated load it lifts, and 1% above it does not", (_, kg, ratio, efficiency) => {
    const joint = turning(drives("servo", ratio, b.is(efficiency, "1")));
    const arm = (of: number) => armOf(of, [100 * Math.sign(ratio), 0, 0]);
    const below = runFor(withServo(arm(0.99 * kg), joint), 8);
    expect(stalls(below)).toEqual([]);
    expect(Math.abs(reading(below, "servo", "servo").position - 135)).toBeLessThan(0.5);

    const above = runFor(withServo(arm(1.01 * kg), joint), 1.5);
    expect(reading(above, "servo", "servo").position).toBeCloseTo(0, 6);
    expect(reading(above, "servo", "servo").amps).toBeCloseTo(0.3, 9);
    const [stall] = stalls(above);
    expect(stall).toMatchObject({ now: true, times: 1 });
    expect(stall?.text).toContain("servo stalls. It needs 152 N·mm (1.54 kg·cm) here, and it gives 150 N·mm");
    expect(stall?.text).toContain("the weight of arm");
  });

  it("counts friction, and what it takes to start", () => {
    // The arm stands upright, so only friction holds it.
    const rubs = (to_start: number) => ({ friction: b.is(100, "N*mm"), to_start: b.is(to_start, "N*mm") });
    const moves = (to_start: number) =>
      runFor(withServo(armOf(0), turning(drives("servo"), rubs(to_start))), 3).frame().joints.shoulder?.position ?? 0;
    expect(Math.abs(moves(148.5) - 135)).toBeLessThan(0.5);
    expect(moves(151.5)).toBe(0);
  });

  // The arm hangs down, so it weighs most at 90 degrees. At 1.2 times what the servo holds, it can get to 56.4.
  const hangs = (times: number) => armOf(times * HOLDS, [0, -100, 0]);
  it("a servo that only gets part of the way is stalled, and stays there", () => {
    const joints = [
      turning(drives("servo")),
      turning(drives("servo"), { friction: b.nobodyKnows }),
      turning(drives("servo", 1, b.nobodyKnows)),
    ];
    for (const joint of joints) {
      const twin = runFor(withServo(hangs(1.2), joint), 3);
      const { position, amps } = reading(twin, "servo", "servo");
      // Its own speed can carry it past the balance, and then it does not slide back.
      expect(position).toBeGreaterThan(56);
      expect(position).toBeLessThan(90);
      expect(amps).toBeCloseTo(0.3, 9);
      expect(stalls(twin)).toMatchObject([{ now: true, times: 1 }]);
      twin.runTo(5);
      expect(reading(twin, "servo", "servo").position).toBeCloseTo(position, 6);
      expect(stalls(twin)).toMatchObject([{ now: true, times: 1 }]);
    }
  });

  it("creeping to the balance counts too, when nobody knows the inertia", () => {
    const arm = b.weighs(b.plain("arm"), 1.2 * HOLDS, [0, -100, 0]);
    const twin = runFor(withServo(arm, turning(drives("servo"))), 6);
    expect(Math.abs(reading(twin, "servo", "servo").position - (Math.asin(1 / 1.2) * 180) / Math.PI)).toBeLessThan(0.5);
    expect(stalls(twin)).toMatchObject([{ now: true, times: 1, text: expect.stringContaining("all that it gives") }]);
  });

  it("a servo that lowers too much, and must lift it again, is stalled where it ends", () => {
    // From level it goes down through 90 degrees, and at 120 the other side weighs as much as it holds.
    const arm = b.weighs(b.plain("arm"), 2 * HOLDS, [-100, 0, 0]);
    const twin = runFor(withServo(arm, turning(drives("servo"))), 6);
    expect(reading(twin, "servo", "servo").position).toBeLessThan(121);
    expect(stalls(twin)[0]).toMatchObject({ now: true });
  });

  it("a servo that lets a load down rests at its target, and only holds it there", () => {
    // Half its strength, through gears that lose 0.6: holding takes 0.5 × 0.4 of its strength.
    const arm = armOf(0.5 * HOLDS, [0, 100, 0]);
    const twin = runFor(withServo(arm, turning(drives("servo", 1, b.is(0.4, "1")))), 3);
    const { position, effort, amps } = reading(twin, "servo", "servo");
    expect(Math.abs(position - 135)).toBeLessThan(0.5);
    const share = 0.5 * 0.4 * Math.sin((position * Math.PI) / 180);
    expect(effort).toMatchObject({ needs: expect.closeTo(150 * share, 6), stalled: false });
    expect(amps).toBeCloseTo(0.01 + 0.2 * share, 6);
    expect(stalls(twin)).toEqual([]);
  });

  it("a servo that lets down more than it can hold back says that the load can fall", () => {
    const upright = runFor(withServo(armOf(1.3 * HOLDS, [0, 100, 0]), turning(drives("servo"))), 3);
    expect(stalls(upright)[0]?.text).toContain("servo cannot hold its load back while it lets it down");
    // Exactly its strength, on a rack that goes down.
    const kg = (150 * Math.PI) / 180 / G;
    const rack = runFor(withServo(armOf(kg), lifting(drives("servo")), [0, 0, -1]), 1);
    expect(stalls(rack)).toMatchObject([{ text: expect.stringContaining("servo cannot hold its load back") }]);
  });

  describe("at its target with the pulses of a real sketch, which are never quite the same", () => {
    const resting = (deadBand: Quantity) => {
      const actuator = b.servoActuator();
      if (actuator.control.control !== "pulse") throw new Error("Not a servo.");
      return { ...b.servo, actuator: { ...actuator, control: { ...actuator.control, dead_band: deadBand } } };
    };
    const rack = (load: number, efficiency: number, servo: Part, most = load) => {
      const kg = (load * 150 * Math.PI) / 180 / G;
      const arm = armOf(kg, [0, 0, 0]);
      if (arm.mass.from !== "supplied") throw new Error("No mass.");
      arm.mass = { ...arm.mass, mass: b.is(kg, "kg", kg, (kg * most) / load) };
      const joint = lifting(drives("servo", 1, b.is(efficiency, "1")));
      return withServo(arm, joint, [0, 0, -1], {}, servo);
    };

    it("the pulses differ by more than a millionth of a second, and by less than openform's own figures", () => {
      const twin = b.twin(rack(0.1, 1, resting(b.nobodyKnows)));
      const seen: number[] = [];
      const rests = new Set<number>();
      for (let n = 60; n < 200; n++) {
        twin.runTo(n / 100);
        const { pulse_seconds: pulse, position } = reading(twin, "servo", "servo");
        if (n > 100) rests.add(position);
        if (pulse !== undefined) seen.push(pulse * 1e6);
      }
      const spread = Math.max(...seen) - Math.min(...seen);
      expect(spread).toBeGreaterThan(1);
      expect(spread).toBeLessThan(2);
      // So it does not follow them once it rests.
      expect(rests.size).toBe(1);
    });

    it.each([
      ["unknown", b.nobodyKnows],
      ["0 µs", b.is(0, "s")],
      ["1 µs", b.is(1e-6, "s")],
      ["5 µs", b.is(5e-6, "s")],
    ])("a dead band of %s lets a load down and rests, without a false stall", (_, deadBand) => {
      const wrong: string[] = [];
      const servo = resting(deadBand);
      for (const load of [0.8, 0.95]) {
        for (const efficiency of [0.4, 0.7, 0.9]) {
          const arm = armOf(load * HOLDS, [0, 100, 0]);
          const plans = {
            rack: rack(load, efficiency, servo),
            arm: withServo(arm, turning(drives("servo", 1, b.is(efficiency, "1"))), [0, 1, 0], {}, servo),
          };
          for (const [name, plan] of Object.entries(plans)) {
            const twin = runFor(plan, 1.2);
            const { position, effort, amps = 1 } = reading(twin, "servo", "servo");
            const holds = load * efficiency * (name === "arm" ? Math.sin((position * Math.PI) / 180) : 1);
            const what = `${name} ${load} ${efficiency}`;
            if (stalls(twin).length > 0) wrong.push(`${what}: ${stalls(twin)[0]?.text}`);
            if (Math.abs(position - 135) > 0.6) wrong.push(`${what} is at ${position}`);
            if (Math.abs((effort?.needs ?? 0) - 150 * holds) > 1e-6) wrong.push(`${what} needs ${effort?.needs}`);
            if (Math.abs(amps - 0.01 - 0.2 * holds) > 1e-6) wrong.push(`${what} takes ${amps} A`);
          }
        }
      }
      expect(wrong).toEqual([]);
    });

    it("a mass with a range may stall only if letting it down needs too much", () => {
      const spread = (most: number) => runFor(rack(0.5, 0.6, resting(b.is(5e-6, "s")), most), 1.5);
      // Lifting 0.8 through these gears would take 1.33 of its strength, but it only lets it down.
      expect(stalls(spread(0.8))).toEqual([]);
      expect(stalls(spread(1.8))[0]?.text).toContain("servo may stall");
    });

    it("says which figure it uses when the record gives none, or one that no board can keep to", () => {
      const said = (deadBand: Quantity) => limits(runFor(rack(0.5, 1, resting(deadBand)), 0.1));
      expect(said(b.nobodyKnows)).toContain(
        "rests within 5 µs of its target, which is 0.48 degrees. That is a figure of openform",
      );
      expect(said(b.is(1e-6, "s"))).toContain(
        "gives a dead band of 1 µs. In the twin it rests within 2 µs of its target, which is 0.19 degrees",
      );
      expect(said(b.is(2e-6, "s"))).not.toContain("dead band");
    });
  });

  it("a plain motor that lets a load down is no trouble until the load is above its strength", () => {
    const per = (100 * Math.PI) / 180 / G;
    const down = (share: number) =>
      runFor(
        {
          pieces: { battery: b.battery, motor: b.motor, base: b.plain("base"), arm: armOf(share * per) },
          wires: ["battery.plus motor.a", "motor.b battery.minus"],
          joints: [lifting(drives("motor"))],
          at: { base: [0, 0, 0], arm: [0, 0, 0] },
          run: { up: [0, 0, -1] },
        },
        1,
      );
    expect(stalls(down(0.9))).toEqual([]);
    expect(stalls(down(1.3))[0]?.text).toContain("motor cannot hold its load back");
  });

  it("a load that is exactly its strength stalls it", () => {
    const rubs = { friction: b.is(150, "N*mm"), to_start: b.is(150, "N*mm") };
    const twin = runFor(withServo(armOf(0), turning(drives("servo"), rubs)), 1);
    expect(reading(twin, "servo", "servo").position).toBe(0);
    expect(stalls(twin)).toMatchObject([{ now: true, times: 1 }]);
  });

  describe("held at its target through gears that lose some", () => {
    // It stands at 0 degrees from the start, with the arm level.
    const held = (times: number, efficiency: number) =>
      runFor(withServo(armOf(times * HOLDS), turning(drives("servo", 1, b.is(efficiency, "1")))), 0.45);
    const effort = (twin: Twin) => reading(twin, "servo", "servo").effort;
    it("a load far above its strength stalls it at any efficiency", () => {
      for (const efficiency of [1, 0.8, 0.5, 0.3]) {
        const twin = held(10, efficiency);
        expect(stalls(twin)).toMatchObject([{ now: true }]);
        expect(effort(twin)).toMatchObject({ needs: expect.closeTo(1500 * efficiency, 6), stalled: true });
      }
    });
    it("a load of exactly its strength stalls it, and 1% less does not", () => {
      expect(effort(held(1, 1))?.stalled).toBe(true);
      expect(stalls(held(0.99, 1))).toEqual([]);
    });
    it("a load that only the gears hold is said to be so", () => {
      const twin = held(1.2, 0.8);
      expect(effort(twin)).toMatchObject({
        needs: expect.closeTo(0.96 * 150, 6),
        stalled: false,
        sure: false,
        gears_hold: true,
      });
      expect(stalls(twin)[0]?.text).toContain("holds its load only because of the friction in its gears");
      const light = held(0.99, 0.8);
      expect(effort(light)).toMatchObject({ needs: expect.closeTo(0.99 * 0.8 * 150, 6), sure: true, stalled: false });
      expect(stalls(light)).toEqual([]);
    });
  });

  it("an arm that falls past its target never says that it can fall there", () => {
    // It starts upright, and is far too heavy from 50 degrees on.
    const twin = b.twin(withServo(armOf(1.3 * HOLDS, [0, 100, 0]), turning(drives("servo"))));
    for (let n = 1; n <= 3000; n++) {
      twin.runTo(n / 1000);
      const { position, effort } = reading(twin, "servo", "servo");
      if (Math.abs(position - 135) < 0.4) expect(effort?.runs_away).toBeUndefined();
    }
  });

  describe("a load that only gears hold while it goes down", () => {
    /** Friction and what it takes to start are shares of its strength. */
    const lowered = (load: number, efficiency: number, friction: number, toStart: number) => {
      const strength = (150 * Math.PI) / 180;
      const joint = lifting(drives("servo", 1, b.is(efficiency, "1")));
      if (joint.moves.motion !== "slides") throw new Error("It must slide.");
      joint.moves.friction = b.is(friction * strength, "N");
      joint.moves.to_start = b.is(toStart * strength, "N");
      const twin = b.twin(withServo(armOf((load * strength) / G, [0, 0, 0]), joint, [0, 0, -1]));
      const moving = [];
      for (let n = 500; n < 1500; n++) {
        twin.runTo(n / 1000);
        const now = reading(twin, "servo", "servo");
        if ((now.speed ?? 0) > 1 && Math.abs(now.position - 135) > 1) moving.push(now.effort);
      }
      expect(moving.length).toBeGreaterThan(20);
      return { twin, moving };
    };
    it.each([
      ["what it takes to start does not count while it moves", 1.3, 0.6, 0, 0.5],
      ["a load of exactly its strength counts", 1, 0.6, 0, 0],
      ["a load that it must push down against heavy friction counts", 3, 0.5, 0.9, 0.9],
    ])("%s", (_, load, efficiency, friction, toStart) => {
      const { twin, moving } = lowered(load, efficiency, friction, toStart);
      expect(moving.every((effort) => effort?.gears_hold)).toBe(true);
      expect(stalls(twin)[0]?.text).toContain("holds its load only because of the friction in its gears");
    });
    it("a load just below its strength does not", () => {
      const { twin, moving } = lowered(0.99, 0.6, 0, 0);
      expect(moving.some((effort) => effort?.gears_hold)).toBe(false);
      expect(stalls(twin)).toEqual([]);
    });
  });

  it("a mass that may be too heavy is said to be so", () => {
    const ranged = (low: number, high: number) => {
      const arm = armOf(0.9 * HOLDS);
      if (arm.mass.from !== "supplied") throw new Error("No mass.");
      const mass = b.is(0.9 * HOLDS, "kg", low * HOLDS, high * HOLDS);
      return runFor(withServo({ ...arm, mass: { ...arm.mass, mass } }, turning(drives("servo"))), 3);
    };
    const heavy = ranged(0.7, 1.1);
    expect(Math.abs(reading(heavy, "servo", "servo").position - 135)).toBeLessThan(0.5);
    expect(stalls(heavy)[0]?.text).toContain(
      "servo may stall. When its load is as heavy as the records allow, it needs 165 N·mm",
    );
    expect(stalls(ranged(0.7, 0.98))).toEqual([]);
  });

  it("uses the figure for the voltage that it gets", () => {
    const [rating] = b.servoActuator().ratings;
    if (!rating) throw new Error("The servo of the tests has no figures.");
    const at = (volts: number, strength: number) => ({
      ...rating,
      volts: b.is(volts, "V"),
      stall_strength: b.is(strength, "N*mm"),
    });
    // 5 V is halfway between the two, which makes 150 N·mm.
    const servo = { ...b.servo, actuator: { ...b.servoActuator(), ratings: [at(4, 100), at(6, 200)] } };
    const moved = (kg: number) => {
      const twin = runFor(withServo(armOf(kg), turning(drives("servo")), [0, 1, 0], {}, servo), 8);
      return twin.frame().joints.shoulder?.position ?? 0;
    };
    expect(moved(0.99 * HOLDS)).toBeGreaterThan(134);
    expect(moved(1.01 * HOLDS)).toBeCloseTo(0, 6);
  });
});

describe("speed and current under a load", () => {
  it("a servo that lifts loses speed in proportion, and takes current in proportion", () => {
    // 0.2 kg on a rack of 0.5 mm a degree needs 0.2 × 9.80665 × 0.5 × 180 / π = 56.19 N·mm.
    const share = (0.2 * G * 0.5 * 180) / Math.PI / 150;
    const twin = runFor(withServo(armOf(0.2), lifting(drives("servo", 0.5)), [0, 0, 1]), 0.7);
    const from = reading(twin, "servo", "servo").position;
    twin.runTo(0.75);
    const now = reading(twin, "servo", "servo");
    expect((now.position - from) / 0.05).toBeCloseTo(600 * (1 - share), 3);
    expect(now.amps).toBeCloseTo(0.1 + 0.2 * share, 9);
    expect(now.effort).toMatchObject({ needs: expect.closeTo(share * 150, 6), gives: 150, sure: true, stalled: false });
    // It holds the load there, for 0.01 A of its own.
    twin.runTo(3);
    expect(reading(twin, "servo", "servo")).toMatchObject({ speed: 0, amps: expect.closeTo(0.01 + 0.2 * share, 9) });
  });

  it("a servo with nothing on it moves at its free speed, takes its free current, and rests on its idle current", () => {
    const twin = runFor(withServo(armOf(0), turning(drives("servo"))), 0.6);
    expect(reading(twin, "servo", "servo")).toMatchObject({ speed: 600, amps: expect.closeTo(0.1, 9) });
    twin.runTo(2);
    expect(reading(twin, "servo", "servo")).toMatchObject({ speed: 0, amps: expect.closeTo(0.01, 9) });
  });

  // 0.1 kg at 100 mm is 1000 kg·mm² about the axis. That axis stands upright, so gravity does nothing.
  const upright = (joint: Partial<Joint>) => turning(joint, free, [0, 1, 0]);
  it("a servo never goes past its target, however heavy the arm", () => {
    const twin = b.twin(withServo(armOf(1), upright(drives("servo"))));
    let most = 0;
    for (let at = 0.5; at < 4; at += 0.01) {
      twin.runTo(at);
      most = Math.max(most, reading(twin, "servo", "servo").position);
    }
    const { position, target } = reading(twin, "servo", "servo");
    expect(position).toBeCloseTo(target ?? 0, 6);
    expect(most).toBeLessThanOrEqual((target ?? 0) + 0.2);
    // It takes a while: 600 degrees a second would need 0.23 s.
    const early = runFor(withServo(armOf(1), upright(drives("servo"))), 0.75);
    expect(reading(early, "servo", "servo").position).toBeLessThan(60);
  });

  const plain = { ...b.motor, actuator: b.motorActuator({}, b.is(0, "kg*mm2")) };
  const onBattery = (arm: Part, joint: Joint, up: Vector, more: Partial<b.Plan> = {}): b.Plan => ({
    pieces: { battery: b.battery, motor: plain, base: b.plain("base"), arm },
    wires: ["battery.plus motor.a", "motor.b battery.minus"],
    joints: [joint],
    at: { base: [0, 0, 0], arm: [0, 0, 0] },
    run: { up },
    ...more,
  });

  it("a plain motor speeds up as its inertia lets it", () => {
    // 1000 kg·mm² × 20.944 rad/s / 100 N·mm / 1000 is 0.20944 s, and after that it has 1 - 1/e of its speed.
    const time = (1000 * 1200 * Math.PI) / 180 / 100 / 1000;
    const speedAt = (what: b.Plan) => {
      const twin = runFor(what, time - 0.01);
      const from = reading(twin, "motor", "motor").position;
      twin.runTo(time + 0.01);
      return (reading(twin, "motor", "motor").position - from) / 0.02;
    };
    const expected = 1200 * (1 - 1 / Math.E);
    const off = (speed: number) => Math.abs(speed / expected - 1);
    const at = (arm: Part, joint = drives("motor")) => speedAt(onBattery(arm, upright(joint), [0, 1, 0]));
    expect(off(at(armOf(0.1)))).toBeLessThan(0.01);
    // The same inertia, all of it in how the piece turns about its own centre.
    expect(off(at(b.weighs(b.plain("arm"), 0.1, [0, 0, 0], [0, 1000, 0])))).toBeLessThan(0.01);
    // Gears of 1 to 2 make it four times as small to the motor.
    expect(off(at(b.weighs(b.plain("arm"), 0.1, [0, 0, 0], [0, 4000, 0]), drives("motor", 0.5)))).toBeLessThan(0.01);
    // Half of the push gets lost, so half of the inertia takes as long.
    const lossy = b.weighs(b.plain("arm"), 0.1, [0, 0, 0], [0, 500, 0]);
    expect(off(at(lossy, drives("motor", 1, b.is(0.5, "1"))))).toBeLessThan(0.01);
    // A record that takes it about the axis, and not about the centre.
    const about = armOf(0.1);
    if (about.mass.from !== "supplied" || about.mass.inertia.state !== "known") throw new Error("No inertia.");
    const inertia = { ...about.mass.inertia, about_mm: [0, 0, 0] as Vector, moments: [0, 1000, 1000] as Vector };
    expect(off(at({ ...about, mass: { ...about.mass, inertia } }))).toBeLessThan(0.01);
  });

  it("the inertia inside a motor counts too", () => {
    const heavy = { ...b.motor, actuator: b.motorActuator({}, b.is(1000, "kg*mm2")) };
    const what = onBattery(armOf(0), upright(drives("motor")), [0, 1, 0]);
    const twin = runFor({ ...what, pieces: { ...what.pieces, motor: heavy } }, 0.2094);
    expect(reading(twin, "motor", "motor").position / 1200).toBeCloseTo(0.2094 / Math.E, 2);
  });

  it("turned moments and products give the inertia about the joint", () => {
    // A thin rod of 1000 kg·mm² that lies at 45 degrees between y and z: about y it has 500.
    const rod = (inertia: object) => {
      const arm = b.weighs(b.plain("arm"), 0.1, [0, 0, 0], [1000, 500, 500]);
      if (arm.mass.from !== "supplied") throw new Error("No mass.");
      const mass = { ...arm.mass, inertia: { ...arm.mass.inertia, ...inertia } } as Part["mass"];
      const twin = runFor(onBattery({ ...arm, mass }, turning(drives("motor"), free, [0, 0.6, 0.8]), [0, 1, 0]), 0.1);
      return reading(twin, "motor", "motor").position;
    };
    // About (0, 0.6, 0.8), with Iyz = 500 as a positive product: 500 - 2 × 500 × 0.48 = 20.
    const products = rod({ products: [0, 0, 500] });
    const s = Math.SQRT1_2;
    const axes = [
      [1, 0, 0],
      [0, s, s],
      [0, -s, s],
    ];
    const turned = rod({ moments: [1000, 0, 1000], axes });
    expect(products).toBeCloseTo(turned, 6);
    expect(products).toBeGreaterThan(1.5 * rod({}));
  });

  it("a piece that is placed turned has its inertia turned with it", () => {
    // A thin rod along its own x. Turned a quarter about z it lies along y, the joint's axis, and then has none.
    const rod = b.weighs(b.plain("arm"), 0.1, [0, 0, 0], [0, 1000, 1000]);
    const after = (turn: [number, number, number, number]) => {
      const setup = b.plan(onBattery(rod, upright(drives("motor")), [0, 1, 0]));
      const arm = setup.project.instances.find((i) => i.id === "arm");
      if (arm?.place.state !== "known") throw new Error("The arm has no place.");
      arm.place.turn = turn;
      const twin = new Twin(setup);
      twin.runTo(0.1);
      return reading(twin, "motor", "motor").position;
    };
    expect(after([0, 0, Math.SQRT1_2, Math.SQRT1_2])).toBeCloseTo(120, 0);
    expect(after([0, 0, 0, 1])).toBeLessThan(30);
  });

  it("a plain motor lifts 1% less than its stall load, and not 1% more", () => {
    // 100 N·mm on 0.5 mm a degree lift 100 × π / 180 / 0.5 N.
    const kg = (100 * Math.PI) / 180 / 0.5 / G;
    const lift = (of: number, seconds = 5) =>
      runFor(onBattery(armOf(of), lifting(drives("motor", 0.5)), [0, 0, 1]), seconds);
    const below = lift(0.99 * kg);
    expect(reading(below, "motor", "motor").position).toBeGreaterThan(20);
    expect(stalls(below)).toEqual([]);
    const above = lift(1.01 * kg);
    expect(reading(above, "motor", "motor").position).toBe(0);
    expect(stalls(above)[0]?.text).toContain("motor stalls. It needs 101 N·mm (1.03 kg·cm) here, and it gives 100");
    // Halfway there it has half its speed, and halfway between its free and its stall current.
    const half = reading(lift(0.5 * kg), "motor", "motor");
    expect(half).toMatchObject({ speed: expect.closeTo(600, 1), amps: expect.closeTo(0.55, 4) });
  });

  it("a plain motor of unknown friction keeps its free speed, where it takes no current", () => {
    for (const free_amps of [b.nobodyKnows, b.is(0, "A")]) {
      const motor = { ...b.motor, actuator: b.motorActuator({ free_amps }) };
      const wires = ["battery.plus motor.a", "motor.b battery.minus"];
      const twin = runFor({ pieces: { battery: b.battery, motor }, wires }, 1);
      expect(reading(twin, "motor", "motor")).toMatchObject({
        speed: expect.closeTo(1200, 3),
        amps: expect.closeTo(0, 6),
      });
    }
  });

  it("a plain motor brakes when a button joins its two sides", () => {
    // 1000 kg·mm² again, so its speed changes with a time constant of 0.20944 s, also while it brakes.
    const heavy = { ...b.motor, actuator: b.motorActuator({ free_amps: b.is(0, "A") }, b.is(1000, "kg*mm2")) };
    const press = (at_seconds: number, instance_id: string, input: "press" | "let_go") => ({
      at_seconds,
      input: { input, instance_id },
    });
    const speed = (brakes: boolean) => {
      const twin = b.twin({
        pieces: { battery: b.battery, motor: heavy, on: b.button, brake: b.button },
        wires: [
          ...["battery.plus on.a1", "on.b1 motor.a", "motor.b battery.minus"],
          ...["motor.a brake.a1", "brake.b1 motor.b"],
        ],
        run: {
          inputs: [
            press(0, "on", "press"),
            press(2, "on", "let_go"),
            ...(brakes ? [press(2.1, "brake", "press" as const)] : []),
          ],
        },
      });
      twin.runTo(2.1 + 0.20944);
      const from = reading(twin, "motor", "motor").position;
      twin.runTo(twin.seconds + 0.002);
      return (reading(twin, "motor", "motor").position - from) / 0.002;
    };
    expect(speed(false)).toBeCloseTo(1200, 0);
    // One time constant later, 1/e of it is left.
    expect(Math.abs(speed(true) * Math.E - 1200)).toBeLessThan(20);
  });

  it("a voltage that is chopped slowly keeps a motor of unknown inertia turning in between", () => {
    // On for one millisecond in two: (12 × 0.5 - 1.2) V over 0.009 × 0.5 V for each degree a second.
    const inputs = Array.from({ length: 200 }, (_, n) => ({
      at_seconds: n / 1000,
      input: { input: n % 2 === 0 ? ("press" as const) : ("let_go" as const), instance_id: "on" },
    }));
    const twin = runFor(
      {
        pieces: { battery: b.battery, motor: b.motor, on: b.button },
        wires: ["battery.plus on.a1", "on.b1 motor.a", "motor.b battery.minus"],
        run: { inputs },
      },
      0.2,
    );
    expect(Math.abs((reading(twin, "motor", "motor").speed ?? 0) - 4.8 / 0.0045)).toBeLessThan(15);
  });

  it("a plain motor behind a resistor gets what the resistor leaves", () => {
    // 0.1 A of its own friction through 12 + 10 ohm leaves 9.8 V, at 0.009 V for each degree a second.
    const twin = runFor(
      {
        pieces: { battery: b.battery, motor: b.motor, r: b.resistor(10) },
        wires: ["battery.plus r.a", "r.b motor.a", "motor.b battery.minus"],
      },
      1,
    );
    const now = reading(twin, "motor", "motor");
    expect(now).toMatchObject({ speed: expect.closeTo(9.8 / 0.009, 1), amps: expect.closeTo(0.1, 5) });
    expect(now.volts).toBeCloseTo(11, 4);
    expect(twin.frame().problems).toEqual([]);
  });

  it("a plain motor that gets less than its own friction needs stays still, and says why", () => {
    const what = onBattery(armOf(0), upright(drives("motor")), [0, 1, 0]);
    const wires = ["battery.plus r.a", "r.b motor.a", "motor.b battery.minus"];
    const twin = runFor({ ...what, pieces: { ...what.pieces, r: b.resistor(200) }, wires }, 0.5);
    expect(reading(twin, "motor", "motor").position).toBe(0);
    expect(stalls(twin)[0]?.text).toContain("does not get enough current to turn itself");
  });
});

describe("a motor that something stops", () => {
  it("says so at the stop of its joint, and ends when it lets go", () => {
    const joint = b.turns("shoulder", "base", "arm", [0, 0, 0], {
      ...drives("servo"),
      moves: { ...turning({}).moves, highest: b.is(90, "deg") } as Joint["moves"],
    });
    const what = withServo(armOf(0), joint);
    const letGo = { at_seconds: 1.5, input: { input: "let_go" as const, instance_id: "button" } };
    const twin = runFor({ ...what, run: { ...what.run, inputs: [...(what.run?.inputs ?? []), letGo] } }, 1.4);
    expect(twin.frame().joints.shoulder).toEqual({ position: 90, held_by: { by: "its_stop" } });
    expect(reading(twin, "servo", "servo").amps).toBeCloseTo(0.3, 9);
    expect(stalls(twin)).toMatchObject([
      { now: true, text: expect.stringContaining("keeps pushing, and shoulder is at its stop") },
    ]);
    twin.runTo(2.5);
    expect(stalls(twin)).toMatchObject([{ now: false, times: 1 }]);
    expect(twin.frame().joints.shoulder?.held_by).toBeUndefined();
  });

  it("keeps the reason when the motor drives two joints", () => {
    const joint = (id: string, child: string, highest: number) => ({
      ...b.turns(id, "base", child, [0, 0, 0], drives("servo")),
      moves: { ...turning({}).moves, highest: b.is(highest, "deg") } as Joint["moves"],
    });
    const what = withServo(armOf(0), joint("left", "arm", 180));
    for (const joints of [
      [joint("left", "arm", 180), joint("right", "hand", 90)],
      [joint("right", "hand", 90), joint("left", "arm", 180)],
    ]) {
      const twin = runFor({ ...what, joints, pieces: { ...what.pieces, hand: b.plain("hand") } }, 1.4);
      expect(twin.frame().joints).toEqual({
        left: { position: 90 },
        right: { position: 90, held_by: { by: "its_stop" } },
      });
    }
  });
});

describe("what nobody knows", () => {
  const heavy = armOf(2 * HOLDS);
  const effort = (twin: Twin): Effort | undefined => reading(twin, "servo", "servo").effort;

  it("without a mass or its centre, the servo moves freely and stall is not checked", () => {
    const { mass } = heavy;
    if (mass.from !== "supplied") throw new Error("No mass.");
    const unknown = { state: "unknown", reason: "Test." } as const;
    for (const [missing, what] of [
      [{ ...mass, mass: unknown }, "the mass of arm"],
      [{ ...mass, centre_of_gravity: unknown }, "the centre of gravity of arm"],
      [{ from: "calculated" }, "the mass of arm"],
    ] as const) {
      const twin = runFor(withServo({ ...heavy, mass: missing } as Part, turning(drives("servo"))), 1);
      expect(Math.abs(reading(twin, "servo", "servo").position - 135)).toBeLessThan(0.5);
      expect(reading(twin, "servo", "servo").amps).toBeUndefined();
      expect(effort(twin)).toBeUndefined();
      expect(limits(twin)).toContain(`nobody knows ${what}. It moves here as if nothing were attached`);
    }
  });

  it("a plain motor whose load is not known gives no speed or current", () => {
    const arm: Part = { ...heavy, mass: { from: "calculated" } as Part["mass"] };
    const run = (motor: Part, of: Part) =>
      reading(
        runFor(
          {
            pieces: { battery: b.battery, motor, base: b.plain("base"), arm: of },
            wires: ["battery.plus motor.a", "motor.b battery.minus"],
            joints: [turning(drives("motor"))],
            at: { base: [0, 0, 0], arm: [0, 0, 0] },
          },
          0.5,
        ),
        "motor",
        "motor",
      );
    const vague = { ...b.motor, actuator: b.motorActuator({ stall_strength: b.nobodyKnows }) };
    for (const now of [run(b.motor, arm), run(vague, heavy)]) {
      expect(now.speed).toBeUndefined();
      expect(now.amps).toBeUndefined();
    }
  });

  it("weights from another package count in place of the record", () => {
    const { mass } = heavy;
    if (mass.from !== "supplied") throw new Error("No mass.");
    const arm: Part = { ...heavy, mass: { from: "calculated" } as Part["mass"] };
    const twin = runFor(withServo(arm, turning(drives("servo")), [0, 1, 0], { weights: { arm: mass } }), 1);
    expect(stalls(twin)).toHaveLength(1);
  });

  it("without a stall strength, stall is not checked", () => {
    const servo = { ...b.servo, actuator: b.servoActuator({ stall_strength: b.nobodyKnows }) };
    const twin = runFor(withServo(heavy, turning(drives("servo")), [0, 1, 0], {}, servo), 1);
    expect(stalls(twin)).toEqual([]);
    expect(effort(twin)).toBeUndefined();
    expect(limits(twin)).toContain("servo gives no stall strength, so whether a load slows or stalls it is not");
  });

  it("without friction or efficiency, a stall is sure and the figure is a least one", () => {
    for (const joint of [
      turning(drives("servo", 1, b.nobodyKnows)),
      turning(drives("servo"), { friction: b.nobodyKnows }),
      turning(drives("servo"), { to_start: b.nobodyKnows }),
    ]) {
      const twin = runFor(withServo(heavy, joint), 1);
      expect(stalls(twin)[0]?.text).toContain("It needs at least 300 N·mm");
      expect(effort(twin)?.sure).toBe(false);
    }
  });

  it("names the figures that are only an estimate", () => {
    const { mass } = heavy;
    if (mass.from !== "supplied" || mass.mass.state !== "known") throw new Error("No mass.");
    const guessed = { ...mass.mass, evidence: { ...mass.mass.evidence, obtained: "estimate" as const } };
    const arm: Part = { ...heavy, mass: { ...mass, mass: guessed } };
    expect(runFor(withServo(arm, turning(drives("servo"))), 0.01).frame().estimates).toEqual(["The mass of arm"]);
    expect(runFor(withServo(heavy, turning(drives("servo"))), 0.01).frame().estimates).toEqual([]);
  });

  it("refuses a strength or a speed of zero", () => {
    for (const [figure, unit] of [
      ["stall_strength", "N*mm"],
      ["free_speed", "deg/s"],
    ] as const) {
      const servo = { ...b.servo, actuator: b.servoActuator({ [figure]: b.is(0, unit) }) };
      expect(() => b.twin(withServo(heavy, turning({}), [0, 1, 0], {}, servo))).toThrow(/is 0 .*which cannot be/);
    }
  });

  it("refuses a free current that is not below the stall current", () => {
    const servo = { ...b.servo, actuator: b.servoActuator({ free_amps: b.is(0.3, "A") }) };
    expect(() => b.twin(withServo(heavy, turning({}), [0, 1, 0], {}, servo))).toThrow(
      "The free current of servo is 300 mA, and its stall current 300 mA.",
    );
  });

  it("without a stall current, a plain motor says that its load is not checked", () => {
    const motor = { ...b.motor, actuator: b.motorActuator({ stall_amps: b.nobodyKnows }) };
    const twin = runFor({ pieces: { motor, battery: b.battery }, wires: [] }, 0.01);
    expect(limits(twin)).toContain("neither its current nor whether a load slows or stalls it is worked out");
  });

  it("refuses an efficiency above 1", () => {
    expect(() => b.twin(withServo(heavy, turning(drives("servo", 1, b.is(80, "1")))))).toThrow(
      "The efficiency at shoulder is 80, and it must be more than 0 and at most 1.",
    );
  });
});

describe("records that cannot work", () => {
  it("a board without a ground pin is named, and so is the servo that stays off", () => {
    const uno = { ...b.uno, pins: b.uno.pins.filter((p) => p.role !== "ground"), joined_pins: [] };
    const twin = runFor({ pieces: { uno, servo: b.servo }, wires: servoWires.slice(0, 2), hex: b.armHex }, 0.1);
    const texts = twin.frame().problems.map((p) => p.text);
    expect(texts).toContainEqual(expect.stringContaining("The record of uno has no ground pin"));
    expect(texts).toContainEqual(expect.stringContaining("servo GROUND is not joined to the ground of any supply"));
  });

  it("a driver whose outputs are not marked is a wiring problem, and the run goes on", () => {
    const pins = b.driver.pins.map((p) => (p.id === "out_1" ? { ...p, role: "passive" as const } : p));
    // It has power and a signal, so it would set its outputs.
    const wires = [
      "uno.d7 driver.in_1",
      "driver.in_2 uno.gnd-2",
      "uno.d6 driver.enable",
      "uno.5v driver.power",
      "uno.gnd-1 driver.ground",
      "battery.plus driver.motor_power",
    ];
    const pieces = { uno: b.uno, battery: b.battery, driver: { ...b.driver, pins } };
    const twin = runFor(
      { pieces, wires: [...wires, "battery.minus uno.gnd-1"], hex: b.setPins({ ddrd: 0xc0, portd: 0xc0 }) },
      0.1,
    );
    expect(twin.frame().problems.map((p) => p.text)).toContainEqual(
      expect.stringContaining(`sets "out_1", and the record of driver does not mark it as an output`),
    );
  });
});

describe("thousands of pieces in a row", () => {
  const LONG = 5000;
  it("wired one after another", () => {
    const pieces: Record<string, Part> = { one: b.battery, two: b.battery };
    for (let n = 0; n < LONG; n++) pieces[`r${n}`] = b.resistor(10);
    const wires = ["one.plus r0.a", `r${LONG - 1}.b two.plus`];
    for (let n = 1; n < LONG; n++) wires.push(`r${n - 1}.b r${n}.a`);
    const wiring = readWiring(b.plan({ pieces, wires }).project, undefined);
    // Nothing flows between the two batteries, so each keeps its own ground.
    expect(wiring.ground("one")).toEqual({ instance_id: "one", pin_id: "minus" });
    expect(wiring.ground("two")).toEqual({ instance_id: "two", pin_id: "minus" });
  });

  it("fixed one onto another", () => {
    const pieces: Record<string, Part> = { p0: b.plain("p") };
    const joints: Joint[] = [];
    for (let n = 1; n <= LONG; n++) {
      pieces[`p${n}`] = b.plain("p");
      const more = n === 1 ? {} : { moves: { motion: "fixed" as const } };
      joints.push(b.turns(`j${n}`, `p${n - 1}`, `p${n}`, [0, 0, 0], more));
    }
    const { project } = b.plan({ pieces, joints, at: { [`p${LONG}`]: [10, 0, 0] } });
    const mechanism = new Mechanism(project, [{ joint_id: "j1", position: 90 }], new Set());
    const at = mechanism.pose(`p${LONG}`)?.at;
    expect(at?.[0]).toBeCloseTo(0, 9);
    expect(at?.[1]).toBeCloseTo(10, 9);
  });
});

describe("over a grid of loads, efficiencies and frictions, against a separate calculation", () => {
  const TARGET = 135;
  const PER_DEGREE = Math.PI / 180;
  const LOADS = [0.2, 0.5, 0.65, 0.8, 0.95, 1.05, 1.3, 2.5];
  const EFFICIENCIES = [0.3, 0.4, 0.55, 0.7, 0.9, 1];
  const FRICTIONS = [0, 0.1, 0.3, 0.6];

  /** Runs only the servo and its load, and notes every step. Shares are of its strength. */
  function drive(joint: Joint, arm: Part, up: Vector) {
    const { project } = b.plan({
      pieces: { base: b.plain("base"), servo: b.servo, arm },
      joints: [joint],
      at: { base: [0, 0, 0], arm: [0, 0, 0] },
    });
    const mechanism = new Mechanism(project, [], new Set());
    const loads = new Loads(project, mechanism, {}, up, new Set());
    const servo = pulsed(b.servo);
    const { motor } = servo.run;
    if (!motor) throw new Error("A servo has no motor.");
    const steps: { position: number; speed: number; effort: Effort }[] = [];
    let still = 0;
    for (let n = 0; n < 30_000 && still < 400 && motor.position < 1000; n++) {
      if (n % 20 === 0) servo.pulse(544 + (n < 100 ? 0 : (TARGET / 180) * 1856));
      motor.put(motor.aim(0.001, loads.on("servo")));
      mechanism.move(joint.id, motor.position);
      if (!motor.effort) throw new Error("Nobody knows the load.");
      const { speed = 0 } = servo.see();
      steps.push({ position: motor.position, speed, effort: motor.effort });
      still = n > 100 && speed === 0 ? still + 1 : 0;
    }
    return steps;
  }
  const flagged = ({ effort }: { effort: Effort }) =>
    effort.stalled || effort.runs_away === true || effort.gears_hold === true;
  /** Far enough from the limit that rounding does not decide. */
  const clear = (...shares: number[]) => shares.every((share) => Math.abs(share - 1) > 0.01);

  it.each([
    ["up", 1],
    ["down", -1],
  ])("a rack that goes %s", (_, way) => {
    const wrong: string[] = [];
    let checked = 0;
    for (const load of LOADS) {
      for (const efficiency of EFFICIENCIES) {
        for (const rubs of FRICTIONS) {
          const strength = 150 * PER_DEGREE;
          const joint = lifting(drives("servo", 1, b.is(efficiency, "1")));
          if (joint.moves.motion !== "slides") throw new Error("It must slide.");
          joint.moves.friction = b.is(rubs * strength, "N");
          joint.moves.to_start = b.is(rubs * strength, "N");
          const steps = drive(joint, armOf((load * strength) / G, [0, 0, 0]), [0, 0, way]);
          const against = (load + rubs) / efficiency;
          const back = load * efficiency - rubs / efficiency;
          if (!clear(against, back, -back, load - rubs)) continue;
          checked++;
          const last = steps.at(-1);
          // Down, a load that it cannot hold back falls past the target.
          const arrives = way > 0 ? against < 1 : back < 1 && -back < 1;
          const trouble = way > 0 ? against > 1 : back > 1 || -back > 1 || load - rubs > 1;
          const what = `${load} ${efficiency} ${rubs}`;
          if (Math.abs((last?.position ?? 0) - TARGET) < 0.5 !== arrives)
            wrong.push(`${what} ends at ${last?.position}`);
          if (steps.some(flagged) !== trouble)
            wrong.push(`${what} says ${JSON.stringify(steps.find(flagged)?.effort)}`);
          if (last?.effort.stalled !== (way > 0 ? against > 1 : back > 1 || -back > 1))
            wrong.push(`${what} ends wrong`);
        }
      }
    }
    expect(wrong).toEqual([]);
    expect(checked).toBeGreaterThan(150);
  });

  it.each([
    ["level, and goes up", 0],
    ["level, and goes down", 180],
    ["upright", 90],
    ["hanging", -90],
  ])("an arm that starts %s", (_, starts) => {
    const wrong: string[] = [];
    for (const load of LOADS) {
      for (const efficiency of EFFICIENCIES) {
        for (const rubs of FRICTIONS) {
          const friction = b.is(rubs * 150, "N*mm");
          const joint = turning(drives("servo", 1, b.is(efficiency, "1")), { friction, to_start: friction });
          const from = starts * PER_DEGREE;
          const steps = drive(joint, armOf(load * HOLDS, [100 * Math.cos(from), 100 * Math.sin(from), 0]), [0, 1, 0]);
          const what = `${load} ${efficiency} ${rubs}`;
          const weighs = (at: number) => load * Math.cos((at + starts) * PER_DEGREE);
          const last = steps.at(-1);
          if (!last) throw new Error("Nothing ran.");
          const holds = Math.abs(weighs(last.position)) * efficiency - rubs / efficiency;
          const arrived = Math.abs(last.position - TARGET) < 0.5;
          if (clear(holds) && last.effort.stalled !== (!arrived || holds > 1)) {
            wrong.push(`${what} ends at ${last.position}: ${JSON.stringify(last.effort)}`);
          }
          // At rest it only holds, and does not want to lift again.
          if (arrived && Math.abs(last.effort.needs / 150 - Math.max(0, holds)) > 1e-6)
            wrong.push(`${what} holds too hard`);
          if ((load + rubs) / efficiency < 0.99 && (!arrived || steps.some(flagged)))
            wrong.push(`${what} is no trouble`);
          // Wherever its own weight carries it down harder than it can hold, it says so at that moment.
          for (const [n, step] of steps.entries()) {
            // For an instant it passes its target.
            const before = steps[n - 1]?.position ?? 0;
            if (Math.abs(before - TARGET) < 0.6) continue;
            const at = weighs(before);
            const back = -at * Math.sign(step.speed) * efficiency - rubs / efficiency;
            if (step.speed > 0 && back > 1.001 && !flagged(step)) {
              wrong.push(`${what} says nothing at ${step.position}`);
              break;
            }
          }
        }
      }
    }
    expect(wrong).toEqual([]);
  });
});
