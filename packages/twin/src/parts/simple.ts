// Parts made of nothing but switches, resistors and lights.
import { inAmps, known, range, settingNumber } from "../values.ts";
import type { PartModel } from "./model.ts";

/** No contact is perfect, and a perfect one cannot be calculated with. */
const LEAST_OHMS = 0.01;

/** Something with one contact that is closed for as long as it is pressed. */
const pressed = (name: string, pins: string[], closes: [string, string]): PartModel => ({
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
  },
  units: { forward_voltage: "V", max_current: "A" },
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
    const body = around.add({ kind: "light", a: around.net("plus"), b: around.net("minus"), forward });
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
    // The average over the last tenth of a second, which is what an eye sees.
    let windowStart = 0;
    let average: number | undefined = 0;
    let tooMuch: string | undefined;
    let backwards: string | undefined;
    const settle = () => {
      const seconds = around.seconds;
      charge = charge === undefined || amps === undefined ? undefined : charge + amps * (seconds - since);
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
        windowStart = around.seconds;
      },
      read: () => ({
        kind: "light",
        ...(colour?.kind === "word" && { colour: colour.value }),
        ...(amps !== undefined && { amps }),
        ...(average !== undefined && { average_amps: average }),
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
