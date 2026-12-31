// What a person holds up to a product or types into it: a keypad, an infrared remote and a card.
import type { PartModel } from "./model.ts";

const ROWS = ["123A", "456B", "789C", "*0#D"];

/** A 4 by 4 membrane keypad: each key joins the wire of its row to the wire of its column. */
export const keypad: PartModel = {
  name: "keypad",
  pins: ["r1", "r2", "r3", "r4", "c1", "c2", "c3", "c4"],
  settings: {},
  closes: ROWS.flatMap((_, r) => [1, 2, 3, 4].map((c) => [`r${r + 1}`, `c${c}`] as const)),
  currents: "It passes whatever the circuit gives it, with no resistance of its own.",
  leavesOut: ["Bouncing, and the resistance of its thin tracks."],
  start(around) {
    const keys = new Map(
      ROWS.flatMap((row, r) =>
        [...row].map((key, c) => {
          const a = around.net(`r${r + 1}`);
          const b = around.net(`c${c + 1}`);
          return [key, around.add({ kind: "switch", a, b, closed: false })] as const;
        }),
      ),
    );
    return {
      input(input) {
        if (input.input !== "press" && input.input !== "let_go") return;
        const press = input.input === "press";
        const key = input.key === undefined ? undefined : keys.get(input.key);
        if (!key && (press || input.key !== undefined)) {
          throw new Error(`The keys of ${around.name} are ${ROWS.join("").split("").join(" ")}.`);
        }
        around.change(() => {
          for (const one of key ? [key] : keys.values()) one.closed = press;
        });
      },
      read() {
        const held = [...keys].filter(([, k]) => k.closed).map(([name]) => name);
        return { kind: "text", text: held.length ? `Key ${held.join(" and ")} held` : "No key held" };
      },
    };
  },
};

/** The command that each key of the small 21-key kit remote sends. Its address is 0. */
export const REMOTE_KEYS: Readonly<Record<string, number>> = {
  power: 0x45,
  "vol+": 0x46,
  func: 0x47,
  prev: 0x44,
  play: 0x40,
  next: 0x43,
  down: 0x07,
  "vol-": 0x15,
  up: 0x09,
  "0": 0x16,
  eq: 0x19,
  st: 0x0d,
  "1": 0x0c,
  "2": 0x18,
  "3": 0x5e,
  "4": 0x08,
  "5": 0x1c,
  "6": 0x5a,
  "7": 0x42,
  "8": 0x52,
  "9": 0x4a,
};

const MICRO = 1e-6;
/** NEC sends a held key again this often. */
const REPEAT = 0.108;

/**
 * A 38 kHz receiver and the remote that goes with it. A press on it is a press on the remote,
 * pointed at it. The NEC protocol, and the output is low while the remote's light flashes.
 */
export const irReceiver: PartModel = {
  name: "ir-receiver",
  pins: ["vcc", "signal", "ground"],
  outputs: ["signal"],
  settings: {},
  currents: "Its pull-up of 10 kΩ. The wiring check uses the most its record says it draws.",
  leavesOut: ["Daylight, distance and aim: every key that is pressed arrives.", "Remotes that do not speak NEC."],
  start(around) {
    around.add({ kind: "resistor", a: around.net("vcc"), b: around.net("signal"), ohms: 10_000 });
    let held: { command: number } | undefined;
    let sending = false;
    /** Low and high in turn, in µs, and then `done`. */
    const play = (times: number[], done: () => void) => {
      sending = true;
      const step = (n: number) => {
        around.hold("signal", n < times.length && n % 2 === 0 ? 0 : undefined);
        if (n < times.length) return around.after?.((times[n] as number) * MICRO, () => step(n + 1));
        sending = false;
        done();
      };
      step(0);
    };
    /** Sends so long after the last one started, for as long as the same key is held. */
    const repeat = (key: { command: number }, wait: number) =>
      around.after?.(wait, () => {
        if (held !== key) return;
        play([9000, 2250, 562], () => repeat(key, REPEAT - 0.011812));
      });
    const send = (key: { command: number }) => {
      const times = [9000, 4500];
      let length = 13_500;
      for (const byte of [0, 0xff, key.command, key.command ^ 0xff]) {
        for (let bit = 0; bit < 8; bit++) {
          const space = (byte >> bit) & 1 ? 1687 : 562;
          times.push(562, space);
          length += 562 + space;
        }
      }
      times.push(562);
      play(times, () => repeat(key, REPEAT - (length + 562) * MICRO));
    };
    return {
      input(input) {
        if (input.input === "let_go") held = undefined;
        if (input.input !== "press") return;
        const command = REMOTE_KEYS[input.key ?? ""];
        if (command === undefined) {
          throw new Error(`The keys of the remote are ${Object.keys(REMOTE_KEYS).join(" ")}.`);
        }
        held = { command };
        if (!around.after) return around.unsure(`openform cannot time the signal of ${around.name} on this board.`);
        // A key that is pressed while another still goes out is lost, as with a real receiver.
        if (around.powered === true && !sending) send(held);
      },
      read: () => ({ kind: "text", text: held ? "The remote sends" : "Nothing received" }),
    };
  },
};

/** The two things that come with the reader, each with a made-up number of its own. */
const CARDS = { card: [0xde, 0xad, 0xbe, 0xef], fob: [0x0a, 0x1b, 0x2c, 0x3d] } as const;

/** ISO 14443-3 CRC_A, which the chip also works out for the sketch. */
function crcA(bytes: Iterable<number>): [number, number] {
  let crc = 0x6363;
  for (const byte of bytes) {
    let x = (byte ^ crc) & 0xff;
    x = (x ^ (x << 4)) & 0xff;
    crc = ((crc >> 8) ^ (x << 8) ^ (x << 3) ^ (x >> 4)) & 0xffff;
  }
  return [crc & 0xff, crc >> 8];
}

/** NXP MFRC522 datasheet, over SPI: the registers that reading a card's number takes. */
export const cardReader: PartModel = {
  name: "card-reader",
  pins: ["select", "clock", "data", "reply", "irq", "ground", "reset", "power"],
  outputs: ["reply"],
  settings: {},
  currents: "Not worked out. The wiring check uses the most its record says it draws.",
  leavesOut: [
    "What is stored on a card: a run reads its number and kind, and cannot open, read or write its blocks.",
    "Two cards at once, its self test, its interrupt pin, and how far a card can be.",
    "An ESP32: a sketch there gets no answer from it.",
  ],
  start(around) {
    const regs = new Uint8Array(64);
    let fifo: number[] = [];
    /** The register that the last byte named, until the chip is let go of. */
    let named: number | undefined;
    let held: keyof typeof CARDS | undefined;
    /** A card that was told to halt only answers a call to all cards. */
    let halted = false;

    const reset = () => {
      regs.fill(0);
      regs[0x01] = 0x20;
      regs[0x0e] = 0xa0;
      regs[0x14] = 0x80;
      regs[0x37] = 0x92;
      fifo = [];
    };
    reset();
    // So that neither wire is left to chance: the module holds RST up, and MISO rests low.
    around.add({ kind: "resistor", a: around.net("reset"), b: around.net("power"), ohms: 10_000 });
    around.add({ kind: "resistor", a: around.net("reply"), b: around.net("ground"), ohms: 100_000 });

    /** What the card says to what was sent, when one is there to hear it. */
    const answer = (sent: number[]): number[] | undefined => {
      if (!held || ((regs[0x14] as number) & 3) === 0) return undefined;
      const uid = CARDS[held];
      const check = uid.reduce<number>((a, b) => a ^ b, 0);
      const [first, second] = sent;
      if (first === 0x52 || (first === 0x26 && !halted)) {
        halted = false;
        return [0x04, 0x00];
      }
      if (halted) return undefined;
      if (first === 0x50) halted = true;
      else if (first === 0x93 && second === 0x20) return [...uid, check];
      else if (first === 0x93 && second === 0x70 && uid.every((b, i) => sent[i + 2] === b)) {
        return [0x08, ...crcA([0x08])];
      }
      return undefined;
    };

    const write = (register: number, value: number) => {
      if (register === 0x09) {
        if (fifo.length < 64) fifo.push(value);
        return;
      }
      if (register === 0x0a) {
        if (value & 0x80) fifo = [];
        return;
      }
      // The two registers of what has happened: the top bit says whether the marked ones are set or cleared.
      if (register === 0x04 || register === 0x05) {
        const old = regs[register] as number;
        regs[register] = value & 0x80 ? old | (value & 0x7f) : old & ~value;
        return;
      }
      if (register === 0x37) return;
      regs[register] = value;
      if (register === 0x01) {
        const command = value & 0x0f;
        if (command === 0x0f) reset();
        if (command === 0x03) {
          [regs[0x22], regs[0x21]] = crcA(fifo);
          fifo = [];
          regs[0x05] = (regs[0x05] as number) | 0x04;
        }
      }
      // StartSend, while the command is to send and receive.
      if (register === 0x0d && value & 0x80 && ((regs[0x01] as number) & 0x0f) === 0x0c) {
        const back = answer(fifo);
        fifo = back ? [...back] : [];
        // Received, or the timer ran out.
        regs[0x04] = (regs[0x04] as number) | (back ? 0x30 : 0x01);
      }
    };
    const read = (register: number) => {
      if (register === 0x09) return fifo.shift() ?? 0;
      if (register === 0x0a) return fifo.length;
      return regs[register] as number;
    };

    const low = (pin: string) => {
      const { volts } = around.volts(pin);
      return volts !== undefined && volts - (around.volts("ground").volts ?? 0) < 1;
    };

    return {
      spi: {
        pins: { data: "data", clock: "clock", select: "select", reply: "reply" },
        write(bytes) {
          let out = 0;
          for (const byte of bytes) {
            out = 0;
            if (around.powered !== true || low("reset")) continue;
            if (named === undefined) named = byte;
            else if (named & 0x80) {
              out = read((named >> 1) & 0x3f);
              named = byte;
            } else write((named >> 1) & 0x3f, byte);
          }
          return out;
        },
        missed() {},
      },
      changed() {
        if (!low("select")) named = undefined;
      },
      input(input) {
        if (input.input === "let_go") {
          held = undefined;
          halted = false;
        }
        if (input.input !== "press") return;
        const which = input.key ?? "card";
        if (which !== "card" && which !== "fob") throw new Error(`${around.name} takes "card" or "fob".`);
        held = which;
        halted = false;
      },
      read: () => ({
        kind: "text",
        text: held ? `The ${held === "fob" ? "key fob" : "card"} is held to it` : "No card",
      }),
    };
  },
};
