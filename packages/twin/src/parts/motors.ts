// Things that move a joint, and the driver that a plain motor needs.
import type { Actuator, Rating } from "@openform/contracts";
import { type Load, NO_LOAD, nextSpeed, PER_DEGREE, towards } from "../load.ts";
import { inVolts, known, range } from "../values.ts";
import type { DriverOutput, Effort, PartModel, Surroundings } from "./model.ts";

/** A maker often gives figures for 4.8 V only, and an Uno gives 5 V. This is how far a figure is stretched. */
const NEAR = 0.1;
/** Steps of a millisecond that a plain motor's figures are averaged over. They cover ten cycles of analogWrite. */
const WINDOW = 20;

type Figure = "free_speed" | "stall_strength" | "free_amps" | "stall_amps" | "idle_amps";

/**
 * One of the maker's figures at this voltage. Between two of the maker's
 * voltages it takes the line between them. Close to one of them it takes that
 * one's figure. Anywhere else it is not known.
 */
export function figureAt(ratings: readonly Rating[], name: Figure, volts: number): number | undefined {
  const figures = ratings
    .flatMap((rating) => {
      const at = known(rating.volts);
      const value = known(rating[name]);
      return at === undefined || value === undefined ? [] : [{ at, value }];
    })
    .sort((a, b) => a.at - b.at);
  const above = figures.find((f) => f.at >= volts);
  const below = figures.findLast((f) => f.at <= volts);
  if (above && below) {
    if (above.at === below.at) return above.value;
    return below.value + ((above.value - below.value) * (volts - below.at)) / (above.at - below.at);
  }
  const nearest = above ?? below;
  return nearest && Math.abs(nearest.at - volts) <= NEAR * nearest.at ? nearest.value : undefined;
}

/** What turns the maker's units into those of a load, and what its own moving parts add to one. */
function ownParts(around: Surroundings) {
  const { actuator } = around.part;
  const perUnit = actuator?.moves === "slides" ? 1 : PER_DEGREE;
  const inertia = known(actuator?.inertia);
  if (inertia === undefined) {
    around.unsure(
      `The inertia inside ${around.name} is not known, so it reaches its speed here sooner than a real one.`,
    );
  }
  return { perUnit, inertia: ((inertia ?? 0) * perUnit * perUnit) / 1000 };
}

/** The resistance of a plain motor's winding: what limits its current when it is stuck. */
export function windingOhms(actuator: Actuator | undefined): number | undefined {
  if (actuator?.control.control !== "voltage") return undefined;
  const first = actuator.ratings.find((r) => known(r.volts) && known(r.free_speed));
  const [volts, stuck] = [known(first?.volts), known(first?.stall_amps)];
  return volts && stuck ? volts / stuck : undefined;
}

/** From this share of its strength on, a motor that hardly moves is stalled. It only creeps to where its load balances it. */
const FULL = 0.999;
/** Below this share of its free speed, it hardly moves. */
const CREEPS = 0.001;

/** From here on, a load is as much as a motor gives. The difference is only what rounding does. */
const ALL = 1 - 1e-9;

/**
 * How far from its target a servo rests, as a length of its pulse, when its
 * record gives no dead band. An Uno's own pulses differ by up to 1.2 µs from one
 * to the next, and a servo that followed those would keep correcting itself.
 */
const REST = 5e-6;
/** A dead band below this counts as this, for the same reason. Both figures are openform's own. */
const LEAST_REST = 2e-6;

/** What a motor needs to go on this way, or to hold its load when it wants to go nowhere. In the unit of a load. */
function needsFor(load: Load, way: number) {
  const { hold, toStart, friction, heavier } = load;
  const holding = towards(hold, heavier.holding);
  // To hold a load, or to let it down slowly, friction helps. To go on against it, it does not.
  const holds = Math.abs(hold) - towards(-hold, way === 0 ? toStart : friction);
  const goes = way === 0 ? 0 : hold * way + towards(way, toStart);
  /** Whether its work is to hold a load back that goes the same way. */
  const lowers = way !== 0 && hold * way < 0 && holds > goes;
  const needs = way === 0 || lowers ? holds : goes;
  const more = way === 0 || lowers ? holding : towards(way, heavier.moving);
  return { needs: Math.max(0, needs), most: more > 0 ? Math.max(0, needs + more) : undefined, lowers };
}

/** At and above which voltage an input counts as high: the lowest that its record accepts. */
const highFrom = (around: Surroundings, pin: string) => range(around.part.pins.find((p) => p.id === pin)?.volts)?.low;

/** Reads an input of a part. Undefined when nobody can say, and then a problem says why. */
function reader(around: Surroundings, pin: string) {
  const from = highFrom(around, pin);
  if (from === undefined) {
    around.problem(
      "unknown_value",
      `The record of ${around.name} does not say from which voltage ${around.pinName(pin)} counts as high, so its signal cannot be read. Give that pin's voltage a range.`,
      [pin],
    );
  }
  return () => {
    const { volts } = around.volts(pin);
    return from === undefined || volts === undefined ? undefined : volts >= from;
  };
}

const pulseControl = (actuator: Actuator | undefined) =>
  actuator?.control.control === "pulse" ? actuator.control : undefined;

export const servo: PartModel = {
  name: "servo",
  pins: ["signal", "power", "ground"],
  settings: {},
  currents:
    "From its maker's figures: its free current while it moves, its idle current while it rests, and from there up to its stall current in proportion to its strength in use.",
  leavesOut: [
    "Overshoot, and play in its gears. It stops exactly where its pulse tells it to.",
    "A load that pushes it backwards. A servo that is too weak stays where it came to a stop, also when it lets go.",
    "The short peaks of current when it starts and stops.",
  ],
  start(around) {
    const control = pulseControl(around.part.actuator);
    const figure = (name: "shortest" | "longest" | "position_at_shortest" | "position_at_longest") =>
      known(control?.[name]);
    const shortest = figure("shortest");
    const longest = figure("longest");
    const from = figure("position_at_shortest");
    const to = figure("position_at_longest");
    const accepted = [known(control?.shortest_accepted), known(control?.longest_accepted)] as const;
    const gap = known(control?.longest_gap);
    const deadBand = known(control?.dead_band);
    const isHigh = reader(around, "signal");
    if (shortest === undefined || longest === undefined || from === undefined || to === undefined) {
      around.problem(
        "unknown_value",
        `The record of ${around.name} does not say which pulse stands for which position, so it cannot follow its signal.`,
        ["signal"],
      );
    }
    const degreesOrMm = around.part.actuator?.moves === "slides" ? "mm" : "degrees";
    /** Within this of its target it does not start to move again. */
    const restsWithin = deadBand === undefined ? REST : Math.max(LEAST_REST, deadBand);
    const band =
      shortest === undefined || longest === undefined || from === undefined || to === undefined
        ? 0
        : (restsWithin * Math.abs(to - from)) / (longest - shortest);
    const restsAt = `rests within ${Number((restsWithin * 1e6).toPrecision(3))} µs of its target, which is ${Number(band.toPrecision(2))} ${degreesOrMm}`;
    if (deadBand !== undefined && deadBand < LEAST_REST) {
      around.unsure(
        `The record of ${around.name} gives a dead band of ${Number((deadBand * 1e6).toPrecision(3))} µs. In the twin it ${restsAt}, because the pulses of a board differ a little from one to the next. That is a figure of openform, not of the maker.`,
      );
    }
    const missing = [
      [accepted[0], "the shortest pulse it accepts", "a shorter one is followed too"],
      [accepted[1], "the longest pulse it accepts", "a longer one is followed too"],
      [gap, "how long it waits for a pulse", "nobody can say when it lets go"],
      [
        deadBand,
        "its dead band",
        `it follows the smallest change and ${restsAt}. That is a figure of openform, not of the maker`,
      ],
    ] as const;
    for (const [value, what, so] of missing) {
      if (value === undefined) around.unsure(`The record of ${around.name} does not give ${what}. In the twin, ${so}.`);
    }
    let position = 0;
    let target: number | undefined;
    let pulse: number | undefined;
    /** The pulse that set the target, for the dead band. */
    let followed: number | undefined;
    let rose: number | undefined;
    let last: number | undefined;
    let high = false;
    let speed = 0;
    let effort: Effort | undefined;
    /** What it draws when it moves freely, rests, and is stuck, at the voltage of now. */
    let amps: number | undefined;
    let aimed = 0;
    let stuckAmps: number | undefined;
    let sureLoad = true;
    const own = ownParts(around);
    const ratings = around.part.actuator?.ratings ?? [];
    if (ratings.every((r) => known(r.stall_strength) === undefined)) {
      around.unsure(
        `The record of ${around.name} gives no stall strength, so whether a load slows or stalls it is not checked.`,
      );
    }
    if (ratings.every((r) => known(r.free_amps) === undefined || known(r.stall_amps) === undefined)) {
      around.unsure(`How much current ${around.name} takes is not known.`);
    } else if (ratings.every((r) => known(r.idle_amps) === undefined)) {
      around.unsure(`How much current ${around.name} takes while it rests is not known.`);
    }
    const rest = () => {
      speed = 0;
      sureLoad = true;
      const supply = around.volts("power").volts;
      amps = around.powered === true && supply !== undefined ? figureAt(ratings, "idle_amps", supply) : undefined;
      if (around.powered === false) amps = 0;
      return position;
    };
    let speedProblem: string | undefined;

    const follow = (length: number) => {
      if (accepted[0] !== undefined && length < accepted[0]) return;
      if (accepted[1] !== undefined && length > accepted[1]) return;
      pulse = length;
      last = around.seconds;
      if (shortest === undefined || longest === undefined || from === undefined || to === undefined) return;
      // The time from one edge to the next is a difference of two large numbers, hence the billionth of a second.
      if (followed !== undefined && deadBand !== undefined && Math.abs(length - followed) < deadBand - 1e-9) return;
      followed = length;
      const share = Math.min(1, Math.max(0, (length - shortest) / (longest - shortest)));
      target = from + share * (to - from);
    };
    return {
      changed() {
        const now = around.powered && isHigh() === true;
        if (now === high) return;
        high = now;
        if (high) rose = around.seconds;
        else if (rose !== undefined) follow(around.seconds - rose);
      },
      motor: {
        get position() {
          return position;
        },
        get effort() {
          return effort;
        },
        aim(seconds, load) {
          effort = undefined;
          stuckAmps = undefined;
          if (target === undefined) return rest();
          if (last !== undefined && gap !== undefined && around.seconds - last > gap) return rest();
          const supply = around.volts("power").volts;
          // With no power it stays where it is.
          if (supply === 0) return rest();
          const free = supply === undefined ? undefined : figureAt(ratings, "free_speed", supply);
          if (supply === undefined || free === undefined) {
            speedProblem = around.problem(
              "unknown_value",
              `The record of ${around.name} gives no speed for a supply of ${supply === undefined ? "unknown voltage" : inVolts(supply)}, so the twin leaves it where it is.`,
              ["power"],
            );
            rest();
            amps = undefined;
            return position;
          }
          around.solved(speedProblem);
          const off = target - position;
          const near = Math.abs(off) < Math.max(1e-9, band * (1 - 1e-6));
          // Once it rests there, it only holds.
          const left = Math.abs(off) < 1e-9 || (near && speed === 0) ? 0 : off;
          const way = Math.sign(left);
          const wanted = left / seconds;
          const strength = figureAt(ratings, "stall_strength", supply);
          if (strength === undefined && ratings.some((r) => known(r.stall_strength) !== undefined)) {
            around.unsure(
              `The record of ${around.name} gives no stall strength for ${inVolts(supply)}, so whether a load slows or stalls it is not checked.`,
            );
          }
          let share: number | undefined;
          sureLoad = load !== undefined && (strength !== undefined || load === NO_LOAD);
          if (strength === undefined || strength === 0 || free === 0 || !load) {
            speed = Math.min(free, Math.max(-free, wanted));
          } else {
            const push = strength * own.perUnit;
            const all = { ...load, inertia: load.inertia + (load.inertiaKnown ? own.inertia : 0) };
            const next = (by: number) => nextSpeed({ speed, seconds, push: by, drag: push / free, load: all });
            const [least, most] = [next(-push), next(push)];
            // It brakes in time, with what strength the load leaves it.
            const brake = push + towards(way, load.friction) + load.hold * way;
            const step = all.inertia > 0 ? (Math.max(0, brake) * seconds) / all.inertia : Number.POSITIVE_INFINITY;
            const distance = Math.abs(left);
            const inTime =
              step === Number.POSITIVE_INFINITY
                ? Math.abs(wanted)
                : (Math.sqrt(step * step + (8 * step * distance) / seconds) - step) / 2;
            const before = speed;
            speed = Math.min(most, Math.max(least, way * Math.min(Math.abs(wanted), inTime)));
            // Never backwards from a standstill, however heavy the load.
            if (before * way >= 0 && speed * way <= 0) speed = 0;
            // Around its target it holds, also in the step in which it goes a hair too far and comes back.
            const doing = near ? 0 : way;
            const { needs, most: needsMost, lowers } = needsFor(load, doing);
            const rubs = speed === 0 ? 0 : Math.sign(speed) * towards(speed, load.friction);
            const used = (all.inertia * (speed - before)) / seconds + load.hold + rubs;
            const creeps = speed * way <= CREEPS * free;
            const runsAway = lowers && needs >= push * ALL;
            const stalled = doing === 0 ? needs >= push * ALL : creeps && !lowers && needs >= FULL * push;
            const bare = speed === 0 ? load.bare.still : load.bare.moving;
            const gearsHold = load.hold * doing <= 0 && !stalled && !runsAway && bare >= push * ALL;
            share =
              stalled || runsAway
                ? 1
                : Math.min(1, speed === 0 ? needsFor(load, 0).needs / push : Math.abs(used) / push);
            effort = {
              needs: needs / own.perUnit,
              gives: strength,
              sure: load.sure && !gearsHold,
              stalled,
              ...(needsMost !== undefined && { needs_most: needsMost / own.perUnit }),
              ...(gearsHold && { gears_hold: true as const }),
              ...(runsAway && { runs_away: true as const }),
            };
          }
          const [none, stuck, idle] = (["free_amps", "stall_amps", "idle_amps"] as const).map((name) =>
            figureAt(ratings, name, supply),
          );
          stuckAmps = stuck;
          const from = speed === 0 && share !== 1 ? idle : none;
          amps =
            share === undefined || from === undefined || none === undefined || stuck === undefined
              ? undefined
              : Math.min(stuck, from + (stuck - none) * share);
          aimed = position + speed * seconds;
          return aimed;
        },
        put(where) {
          position = where;
          if (Math.abs(where - aimed) < 1e-9 || target === undefined || speed === 0) return;
          // Something is in the way, and it pushes against that as hard as it can.
          speed = 0;
          amps = stuckAmps;
        },
      },
      read() {
        let signal: "none" | "present" | "lost" | "unknown" = "none";
        if (last !== undefined) {
          const quiet = around.seconds - last;
          // Most servos get a pulse every 20 ms. Without a figure, only a fresh pulse is sure to count.
          if (gap !== undefined) signal = quiet > gap ? "lost" : "present";
          else signal = quiet <= 0.025 ? "present" : "unknown";
        }
        return {
          kind: "servo",
          position,
          signal,
          ...(sureLoad && { speed }),
          ...(amps !== undefined && { amps }),
          ...(effort && { effort }),
          ...(target !== undefined && { target }),
          ...(pulse !== undefined && { pulse_seconds: pulse }),
        };
      },
    };
  },
};

export const motor: PartModel = {
  name: "dc-motor",
  pins: ["a", "b"],
  settings: {},
  currents:
    "The voltage across it, less what it makes itself while it turns, divided by the resistance of its winding. Both come from its maker's stall and free figures.",
  leavesOut: [
    "The winding's inductance. When its driver lets go, its current stops at once, so a chopped enable pin turns it faster here than a real one.",
    "Heat, which makes a real motor weaker.",
  ],
  start(around) {
    // One full set of figures says everything about a simple DC motor.
    const ratings = around.part.actuator?.ratings ?? [];
    const rated = ratings.flatMap((rating) => {
      const [at, speed] = [known(rating.volts), known(rating.free_speed)];
      return at && speed ? [{ at, speed, rating }] : [];
    });
    const [first] = rated;
    /** Above this, the maker's figures say nothing. */
    const most = Math.max(...rated.map((r) => r.at)) * (1 + NEAR);
    const stuck = known(first?.rating.stall_amps);
    const free = known(first?.rating.free_amps);
    const strength = known(first?.rating.stall_strength);
    const own = ownParts(around);
    if (!first) {
      around.problem(
        "unknown_value",
        `The record of ${around.name} gives no speed, so the twin cannot say how it turns.`,
        ["a", "b"],
      );
    }
    if (!stuck)
      around.unsure(
        `The stall current of ${around.name} is not known, so neither its current nor whether a load slows or stalls it is worked out.`,
      );
    if (free === undefined) {
      around.unsure(`The free current of ${around.name} is not known, so the twin leaves out what rubs inside it.`);
    }
    if (!strength) {
      around.unsure(
        `The record of ${around.name} gives no stall strength, so whether a load slows or stalls it is not checked.`,
      );
    }
    const ohms = windingOhms(around.part.actuator);
    /** Volts that it makes for each degree or mm a second. */
    const backPerSpeed = first ? (first.at - (free ?? 0) * (ohms ?? 0)) / first.speed : 0;
    /** Its push for each ampere, in the unit of a load. Without a strength, any unit will do, as nothing is compared. */
    const pushPerAmp = strength && stuck ? (strength * own.perUnit) / (stuck - (free ?? 0)) : 1;
    const winding =
      ohms === undefined
        ? undefined
        : around.add({ kind: "winding", a: around.net("a"), b: around.net("b"), ohms, back: 0 });

    let position = 0;
    let speed = 0;
    let volts: number | undefined = 0;
    let amps: number | undefined = 0;
    let since = 0;
    /** Since the last step: volts × seconds, amperes × seconds, and the seconds in which current could flow. */
    let sum = { volts: 0, amps: 0, flowed: 0 };
    let closed = false;
    let sureLoad = true;
    let recent: { seconds: number; volts: number; amps: number; moved: number }[] = [];
    let pushes: { seconds: number; push: number; drag: number }[] = [];
    let unknown = false;
    let effort: Effort | undefined;
    let aimed = 0;
    let across: string | undefined;
    let weak: string | undefined;
    let tooHigh: string | undefined;
    const settle = () => {
      const length = around.seconds - since;
      since = around.seconds;
      if (length <= 0) return;
      if (volts === undefined || amps === undefined) unknown = true;
      else {
        sum.volts += volts * length;
        sum.amps += amps * length;
        if (closed) sum.flowed += length;
      }
    };
    return {
      changed() {
        settle();
        const a = around.volts("a");
        const b = around.volts("b");
        const sure = a.volts !== undefined && b.volts !== undefined;
        if (sure) volts = (a.volts ?? 0) - (b.volts ?? 0);
        else volts = a.state === "floating" || b.state === "floating" ? 0 : undefined;
        amps = winding ? around.amps(winding) : 0;
        // At its free speed, a motor without friction takes no current either, and is still driven.
        closed = winding !== undefined && around.closed(winding);
        // With one side loose, only the voltage that it makes itself is left.
        if (winding && !closed && volts !== undefined) volts = 0;
        else if (winding && !sure && amps !== undefined) volts = amps * winding.ohms + winding.back;
        if (volts === undefined) {
          across = around.problem(
            "unknown_value",
            `The voltage across ${around.name} is not known, so the twin leaves it where it is.`,
            ["a", "b"],
          );
        } else around.solved(across);
        if (volts && !winding && !(around.held("a") && around.held("b"))) {
          weak = around.problem(
            "unknown_value",
            `The current of ${around.name} goes through a resistance, and its record does not say how much it takes. How it turns is not known, so the twin leaves it where it is.`,
            ["a", "b"],
          );
          volts = undefined;
        } else around.solved(weak);
        if (volts && first && Math.abs(volts) > most) {
          tooHigh = around.problem(
            "wrong_voltage",
            `${around.name} gets ${inVolts(Math.abs(volts))}, and its record has figures up to ${inVolts(most / (1 + NEAR))} only. This can break it. How it turns is not known, so the twin leaves it where it is.`,
            ["a", "b"],
          );
          volts = undefined;
        } else around.solved(tooHigh);
      },
      motor: {
        get position() {
          return position;
        },
        get effort() {
          return effort;
        },
        aim(seconds, known_) {
          settle();
          const load = strength ? (known_ ?? NO_LOAD) : NO_LOAD;
          sureLoad = known_ !== undefined && ((strength !== undefined && winding !== undefined) || known_ === NO_LOAD);
          effort = undefined;
          if (unknown || !first) {
            speed = 0;
            pushes = [];
          } else if (!winding || ohms === undefined) speed = ((sum.volts / seconds) * first.speed) / first.at;
          else {
            // While its circuit is closed, turning faster makes it smaller.
            const slope = (pushPerAmp * backPerSpeed) / ohms;
            const latest = {
              seconds,
              /** The push that it would have at standstill, over the time. */
              push: sum.amps * pushPerAmp + slope * sum.flowed * speed,
              drag: slope * sum.flowed,
            };
            pushes = [...pushes, latest].slice(-WINDOW);
            const total = (list: typeof pushes) =>
              list.reduce((a, b) => ({ seconds: a.seconds + b.seconds, push: a.push + b.push, drag: a.drag + b.drag }));
            const lately = total(pushes);
            const rubs = (free ?? 0) * pushPerAmp;
            const inertia = strength && load.inertiaKnown ? load.inertia + own.inertia : 0;
            // Without any inertia, single steps of analogWrite would start and stop it.
            const now = inertia > 0 ? latest : lately;
            speed = nextSpeed({
              speed,
              seconds,
              push: now.push / now.seconds,
              drag: now.drag / now.seconds,
              load: {
                ...load,
                inertia,
                friction: [load.friction[0] + rubs, load.friction[1] + rubs],
                toStart: [load.toStart[0] + rubs, load.toStart[1] + rubs],
              },
            });
            const push = lately.push / lately.seconds;
            if (strength && known_ && Math.abs(push) > 1e-9) {
              const way = Math.sign(push);
              const { needs, most: needsMost, lowers } = needsFor(load, way);
              // A load that goes the same way turns it faster, until its own voltage holds it back. Its strength is the limit.
              const gives = lowers ? strength * own.perUnit : Math.max(0, Math.abs(push) - rubs);
              const moved = recent.reduce((sum_, r) => sum_ + r.moved, 0) + speed * seconds;
              const bare = speed === 0 ? load.bare.still : load.bare.moving;
              effort = {
                needs: needs / own.perUnit,
                gives: gives / own.perUnit,
                sure: load.sure,
                stalled: !lowers && needs >= FULL * gives && (moved * way) / lately.seconds <= CREEPS * first.speed,
                ...(needsMost !== undefined && { needs_most: needsMost / own.perUnit }),
                ...(lowers && needs >= gives * ALL && { runs_away: true as const }),
                ...(lowers && needs < gives * ALL && bare >= gives * ALL && { gears_hold: true as const, sure: false }),
              };
            }
          }
          recent.push({
            seconds,
            volts: unknown ? Number.NaN : sum.volts,
            amps: unknown || !winding ? Number.NaN : sum.amps,
            moved: speed * seconds,
          });
          recent = recent.slice(-WINDOW);
          sum = { volts: 0, amps: 0, flowed: 0 };
          unknown = false;
          aimed = position + speed * seconds;
          return aimed;
        },
        put(where) {
          position = where;
          if (Math.abs(where - aimed) >= 1e-9) speed = 0;
          const back = speed * backPerSpeed;
          if (!winding || Math.abs(winding.back - back) < 1e-6) return;
          around.change(() => {
            winding.back = back;
          });
        },
      },
      read() {
        const seconds = recent.reduce((total, r) => total + r.seconds, 0);
        const average = (of: (r: (typeof recent)[number]) => number) =>
          seconds > 0 ? recent.reduce((total, r) => total + of(r), 0) / seconds : 0;
        const [v, a] = [average((r) => r.volts), average((r) => r.amps)];
        return {
          kind: "motor",
          position,
          ...(!Number.isNaN(v) && { volts: v }),
          ...(!Number.isNaN(v) && first && sureLoad && { speed: average((r) => r.moved) }),
          ...(winding && sureLoad && !Number.isNaN(a) && { amps: a }),
          ...(effort && { effort }),
        };
      },
    };
  },
};

/** An L298 with so many of its two channels wired out, as its datasheet's table of inputs and outputs has it. */
const l298 = (name: string, channels: { pins: [string, string, string]; out: [string, string] }[]): PartModel => ({
  name,
  pins: [...channels.flatMap((c) => [...c.pins, ...c.out]), "motor_power", "power", "ground"],
  outputs: channels.flatMap((c) => c.out),
  settings: { voltage_drop: "What the motor gets less than the supply, in V, for both sides together" },
  units: { voltage_drop: "V" },
  currents:
    "What its outputs give comes from its motor supply. The wiring check adds the most its record says it takes.",
  leavesOut: [
    "The drop is the same at every current.",
    "The time it takes to switch, and heat.",
    "The current that a motor pushes back when its driver lets go.",
  ],
  start(around) {
    const setting = around.part.settings.voltage_drop;
    const drop = setting?.kind === "measured" ? known(setting.value) : undefined;
    if (drop === undefined) {
      around.problem(
        "unknown_value",
        `The voltage that ${around.name} takes off is not known, so the speed of its motor is not either.`,
        channels.flatMap((c) => c.out),
      );
    }
    const each = channels.map(({ pins: [in1, in2, enable], out }) => {
      const first = reader(around, in1);
      const second = reader(around, in2);
      const enabled = reader(around, enable);
      let output: DriverOutput = "off";
      return {
        changed() {
          const one = first();
          const two = second();
          let next: DriverOutput = "off";
          // On an unknown supply it may work or not, so nobody knows what the motor gets.
          if (around.powered === "unknown") next = "unknown";
          else if (around.powered && enabled() === true) {
            if (one === undefined || two === undefined) next = "off";
            else if (one === two) next = "stopped";
            else next = one ? "forward" : "backward";
          }
          if (next === output) return;
          output = next;
          if (output === "unknown") {
            for (const pin of out) around.hold(pin, Number.NaN);
            return;
          }
          const top = Math.max(0, (around.volts("motor_power").volts ?? Number.NaN) - (drop ?? Number.NaN));
          around.hold(out[0], output === "off" ? undefined : output === "forward" ? top : 0);
          around.hold(out[1], output === "off" ? undefined : output === "backward" ? top : 0);
        },
        get output() {
          return output;
        },
      };
    });
    return {
      changed() {
        for (const channel of each) channel.changed();
      },
      read() {
        const [a, b] = each.map((c) => c.output);
        return { kind: "driver", output: a ?? "off", ...(b && { second: b }) };
      },
    };
  },
});

export const driver = l298("motor-driver", [{ pins: ["in_1", "in_2", "enable"], out: ["out_1", "out_2"] }]);
export const dualDriver = l298("motor-driver-2", [
  { pins: ["in_1", "in_2", "enable_a"], out: ["out_1", "out_2"] },
  { pins: ["in_3", "in_4", "enable_b"], out: ["out_3", "out_4"] },
]);
