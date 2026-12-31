// Displays that are filled a piece at a time: four digits that share their bars, and a matrix behind a MAX7219.
import { DIGITS, lights, SEGMENTS } from "./kit.ts";
import type { PartModel } from "./model.ts";
import { light } from "./simple.ts";

const PLACES = ["digit_1", "digit_2", "digit_3", "digit_4"] as const;
/** For this long after a digit was last lit, the eye still sees it. */
const SEEN = 0.04;

/** Four digits on shared bars, each with a minus side of its own, so a sketch lights one at a time. */
export const fourDigits: PartModel = {
  name: "four-digits",
  pins: [...SEGMENTS, ...PLACES],
  settings: {
    forward_voltage: "The voltage across each bar when it is lit, in V",
    max_current: "The most each bar can take all the time, in A",
  },
  units: { forward_voltage: "V", max_current: "A" },
  currents: light.currents,
  leavesOut: [...light.leavesOut, "How bright it looks: a digit that was lit in the last 40 ms is shown as lit."],
  start(around) {
    const places = PLACES.map((common) => ({
      each: lights(around, SEGMENTS, () => "forward_voltage", common, true),
      /** The bars and dot that it showed when it was last lit, a bit each. */
      bars: 0,
      at: Number.NEGATIVE_INFINITY,
    }));
    const all = places.flatMap((place) => place.each);
    return {
      changed: () => {
        for (const one of all) one.changed?.();
      },
      tick: (seconds) => {
        for (const place of places) {
          let bars = 0;
          for (const [n, one] of place.each.entries()) {
            one.tick?.(seconds);
            const reading = one.read();
            // The current now, because `lit` also counts what it was in the last tenth of a second.
            if (reading.kind === "light" && reading.amps) bars |= 1 << n;
          }
          if (bars) Object.assign(place, { bars, at: around.seconds });
        }
      },
      read: () => {
        const signs = places.map((place) => {
          const bars = around.seconds - place.at > SEEN ? 0 : place.bars;
          const sign = DIGITS.indexOf(bars & 0x7f);
          const shown = sign >= 0 ? sign.toString(16).toUpperCase() : bars === 0x40 ? "-" : bars & 0x7f ? "?" : " ";
          return shown + (bars & 0x80 ? "." : "");
        });
        const text = signs.join("");
        return { kind: "text", text: text.trim() ? `Shows ${text.trim()}` : "Dark" };
      },
    };
  },
};

/** Maxim MAX7219 datasheet: 16 bits go in at each rise of CLK, and a rise of CS acts on them. */
export const ledMatrix: PartModel = {
  name: "led-matrix",
  pins: ["vcc", "ground", "data", "select", "clock"],
  settings: {},
  currents: "Not worked out. The wiring check uses the most its record says it draws.",
  leavesOut: [
    "How bright it is, and its refresh of one row at a time.",
    "Its decode mode for seven-segment digits: each byte is shown as dots.",
    "A second module joined after this one.",
  ],
  start(around) {
    const rows = new Uint8Array(8);
    // It starts shut down, with nothing in its scan.
    let awake = false;
    let test = false;
    let limit = 0;
    let bits = 0;
    let clock = false;
    let select = true;
    const high = (pin: string) => (around.volts(pin).volts ?? 0) - (around.volts("ground").volts ?? 0) > 2.5;
    const shift = (bit: number) => {
      bits = ((bits << 1) | bit) & 0xffff;
    };
    const act = () => {
      const register = (bits >> 8) & 0x0f;
      const value = bits & 0xff;
      if (register >= 1 && register <= 8) rows[register - 1] = value;
      else if (register === 11) limit = value & 7;
      else if (register === 12) awake = (value & 1) === 1;
      else if (register === 15) test = (value & 1) === 1;
    };
    return {
      changed() {
        if (around.powered !== true) {
          rows.fill(0);
          awake = test = false;
          limit = 0;
          return;
        }
        const clocked = high("clock");
        const selected = high("select");
        if (clocked && !clock) shift(high("data") ? 1 : 0);
        if (selected && !select) act();
        clock = clocked;
        select = selected;
      },
      // The board's own SPI sends whole bytes and does not move the pins.
      spi: {
        pins: { data: "data", clock: "clock", select: "select" },
        write(bytes) {
          for (const byte of bytes) for (let bit = 7; bit >= 0; bit--) shift((byte >> bit) & 1);
        },
        missed: () => {},
      },
      read() {
        const on = around.powered === true && (test || awake);
        return {
          kind: "pixels",
          on,
          width: 8,
          height: 8,
          bits: rows.map((row, n) => (test ? 0xff : on && n <= limit ? row : 0)),
        };
      },
    };
  },
};
