// Things that move a joint, and the driver that a plain motor needs.
import type { Actuator, Rating } from "@openform/contracts";
import { inVolts, known, range } from "../values.ts";
import type { PartModel, Surroundings } from "./model.ts";

/** A maker often gives figures for 4.8 V only, and an Uno gives 5 V. This is how far a figure is stretched. */
const NEAR = 0.1;

/**
 * How fast it turns with no load at this voltage. Between two of the maker's
 * voltages it takes the line between them. Close to one of them it takes that
 * one's figure. Anywhere else it is not known.
 */
export function freeSpeed(ratings: readonly Rating[], volts: number): number | undefined {
  const figures = ratings
    .flatMap((rating) => {
      const at = known(rating.volts);
      const speed = known(rating.free_speed);
      return at === undefined || speed === undefined ? [] : [{ at, speed }];
    })
    .sort((a, b) => a.at - b.at);
  const above = figures.find((f) => f.at >= volts);
  const below = figures.findLast((f) => f.at <= volts);
  if (above && below) {
    if (above.at === below.at) return above.speed;
    return below.speed + ((above.speed - below.speed) * (volts - below.at)) / (above.at - below.at);
  }
  const nearest = above ?? below;
  return nearest && Math.abs(nearest.at - volts) <= NEAR * nearest.at ? nearest.speed : undefined;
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
  currents: "Not worked out yet. The wiring check compares its stall current with what its supply can give.",
  leavesOut: [
    "Load: it moves as fast as its maker says it does with nothing attached, and it never stalls.",
    "The time it takes to speed up and slow down, overshoot, and play in its gears.",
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
    const missing = [
      [accepted[0], "the shortest pulse it accepts", "a shorter one is followed too"],
      [accepted[1], "the longest pulse it accepts", "a longer one is followed too"],
      [gap, "how long it waits for a pulse", "nobody can say when it lets go"],
      [deadBand, "its dead band", "it follows the smallest change"],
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
        aim(seconds) {
          if (target === undefined) return position;
          if (last !== undefined && gap !== undefined && around.seconds - last > gap) return position;
          const supply = around.volts("power").volts;
          const speed = supply === undefined ? undefined : freeSpeed(around.part.actuator?.ratings ?? [], supply);
          if (speed === undefined) {
            speedProblem = around.problem(
              "unknown_value",
              `The record of ${around.name} gives no speed for a supply of ${supply === undefined ? "unknown voltage" : inVolts(supply)}, so the twin leaves it where it is.`,
              ["power"],
            );
            return position;
          }
          around.solved(speedProblem);
          const reach = speed * seconds;
          return position + Math.min(reach, Math.max(-reach, target - position));
        },
        put(where) {
          position = where;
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
  currents: "Not worked out yet. The wiring check compares its stall current with what drives it.",
  leavesOut: [
    "Load: it turns as fast as it does with nothing attached, and it never stalls.",
    "The time it takes to speed up and slow down. When its driver lets go, it stops at once.",
  ],
  start(around) {
    // With no load, the speed of a DC motor is in proportion to its voltage.
    const rated = (around.part.actuator?.ratings ?? []).flatMap((rating) => {
      const [at, speed] = [known(rating.volts), known(rating.free_speed)];
      return at && speed !== undefined ? [{ at, speed }] : [];
    });
    const perVolt = rated[0] && rated[0].speed / rated[0].at;
    /** Above this, the maker's figures say nothing. */
    const most = Math.max(...rated.map((r) => r.at)) * (1 + NEAR);
    if (perVolt === undefined) {
      around.problem(
        "unknown_value",
        `The record of ${around.name} gives no speed, so the twin cannot say how it turns.`,
        ["a", "b"],
      );
    }
    let position = 0;
    let volts: number | undefined = 0;
    let since = 0;
    /** Volts × seconds since the last step. Chopped voltages add up exactly this way. */
    let sum = 0;
    let recent: { seconds: number; sum: number }[] = [];
    let unknown = false;
    let across: string | undefined;
    let weak: string | undefined;
    let tooHigh: string | undefined;
    const settle = () => {
      if (volts === undefined) unknown = true;
      else sum += volts * (around.seconds - since);
      since = around.seconds;
    };
    return {
      changed() {
        settle();
        const a = around.volts("a");
        const b = around.volts("b");
        const sure = a.volts !== undefined && b.volts !== undefined;
        if (sure) volts = (a.volts ?? 0) - (b.volts ?? 0);
        else volts = a.state === "floating" || b.state === "floating" ? 0 : undefined;
        if (volts === undefined) {
          across = around.problem(
            "unknown_value",
            `The voltage across ${around.name} is not known, so the twin leaves it where it is.`,
            ["a", "b"],
          );
        } else around.solved(across);
        if (volts && !(around.held("a") && around.held("b"))) {
          weak = around.problem(
            "not_simulated",
            `The current of ${around.name} goes through a resistance, and the twin cannot work out yet how much voltage is left. How it turns is not known, so the twin leaves it where it is.`,
            ["a", "b"],
          );
          volts = undefined;
        } else around.solved(weak);
        if (volts && perVolt !== undefined && Math.abs(volts) > most) {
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
        aim(seconds) {
          settle();
          recent.push({ seconds, sum: unknown ? Number.NaN : sum });
          // Twenty milliseconds cover ten cycles of analogWrite, which makes the speed on screen steady.
          if (recent.length > 20) recent = recent.slice(-20);
          const turned = unknown || perVolt === undefined ? 0 : sum * perVolt;
          sum = 0;
          unknown = false;
          return position + turned;
        },
        put(where) {
          position = where;
        },
      },
      read() {
        const seconds = recent.reduce((total, r) => total + r.seconds, 0);
        const average = seconds > 0 ? recent.reduce((total, r) => total + r.sum, 0) / seconds : 0;
        return {
          kind: "motor",
          position,
          ...(!Number.isNaN(average) && { volts: average }),
          ...(!Number.isNaN(average) && perVolt !== undefined && { speed: average * perVolt }),
        };
      },
    };
  },
};

/** One channel of an L298, as its datasheet's table of inputs and outputs has it. */
export const driver: PartModel = {
  name: "motor-driver",
  pins: ["in_1", "in_2", "enable", "out_1", "out_2", "motor_power", "power", "ground"],
  settings: { voltage_drop: "What the motor gets less than the supply, in V, for both sides together" },
  units: { voltage_drop: "V" },
  currents: "Not worked out yet. The wiring check compares the motor's stall current with what each output can give.",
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
        ["out_1", "out_2"],
      );
    }
    const first = reader(around, "in_1");
    const second = reader(around, "in_2");
    const enabled = reader(around, "enable");
    let output: "forward" | "backward" | "stopped" | "off" | "unknown" = "off";
    return {
      changed() {
        const one = first();
        const two = second();
        let next: typeof output = "off";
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
          for (const pin of ["out_1", "out_2"]) around.hold(pin, Number.NaN);
          return;
        }
        const top = Math.max(0, (around.volts("motor_power").volts ?? Number.NaN) - (drop ?? Number.NaN));
        around.hold("out_1", output === "off" ? undefined : output === "forward" ? top : 0);
        around.hold("out_2", output === "off" ? undefined : output === "backward" ? top : 0);
      },
      read: () => ({ kind: "driver", output }),
    };
  },
};
