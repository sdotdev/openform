// Two I2C screens, written from their makers' datasheets.
import { settingNumber } from "../values.ts";
import type { I2cDevice, PartModel, Surroundings } from "./model.ts";

const I2C_PINS = ["data", "clock", "power", "ground"];
const ON_THE_BUS = { data: "data", clock: "clock" };

function needed(around: Surroundings, name: string, what: string) {
  const value = settingNumber(around.part, name);
  if (value === undefined) {
    around.problem("unknown_value", `The record of ${around.name} does not give ${what}, so the twin cannot run it.`);
  }
  return value;
}

/** The letters of the usual A00 version, where they are not plain ASCII. */
const LETTERS: Record<number, string> = {
  92: "¥",
  126: "→",
  127: "←",
  165: "·",
  223: "°",
  228: "µ",
  244: "Ω",
  247: "π",
  255: "█",
};

function letter(code: number) {
  // The eight letters of the sketch's own. `drawn` holds their dots.
  if (code < 16) return String.fromCodePoint(0x2460 + (code & 7));
  return LETTERS[code] ?? (code >= 0x20 && code < 0x7e ? String.fromCharCode(code) : "�");
}

/** Hitachi HD44780U datasheet, tables 6 and 7, behind the usual PCF8574 board. */
export const characterScreen: PartModel = {
  name: "character-screen",
  pins: I2C_PINS,
  settings: {
    address: "On the I2C bus, such as 39 for 0x27",
    columns: "Letters in a row, such as 16",
    rows: "Such as 2",
  },
  currents: "Not worked out. The wiring check uses the most its record says it draws.",
  leavesOut: [
    "Letters outside plain ASCII and a few signs, which show as �.",
    "The cursor and its blinking.",
    "The screen's contrast knob, and the wait after power comes on.",
  ],
  start(around) {
    const address = needed(around, "address", "its I2C address");
    const columns = needed(around, "columns", "how many letters fit in a row") ?? 0;
    const rows = needed(around, "rows", "how many rows it has") ?? 0;
    const text = new Uint8Array(0x80).fill(0x20);
    const dots = new Uint8Array(64);
    let port = 0xff;
    let eightBits = true;
    let first: number | undefined;
    let readSecond = false;
    let twoLines = false;
    let on = false;
    let cursor = 0;
    let drawing = false;
    let step = 1;
    let shifts = false;
    let shift = 0;
    let busyUntil = 0;

    const lineLength = () => (twoLines ? 40 : 80);
    /** Moves within the 80 letters it holds. With two lines, the second starts at 0x40. */
    const move = (by: number) => {
      if (!twoLines) cursor = (cursor + by + 80) % 80;
      else {
        const flat = (cursor >= 0x40 ? 40 : 0) + (cursor & 0x3f);
        const next = (flat + by + 80) % 80;
        cursor = next >= 40 ? 0x40 + next - 40 : next;
      }
    };
    const order = (value: number) => {
      if (value & 0x80) {
        cursor = value & 0x7f;
        drawing = false;
      } else if (value & 0x40) {
        cursor = value & 0x3f;
        drawing = true;
      } else if (value & 0x20) {
        eightBits = (value & 0x10) !== 0;
        twoLines = (value & 0x08) !== 0;
      } else if (value & 0x10) {
        const by = value & 0x04 ? 1 : -1;
        if (value & 0x08) shift -= by;
        else move(by);
      } else if (value & 0x08) {
        on = (value & 0x04) !== 0;
      } else if (value & 0x04) {
        step = value & 0x02 ? 1 : -1;
        shifts = (value & 0x01) !== 0;
      } else if (value & 0x03) {
        if (value === 1) {
          text.fill(0x20);
          step = 1;
        }
        cursor = 0;
        shift = 0;
        drawing = false;
      }
      return value < 4 ? 1.52e-3 : 37e-6;
    };
    const put = (value: number) => {
      if (drawing) {
        dots[cursor & 0x3f] = value & 0x1f;
        cursor = (cursor + step) & 0x3f;
      } else {
        text[cursor & 0x7f] = value;
        move(step);
        if (shifts) shift += step;
      }
      return 41e-6;
    };
    const take = (value: number, isLetter: boolean) => {
      if (around.seconds < busyUntil) {
        around.problem(
          "too_fast",
          `The sketch sends to ${around.name} before it has finished the last order, so it misses some. Wait 50 µs after each order, and 2 ms after a clear.`,
        );
        return;
      }
      busyUntil = around.seconds + (isLetter ? put(value) : order(value));
    };
    const i2c: I2cDevice = {
      address,
      pins: ON_THE_BUS,
      start: () => {},
      write(byte) {
        // Bit 0 picks letters, bit 1 reads, bit 2 is the clock, bit 3 the backlight, and 4 to 7 carry data.
        const falls = (port & 4) !== 0 && (byte & 4) === 0;
        port = byte;
        if (!falls) return true;
        if (byte & 2) {
          readSecond = !eightBits && !readSecond;
          return true;
        }
        const high = byte >> 4;
        const isLetter = (byte & 1) !== 0;
        if (eightBits) take(high << 4, isLetter);
        else if (first === undefined) first = high;
        else {
          take((first << 4) | high, isLetter);
          first = undefined;
        }
        return true;
      },
      read() {
        if ((port & 6) !== 6) return port;
        const status =
          port & 1 ? (text[cursor & 0x7f] ?? 0) : (around.seconds < busyUntil ? 0x80 : 0) | (cursor & 0x7f);
        return (port & 0x0f) | (readSecond ? (status & 0x0f) << 4 : status & 0xf0);
      },
    };
    return {
      i2c,
      read() {
        const length = lineLength();
        const shown = Array.from({ length: rows }, (_, row) => {
          const line = twoLines && row % 2 === 1 ? 0x40 : 0;
          const from = row >= 2 ? columns : 0;
          if (!on || (!twoLines && row > 0)) return " ".repeat(columns);
          return Array.from({ length: columns }, (_, column) => {
            const at = (((from + column + shift) % length) + length) % length;
            return letter(text[line + at] ?? 0x20);
          }).join("");
        });
        return {
          kind: "characters",
          on,
          backlight: (port & 8) !== 0,
          rows: shown,
          drawn: Array.from({ length: 8 }, (_, n) => [...dots.subarray(n * 8, n * 8 + 8)]),
        };
      },
    };
  },
};

/** How many more bytes each order takes. Any that is not here takes none. */
const MORE: Record<number, number> = {
  32: 1,
  33: 2,
  34: 2,
  38: 6,
  39: 6,
  41: 5,
  42: 5,
  129: 1,
  141: 1,
  163: 2,
  168: 1,
  211: 1,
  213: 1,
  217: 1,
  218: 1,
  219: 1,
};

/** Solomon Systech SSD1306 datasheet, sections 8.1.5, 9 and 10. */
export const pixelScreen: PartModel = {
  name: "ssd1306",
  pins: I2C_PINS,
  settings: {
    address: "On the I2C bus, such as 60 for 0x3C",
    width: "In pixels, such as 128",
    height: "In pixels, such as 64",
  },
  currents: "Not worked out. The wiring check uses the most its record says it draws.",
  leavesOut: ["Brightness, and the order in which its lines are driven.", "Its own scrolling."],
  start(around) {
    const address = needed(around, "address", "its I2C address");
    const width = needed(around, "width", "its width") ?? 0;
    const height = needed(around, "height", "its height") ?? 0;
    const memory = new Uint8Array(1024);
    let on = false;
    let pump = false;
    let all = false;
    let inverted = false;
    let mirrored = true;
    let upsideDown = true;
    let startLine = 0;
    let offset = 0;
    let lines = 64;
    /** 0 across then down, 1 down then across, 2 across one band only. */
    let mode = 2;
    let columns = [0, 127] as [number, number];
    let bands = [0, 7] as [number, number];
    let column = 0;
    let band = 0;
    let order: number[] = [];
    let expects: "control" | "one" | "rest" = "control";
    let isPicture = false;

    const obey = ([code = 0, one = 0, two = 0]: number[]) => {
      if (code < 0x10) column = mode === 2 ? (column & 0x70) | code : column;
      else if (code < 0x20) column = mode === 2 ? (column & 0x0f) | ((code & 7) << 4) : column;
      else if (code === 0x20) mode = Math.min(one & 3, 2);
      else if (code === 0x21) {
        columns = [one & 0x7f, two & 0x7f];
        column = columns[0];
      } else if (code === 0x22) {
        bands = [one & 7, two & 7];
        band = bands[0];
      } else if (code >= 0x40 && code < 0x80) startLine = code & 0x3f;
      else if (code === 0x8d) pump = (one & 4) !== 0;
      else if ((code & 0xfe) === 0xa0) mirrored = code === 0xa0;
      else if ((code & 0xfe) === 0xa4) all = code === 0xa5;
      else if ((code & 0xfe) === 0xa6) inverted = code === 0xa7;
      else if (code === 0xa8) lines = Math.max(16, (one & 0x3f) + 1);
      else if ((code & 0xfe) === 0xae) on = code === 0xaf;
      else if (code >= 0xb0 && code < 0xb8) band = mode === 2 ? code & 7 : band;
      else if ((code & 0xf0) === 0xc0) upsideDown = (code & 8) === 0;
      else if (code === 0xd3) offset = one & 0x3f;
      else if (code === 0x2f) {
        around.problem(
          "not_simulated",
          `The sketch starts the scrolling of ${around.name}, which the twin does not show.`,
        );
      }
    };
    const paint = (byte: number) => {
      memory[band * 128 + column] = byte;
      const lastColumn = mode === 2 ? 127 : columns[1];
      const nextColumn = () => {
        const over = column === lastColumn;
        column = over ? (mode === 2 ? 0 : columns[0]) : (column + 1) & 0x7f;
        return over;
      };
      const nextBand = () => {
        const over = band === bands[1];
        band = over ? bands[0] : (band + 1) & 7;
        return over;
      };
      if (mode === 1) {
        if (nextBand()) nextColumn();
      } else if (nextColumn() && mode === 0) nextBand();
    };
    const i2c: I2cDevice = {
      address,
      pins: ON_THE_BUS,
      start() {
        // An order may be spread over several messages, as many libraries do, so `order` stays.
        expects = "control";
      },
      write(byte) {
        if (expects === "control") {
          expects = byte & 0x80 ? "one" : "rest";
          isPicture = (byte & 0x40) !== 0;
          return true;
        }
        if (isPicture) paint(byte);
        else {
          order.push(byte);
          if (order.length > (MORE[order[0] ?? 0] ?? 0)) {
            obey(order);
            order = [];
          }
        }
        if (expects === "one") expects = "control";
        return true;
      },
      // Bit 6 says that the picture is off.
      read: () => (on ? 0 : 0x40),
    };
    return {
      i2c,
      tick() {
        if (on && !pump) {
          around.problem(
            "not_powered",
            `The sketch turns ${around.name} on without starting its charge pump (0x8D, 0x14), so it stays dark.`,
          );
        }
      },
      read() {
        const stride = Math.ceil(width / 8);
        const bits = new Uint8Array(stride * height);
        const shown = on && pump;
        for (let y = 0; shown && y < height; y++) {
          // The usual board has its first line at the bottom, and most libraries turn the picture round.
          const line = upsideDown ? height - 1 - y : y;
          if (line >= lines) continue;
          const row = (line + startLine + offset) & 63;
          for (let x = 0; x < width; x++) {
            const dot = memory[(row >> 3) * 128 + (mirrored ? width - 1 - x : x)] ?? 0;
            if (all || ((dot >> (row & 7)) & 1) !== (inverted ? 1 : 0)) {
              bits[y * stride + (x >> 3)] = (bits[y * stride + (x >> 3)] ?? 0) | (0x80 >> (x & 7));
            }
          }
        }
        return { kind: "pixels", on: shown, width, height, bits };
      },
    };
  },
};
