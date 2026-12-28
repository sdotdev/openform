// A colour screen on SPI, written from the Sitronix ST7789VW datasheet, version 1.0, chapters 8.12, 8.14 and 9.1.
import { range, settingNumber } from "../values.ts";
import type { PartModel, SpiDevice, Surroundings } from "./model.ts";

/** The picture that the chip can hold. The glass may show only a part of it. */
const COLUMNS = 240;
const ROWS = 320;

/** What each order needs after it before it means anything. The others work at once. */
const FIGURES: Record<number, number> = { 42: 4, 43: 4, 51: 6, 54: 1, 55: 2, 58: 1 };

const NOTHING = new Uint8ClampedArray(0);

/** Five or six bits as the eight that a computer uses, so that the most stays the most. */
const spread = (value: number, most: number) => Math.round((value * 255) / most);

/** How many bytes a sketch may send past the screen before that is a mistake and not another part's turn. */
const MANY = 64;

function settingOf(around: Surroundings, name: string, what: string) {
  const value = settingNumber(around.part, name);
  if (value === undefined) {
    around.problem("unknown_value", `The record of ${around.name} does not give ${what}, so the twin cannot run it.`);
  }
  return value ?? 0;
}

export const colourScreen: PartModel = {
  name: "st7789",
  pins: ["data", "clock", "command", "reset", "power", "ground"],
  settings: {
    width: "In pixels, such as 240",
    height: "In pixels, such as 320",
    inverted_glass:
      "1 when the glass shows every colour as its opposite until the sketch sends 0x21, as IPS glass does, and 0 when it does not",
  },
  currents: "Not worked out. The wiring check uses the most its record says it draws.",
  leavesOut: [
    "The waits that it needs after a reset and after it wakes, how fast it can take the data, and the SPI mode.",
    "How bright and how true its colours are, and its modes for a part of the picture and for eight colours.",
    "What it shows where the sketch has not painted yet. That is chance on a real one, and black here.",
    "It never answers. A sketch that reads from it gets nothing.",
    "With no wire on its reset, select or backlight pin, that pin counts as high, as on the usual board.",
  ],
  start(around) {
    const width = Math.min(settingOf(around, "width", "its width"), COLUMNS);
    const height = Math.min(settingOf(around, "height", "its height"), ROWS);
    const opposite =
      settingOf(around, "inverted_glass", "whether its glass shows the colours as their opposites") === 1;
    const has = (id: string) => around.part.pins.some((p) => p.id === id);
    const [selects, lights] = [has("select"), has("backlight")];

    /** From which voltage each input counts as high. */
    const from = new Map<string, number>();
    for (const id of ["data", "clock", "command", "reset", "select", "backlight"].filter(has)) {
      const low = range(around.part.pins.find((p) => p.id === id)?.volts)?.low;
      if (low !== undefined) from.set(id, low);
      else {
        around.problem(
          "unknown_value",
          `The record of ${around.name} does not say from which voltage ${around.pinName(id)} counts as high, so it cannot be read. Give that pin's voltage a range.`,
          [id],
        );
      }
    }
    const isHigh = (id: string) => {
      const { volts } = around.volts(id);
      const least = from.get(id);
      return volts === undefined || least === undefined ? undefined : volts >= least;
    };
    const chosen = () => !selects || isHigh("select") === false;

    /** One number for each pixel: red, green and blue, eight bits each. */
    const memory = new Uint32Array(COLUMNS * ROWS);
    let asleep = true;
    let on = false;
    let inverted = false;
    let order = 0;
    /** How the picture is turned: the bits of order 0x36. */
    let turned = 0;
    /** How a colour is written: the lower bits of order 0x3A. */
    let colours = 6;
    let across = [0, COLUMNS - 1] as [number, number];
    let down = [0, ROWS - 1] as [number, number];
    let column = 0;
    let row = 0;
    /** What stays at the top, what moves, and from where it is shown. */
    let rolls = { top: 0, height: ROWS, start: 0 };
    let figures: number[] = [];
    let picture: Uint8ClampedArray | undefined;

    /** What both resets do. The order 0x01 leaves how the picture is turned and how a colour is written. */
    const beginAgain = () => {
      asleep = true;
      on = false;
      inverted = false;
      order = 0;
      const [wide, high] = turned & 0x20 ? [ROWS, COLUMNS] : [COLUMNS, ROWS];
      across = [0, wide - 1];
      down = [0, high - 1];
      rolls = { top: 0, height: ROWS, start: 0 };
      figures = [];
      picture = undefined;
    };

    const two = (at: number) => ((figures[at] ?? 0) << 8) | (figures[at + 1] ?? 0);
    const obey = () => {
      if (order === 0x01) beginAgain();
      else if (order === 0x10) asleep = true;
      else if (order === 0x11) asleep = false;
      else if (order === 0x20 || order === 0x21) inverted = order === 0x21;
      else if (order === 0x28 || order === 0x29) on = order === 0x29;
      else if (order === 0x2a) across = [two(0), two(2)];
      else if (order === 0x2b) down = [two(0), two(2)];
      else if (order === 0x2c) {
        column = across[0];
        row = down[0];
      } else if (order === 0x33) rolls = { ...rolls, top: two(0), height: two(2) };
      else if (order === 0x36) turned = figures[0] ?? 0;
      else if (order === 0x37) rolls = { ...rolls, start: two(0) };
      else if (order === 0x3a) {
        colours = (figures[0] ?? 0) & 7;
        if (colours !== 5 && colours !== 6) {
          around.problem(
            "not_simulated",
            `The sketch sends ${around.name} its colours in a form that the twin does not follow. Use 16 bits for each pixel (0x3A, 0x55).`,
          );
        }
      }
      picture = undefined;
    };
    const paint = (colour: number) => {
      // Bit 5 swaps across and down, bit 6 counts from the right, and bit 7 from the bottom.
      let [x, y] = turned & 0x20 ? [row, column] : [column, row];
      if (turned & 0x40) x = COLUMNS - 1 - x;
      if (turned & 0x80) y = ROWS - 1 - y;
      if (x >= 0 && x < COLUMNS && y >= 0 && y < ROWS) memory[y * COLUMNS + x] = colour;
      if (column !== across[1]) column++;
      else {
        column = across[0];
        row = row === down[1] ? down[0] : row + 1;
      }
      picture = undefined;
    };
    const taken = (byte: number) => {
      figures.push(byte);
      if (order === 0x2c || order === 0x3c) {
        const [a = 0, b = 0, c = 0] = figures;
        if (colours === 5 && figures.length === 2) {
          const [red, green, blue] = [a >> 3, ((a & 7) << 3) | (b >> 5), b & 31];
          paint((spread(red, 31) << 16) | (spread(green, 63) << 8) | spread(blue, 31));
        } else if (colours === 6 && figures.length === 3) {
          paint((spread(a >> 2, 63) << 16) | (spread(b >> 2, 63) << 8) | spread(c >> 2, 63));
        } else if (figures.length < 3) return;
        figures = [];
      } else if (figures.length === FIGURES[order]) obey();
      // Orders about voltages and brightness, which the picture here does not depend on.
      else if (figures.length > 16) figures.length = 16;
    };

    let heard = 0;
    let orders = 0;
    let unchosen = 0;
    let elsewhere = 0;
    const hear = (byte: number) => {
      if (isHigh("reset") === false) return;
      heard++;
      const isData = isHigh("command");
      if (isData === undefined) return;
      if (isData) return taken(byte);
      orders++;
      order = byte;
      figures = [];
      if (!(order in FIGURES)) obey();
    };

    // A sketch can also move the wires itself, one bit after the other.
    let clock: boolean | undefined;
    let bits = 0;
    let byte = 0;
    let running = true;
    const spi: SpiDevice = {
      pins: { data: "data", clock: "clock", ...(selects && { select: "select" }) },
      write(sent) {
        for (const one of sent) hear(one);
      },
      missed(why, count) {
        if (why === "not_chosen") unchosen += count;
        else elsewhere += count;
      },
    };
    /** Why the screen gets no orders. Nothing is wrong any more as soon as it has one. */
    const mistake = () => {
      if (orders > 0) return undefined;
      if (heard >= MANY) {
        return {
          text: `${around.name} gets data and never an order, because ${around.pinName("command")} is not low when the sketch sends one. Join it to the pin that the sketch names as DC.`,
          pins: ["command"],
        };
      }
      if (heard > 0) return undefined;
      if (unchosen >= MANY) {
        return {
          text: `The sketch sends on the wires of ${around.name}, and ${around.pinName("select")} never goes low, so the screen does not listen. Join it to the pin that the sketch names as CS.`,
          pins: ["select"],
        };
      }
      if (unchosen === 0 && elsewhere >= MANY) {
        return {
          text: `The sketch sends over SPI on other pins than those that ${around.pinName("data")} and ${around.pinName("clock")} are joined to, so the screen gets nothing.`,
          pins: ["data", "clock"],
        };
      }
      return undefined;
    };
    let wrong: string | undefined;
    return {
      spi,
      changed() {
        const isRunning = isHigh("reset") !== false;
        if (running && !isRunning) {
          turned = 0;
          colours = 6;
          beginAgain();
        }
        running = isRunning;
        if (!running || !chosen()) bits = 0;
        const now = isHigh("clock");
        const rises = clock === false && now === true;
        clock = now;
        if (!rises || !running || around.powered !== true || !chosen()) return;
        byte = ((byte << 1) | (isHigh("data") ? 1 : 0)) & 0xff;
        if (++bits < 8) return;
        bits = 0;
        hear(byte);
      },
      tick() {
        if (around.powered !== true) return;
        const now = mistake();
        const old = wrong;
        wrong = now && around.problem("wrong_pin", now.text, now.pins);
        if (old !== wrong) around.solved(old);
      },
      read() {
        const lit = around.powered === true && on && !asleep && running && (!lights || isHigh("backlight") !== false);
        picture ??= new Uint8ClampedArray(0);
        if (lit && picture.length === 0) {
          const pixels = new Uint8ClampedArray(4 * width * height);
          const { top, height: moves, start } = rolls;
          // Bit 3 is for glass whose red and blue are the other way round.
          const first = turned & 8 ? 2 : 0;
          const other = inverted === opposite ? 0 : 0xffffff;
          for (let y = 0; y < height; y++) {
            const line = y >= top && y < top + moves ? top + ((y + start - 2 * top + moves) % moves) : y;
            for (let x = 0; x < width; x++) {
              const colour = (memory[line * COLUMNS + x] ?? 0) ^ other;
              const at = 4 * (y * width + x);
              pixels[at + first] = colour >> 16;
              pixels[at + 1] = (colour >> 8) & 255;
              pixels[at + 2 - first] = colour & 255;
              pixels[at + 3] = 255;
            }
          }
          picture = pixels;
        }
        return { kind: "colours", on: lit, width, height, rgba: lit ? picture : NOTHING };
      },
    };
  },
};
