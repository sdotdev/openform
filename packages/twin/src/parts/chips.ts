// Chips that a sketch talks to: a clock and a motion chip on I2C, and the DHT11 on a wire of its own.
import type { PartModel } from "./model.ts";

const ON_THE_BUS = { data: "data", clock: "clock" };
const I2C_PINS = ["data", "clock", "power", "ground"];
const bcd = (n: number) => (Math.floor(n / 10) << 4) | (n % 10);
const unbcd = (n: number) => (n >> 4) * 10 + (n & 15);
/** What a run's clock shows when it starts. */
const START = Date.UTC(2026, 0, 1, 12);

/** Registers that a first byte chooses and each further byte moves on through, as both I2C chips do. */
function registers(size: number) {
  let pointer = 0;
  let first = false;
  return {
    start(write: boolean) {
      first = write;
    },
    /** The register that this byte is for, or undefined when it chose one. */
    chosen(byte: number) {
      if (first) {
        first = false;
        pointer = byte % size;
        return undefined;
      }
      return this.next();
    },
    next() {
      const at = pointer;
      pointer = (pointer + 1) % size;
      return at;
    },
  };
}

/** Maxim DS1307 datasheet: seven registers of time in BCD, a control register and 56 bytes of memory. */
export const clock: PartModel = {
  name: "clock",
  pins: I2C_PINS,
  settings: {},
  currents: "Not worked out. The wiring check uses the most its record says it draws.",
  leavesOut: [
    "Its battery: each run starts it at noon on 1 January 2026, and it forgets what a sketch set.",
    "The square wave on its own pin, and the 12-hour way of counting.",
  ],
  start(around) {
    const bus = registers(64);
    const memory = new Uint8Array(64);
    /** The time it showed when it was last set, and when that was. */
    let set = START;
    let from = 0;
    let stopped = false;
    const now = () => set + (stopped ? 0 : Math.floor(around.seconds - from) * 1000);
    const time = () => {
      const at = new Date(now());
      return [
        bcd(at.getUTCSeconds()) | (stopped ? 0x80 : 0),
        bcd(at.getUTCMinutes()),
        bcd(at.getUTCHours()),
        at.getUTCDay() + 1,
        bcd(at.getUTCDate()),
        bcd(at.getUTCMonth() + 1),
        bcd(at.getUTCFullYear() % 100),
      ];
    };
    const put = (register: number, value: number) => {
      const next = time();
      next[register] = value;
      const [s = 0, m = 0, h = 0, , date = 1, month = 1, year = 0] = next;
      stopped = (s & 0x80) !== 0;
      set = Date.UTC(2000 + unbcd(year), unbcd(month) - 1, unbcd(date), unbcd(h & 0x3f), unbcd(m), unbcd(s & 0x7f));
      from = around.seconds;
    };
    return {
      i2c: {
        get address() {
          return around.powered === true ? 0x68 : undefined;
        },
        pins: ON_THE_BUS,
        start: (write) => bus.start(write),
        write(byte) {
          const register = bus.chosen(byte);
          if (register !== undefined) {
            if (register < 7) put(register, byte);
            else memory[register] = byte;
          }
          return true;
        },
        read() {
          const register = bus.next();
          return time()[register] ?? memory[register] ?? 0;
        },
      },
      read: () => ({ kind: "text", text: new Date(now()).toISOString().slice(0, 19).replace("T", " ") }),
    };
  },
};

/** InvenSense MPU-6000 register map. A run tilts it about its X axis. */
export const motionChip: PartModel = {
  name: "motion-chip",
  pins: I2C_PINS,
  settings: {},
  currents: "Not worked out. The wiring check uses the most its record says it draws.",
  leavesOut: [
    "What it senses: a run tilts it about its X axis, from -90° to 90°, and it is otherwise still and at 25 °C.",
    "Its turning rates stay at zero, and so does noise. Its FIFO, interrupts and motion processor.",
  ],
  start(around) {
    const bus = registers(128);
    const memory = new Uint8Array(128);
    let tilt = 0;
    const reset = () => {
      memory.fill(0);
      memory[0x6b] = 0x40; // It starts asleep.
      memory[0x75] = 0x68;
    };
    reset();
    const measured = () => {
      if ((memory[0x6b] as number) & 0x40) return new Uint8Array(14);
      const g = 16384 >> (((memory[0x1c] as number) >> 3) & 3);
      const angle = (tilt * Math.PI) / 180;
      const out = new DataView(new ArrayBuffer(14));
      const values = [0, Math.sin(angle) * g, Math.min(Math.cos(angle) * g, 32767), (25 - 36.53) * 340, 0, 0, 0];
      for (const [n, value] of values.entries()) out.setInt16(n * 2, Math.round(value));
      return new Uint8Array(out.buffer);
    };
    return {
      input(input) {
        if (input.input === "dial") tilt = (input.share - 0.5) * 180;
      },
      i2c: {
        get address() {
          return around.powered === true ? 0x68 : undefined;
        },
        pins: ON_THE_BUS,
        start: (write) => bus.start(write),
        write(byte) {
          const register = bus.chosen(byte);
          if (register === 0x6b && byte & 0x80) reset();
          else if (register !== undefined && register !== 0x75) memory[register] = byte;
          return true;
        },
        read() {
          const register = bus.next();
          return register >= 0x3b && register <= 0x48
            ? (measured()[register - 0x3b] as number)
            : (memory[register] as number);
        },
      },
      read: () => ({ kind: "text", text: `Tilted ${Math.round(tilt)}°` }),
    };
  },
};

/** How long a board holds the line low to ask for a reading, at the least. */
const ASK = 0.015;
const MICRO = 1e-6;

/** Aosong DHT11 datasheet: 40 bits on one wire, told apart by how long the line stays high. */
export const humiditySensor: PartModel = {
  name: "dht11",
  pins: ["vcc", "data", "ground"],
  outputs: ["data"],
  settings: {},
  currents: "Its pull-up of 10 kΩ. The wiring check uses the most its record says it draws.",
  leavesOut: [
    "What it senses: a run sets the temperature from 0 to 50 °C, and the humidity stays at 40%.",
    "The second that it needs between two readings.",
  ],
  start(around) {
    around.add({ kind: "resistor", a: around.net("vcc"), b: around.net("data"), ohms: 10_000 });
    let celsius = 25;
    let lowSince: number | undefined;
    let sending = false;
    const send = () => {
      const after = around.after;
      if (!after) return around.unsure(`openform cannot time the signal of ${around.name} on this board.`);
      const bytes = [40, 0, celsius, 0];
      bytes.push(bytes.reduce((a, b) => a + b, 0) & 0xff);
      /** How long the line stays low and high, in turn, in µs. */
      const times = [80, 80];
      for (const byte of bytes) {
        for (let bit = 7; bit >= 0; bit--) times.push(50, (byte >> bit) & 1 ? 70 : 27);
      }
      times.push(50);
      sending = true;
      const step = (n: number) => {
        around.hold("data", n < times.length && n % 2 === 0 ? 0 : undefined);
        if (n >= times.length) sending = false;
        else after((times[n] as number) * MICRO, () => step(n + 1));
      };
      after(30 * MICRO, () => step(0));
    };
    return {
      input(input) {
        if (input.input === "dial") celsius = Math.round(input.share * 50);
      },
      changed() {
        if (sending || around.powered !== true) return;
        const { volts } = around.volts("data");
        const low = volts !== undefined && volts - (around.volts("ground").volts ?? 0) < 1;
        if (low) lowSince ??= around.seconds;
        else {
          if (lowSince !== undefined && around.seconds - lowSince >= ASK) send();
          lowSince = undefined;
        }
      },
      read: () => ({ kind: "text", text: `${celsius} °C and 40% humidity` }),
    };
  },
};
