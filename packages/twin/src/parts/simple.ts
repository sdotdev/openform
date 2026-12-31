// Parts made of nothing but switches, resistors and lights.
import { inAmps, known, range, settingNumber } from "../values.ts";
import type { PartModel } from "./model.ts";

/** No contact is perfect, and a perfect one cannot be calculated with. */
const LEAST_OHMS = 0.01;

/** Something with one contact that is closed for as long as it is pressed. */
export const pressed = (name: string, pins: string[], closes: [string, string]): PartModel => ({
  name,
  pins,
  settings: {},
  closes: [closes],
  currents: "It passes whatever the circuit gives it, with no resistance of its own.",
  leavesOut: ["A real button bounces: it opens and closes for a few milliseconds. This one does not."],
  start(around) {
    const contact = around.add({ kind: "switch", a: around.net(closes[0]), b: around.net(closes[1]), closed: false });
    return {
      input(input) {
        if (input.input !== "press" && input.input !== "let_go") return;
        around.change(() => {
          contact.closed = input.input === "press";
        });
      },
      read: () => ({ kind: "switch", closed: contact.closed }),
    };
  },
});

export const button = pressed("push-button", ["a1", "a2", "b1", "b2"], ["a1", "b1"]);

/** The switch under a key of a keyboard, which has two pins only. */
export const keySwitch = pressed("key-switch", ["a", "b"], ["a", "b"]);

export const resistor: PartModel = {
  name: "resistor",
  pins: ["a", "b"],
  settings: { resistance: "In Ω" },
  units: { resistance: "ohm" },
  currents: "The voltage across it divided by its resistance.",
  leavesOut: ["Heat, and the power it can take."],
  start(around) {
    const ohms = settingNumber(around.part, "resistance");
    const body = around.add({
      kind: "resistor",
      a: around.net("a"),
      b: around.net("b"),
      ohms: ohms === undefined ? undefined : Math.max(ohms, LEAST_OHMS),
    });
    if (ohms === undefined) {
      around.problem(
        "unknown_value",
        `The resistance of ${around.name} is not known, so the voltages and currents around it are not either.`,
        ["a", "b"],
      );
    }
    return {
      read: () => {
        const amps = around.amps(body);
        return { kind: "resistor", ...(amps !== undefined && { amps: Math.abs(amps) }) };
      },
    };
  },
};

export const light: PartModel = {
  name: "light",
  pins: ["plus", "minus"],
  settings: {
    forward_voltage: "The voltage across it when it is lit, in V",
    max_current: "The most it can take all the time, in A",
    colour: 'Such as "red"',
    resistance: "The resistor built into a module, in Ω. Leave it out for a bare light",
  },
  optional: ["resistance"],
  units: { forward_voltage: "V", max_current: "A", resistance: "ohm" },
  currents:
    "It passes nothing below its forward voltage. Above it, it takes off exactly that voltage, and the rest of the circuit sets the current.",
  leavesOut: ["The small rise of its voltage with the current.", "Heat, and damage from too much current."],
  start(around) {
    const forward = settingNumber(around.part, "forward_voltage");
    const limit = around.part.settings.max_current;
    const most =
      limit?.kind === "measured"
        ? (range(limit.value)?.high ?? known(limit.value))
        : settingNumber(around.part, "max_current");
    const colour = around.part.settings.colour;
    const ohms = settingNumber(around.part, "resistance");
    const body = around.add({
      kind: "light",
      a: around.net("plus"),
      b: around.net("minus"),
      forward,
      ...(ohms && { ohms }),
    });
    if (forward === undefined) {
      around.problem(
        "unknown_value",
        `The forward voltage of ${around.name} is not known, so nobody can say whether it lights, or how much current it takes.`,
        ["plus", "minus"],
      );
    }
    if (most === undefined) {
      around.unsure(
        `How much current ${around.name} can take is not known, so whether it gets too much is not checked.`,
      );
    }
    let amps: number | undefined = 0;
    let since = 0;
    let charge: number | undefined = 0;
    // How long current passed in this tenth of a second. A program dims a light by switching it fast.
    let conducted = 0;
    let share = 0;
    // The average over the last tenth of a second, which is what an eye sees.
    let windowStart = 0;
    let average: number | undefined = 0;
    let tooMuch: string | undefined;
    let backwards: string | undefined;
    const settle = () => {
      const seconds = around.seconds;
      charge = charge === undefined || amps === undefined ? undefined : charge + amps * (seconds - since);
      if (amps) conducted += seconds - since;
      since = seconds;
    };
    return {
      changed() {
        settle();
        amps = around.amps(body);
        if (amps !== undefined && (amps === Number.POSITIVE_INFINITY || (most !== undefined && amps > most))) {
          tooMuch = around.problem(
            "too_much_current",
            amps === Number.POSITIVE_INFINITY
              ? `Nothing limits the current through ${around.name}. Put a resistor in line with it, or it will burn out.`
              : `${around.name} gets ${inAmps(amps)}, and it can take ${inAmps(most ?? 0)}. Use a larger resistor.`,
            ["plus", "minus"],
          );
        } else {
          around.solved(tooMuch);
        }
        const plus = around.volts("plus").volts;
        const minus = around.volts("minus").volts;
        if (amps) around.solved(backwards);
        else if (plus !== undefined && minus !== undefined && minus - plus > 1) {
          backwards = around.problem(
            "backwards",
            `${around.name} is the wrong way round here: ${around.pinName("minus")} is at a higher voltage than ${around.pinName("plus")}, so it cannot light.`,
            ["plus", "minus"],
          );
        }
      },
      tick() {
        const length = around.seconds - windowStart;
        if (length < 0.1) return;
        settle();
        average = charge === undefined ? undefined : charge / length;
        charge = 0;
        share = conducted / length;
        conducted = 0;
        windowStart = around.seconds;
      },
      read: () => ({
        kind: "light",
        ...(colour?.kind === "word" && { colour: colour.value }),
        ...(amps !== undefined && { amps }),
        ...(average !== undefined && { average_amps: average }),
        ...(average !== undefined && { share: Math.min(1, share) }),
        lit: average || amps ? "yes" : average === undefined || amps === undefined ? "unknown" : "no",
      }),
    };
  },
};

export const dial: PartModel = {
  name: "dial",
  pins: ["end_1", "wiper", "end_2"],
  settings: { resistance: "From one end to the other, in Ω" },
  units: { resistance: "ohm" },
  currents: "Two resistors in a row, which share the whole resistance as the dial is turned.",
  leavesOut: ["Dials whose resistance does not change evenly.", "A dial starts at 0 until a run turns it."],
  start(around) {
    const ohms = settingNumber(around.part, "resistance");
    const wiper = around.net("wiper");
    const first = around.add({ kind: "resistor", a: around.net("end_1"), b: wiper, ohms });
    const second = around.add({ kind: "resistor", a: wiper, b: around.net("end_2"), ohms });
    let share = 0;
    const turn = () => {
      if (ohms === undefined) return;
      first.ohms = Math.max(ohms * share, LEAST_OHMS);
      second.ohms = Math.max(ohms * (1 - share), LEAST_OHMS);
    };
    turn();
    if (ohms === undefined) {
      around.problem(
        "unknown_value",
        `The resistance of ${around.name} is not known, so the voltages and currents around it are not either.`,
        ["wiper"],
      );
    }
    return {
      input(input) {
        if (input.input !== "dial") return;
        share = input.share;
        around.change(turn);
      },
      read: () => {
        const { volts } = around.volts("wiper");
        return { kind: "dial", share, ...(volts !== undefined && { volts }) };
      },
    };
  },
};

/** The most that makers of such knobs allow is about this. */
const TURNS_PER_SECOND = 1;

export const endlessKnob: PartModel = {
  name: "rotary-encoder",
  pins: ["a", "common", "b", "press_1", "press_2"],
  settings: {
    pulses_per_turn: "How often each of its two contacts closes in one turn",
    clicks_per_turn: "At how many places it stays by itself in one turn, and 0 when it can stop anywhere",
  },
  closes: [
    ["a", "common"],
    ["b", "common"],
    ["press_1", "press_2"],
  ],
  currents: "It passes whatever the circuit gives it, with no resistance of its own.",
  leavesOut: [
    "Its contacts do not bounce, and real ones do for up to a few milliseconds.",
    `It turns ${TURNS_PER_SECOND * 60} times a minute, however fast it is asked to.`,
    "It starts with both contacts open. A run turns it up to one whole turn from there, and back.",
  ],
  start(around) {
    const pulses = settingNumber(around.part, "pulses_per_turn");
    const clicks = settingNumber(around.part, "clicks_per_turn");
    const contact = (a: string, b: string) =>
      around.add({ kind: "switch", a: around.net(a), b: around.net(b), closed: false });
    const [first, second, push] = [contact("a", "common"), contact("b", "common"), contact("press_1", "press_2")];
    if (pulses === undefined) {
      around.problem(
        "unknown_value",
        `How often ${around.name} gives a signal in one turn is not known, so turning it does nothing here.`,
        ["a", "b"],
      );
    } else if (clicks === undefined) {
      around.unsure(`Where ${around.name} stays by itself is not known, so here it can stop anywhere.`);
    }
    // In quarters of a pulse. Each one opens or closes one of the two contacts.
    const quarters = 4 * (pulses ?? 0);
    let at = 0;
    let wanted = 0;
    let since = 0;
    return {
      input(input) {
        if (input.input === "dial") {
          const share = clicks ? Math.round(input.share * clicks) / clicks : input.share;
          wanted = Math.round(share * quarters);
        } else if (input.input === "press" || input.input === "let_go") {
          around.change(() => {
            push.closed = input.input === "press";
          });
        }
      },
      tick(seconds) {
        if (at === wanted) {
          since = 0;
          return;
        }
        since += seconds;
        const each = 1 / (quarters * TURNS_PER_SECOND);
        // Never two at once, because a program would miss one of them.
        if (since < each - 1e-9) return;
        since = Math.min(since - each, each);
        at += Math.sign(wanted - at);
        around.change(() => {
          // Turned clockwise, the first contact closes and opens before the second.
          first.closed = at % 4 === 1 || at % 4 === 2;
          second.closed = at % 4 === 2 || at % 4 === 3;
        });
      },
      read: () => ({ kind: "endless_knob", turns: quarters ? at / quarters : 0, pressed: push.closed }),
    };
  },
};
