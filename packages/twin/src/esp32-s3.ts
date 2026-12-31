// An ESP32-S3 or ESP32-C3 on a board. esp32sim runs its processors as WebAssembly (esp32-s3/src/lib.rs), and this file joins its pins to the twin.
import { ESP32_C3_LEVELS, ESP32_C3_NUMBERS, ESP32_S3_LEVELS, ESP32_S3_NUMBERS } from "./board.ts";
import type { Chip, Drive, I2cBus, SpiBus } from "./chip.ts";
import { Phone } from "./phone.ts";
import { UsbComputer } from "./usb.ts";

/** The chips that this file runs, by the `twin_model` of their boards. */
const CHIPS = {
  "esp32-s3": { name: "ESP32-S3", hz: 240_000_000, numbers: ESP32_S3_NUMBERS, levels: ESP32_S3_LEVELS, image: 9 },
  "esp32-c3": { name: "ESP32-C3", hz: 160_000_000, numbers: ESP32_C3_NUMBERS, levels: ESP32_C3_LEVELS, image: 5 },
};
export type EspModel = keyof typeof CHIPS;
export const isEspModel = (model: string | null | undefined): model is EspModel => !!model && model in CHIPS;
/** An app for this chip starts so, and the file of a whole flash starts with its bootloader. */
const IMAGE = 0xe9;

/** What openform's own layer over esp32sim gives. */
interface Layer {
  memory: WebAssembly.Memory;
  __indirect_function_table: WebAssembly.Table;
  room(length: number): number;
  start(rom: number, romLength: number, flash: number, flashLength: number): number;
  run(cycles: number): number;
  cycles(): number;
  drive(pin: number): number;
  unseen(pin: number): number;
  put(pin: number, level: number): void;
  receive(text: number, length: number): void;
  printed(port: number): number;
  printed_at(port: number): number;
  starts(): number;
  join(text: number, length: number): void;
  ask(text: number, length: number): void;
  answered(): number;
  answered_at(): number;
  hung_up(): number;
  wifi(): number;
  network(): number;
  network_at(): number;
}

export interface ChipFiles {
  /** The emulator, as WebAssembly. */
  chip: BufferSource;
  /** The chip's own start-up code, from its maker. */
  rom: Uint8Array;
}

const files = new Map<EspModel, { module: WebAssembly.Module; rom: Uint8Array }>();

/** Gives a chip its two files. Call it once before the first of its kind. */
export async function loadEsp32(model: EspModel, read: () => Promise<ChipFiles>) {
  if (files.has(model)) return;
  const { chip, rom } = await read();
  files.set(model, { module: await WebAssembly.compile(chip), rom });
}
export const loadEsp32S3 = (read: () => Promise<ChipFiles>) => loadEsp32("esp32-s3", read);

/**
 * The chip's start-up code prints everything on its serial port and on USB. A
 * user reads it once: text on one port that repeats the other is left out,
 * until the two differ for the first time.
 */
export class TwoPorts {
  #same = true;
  /** What one port has said and the other has not said yet. */
  #ahead: { port: number; bytes: number[] } = { port: 0, bytes: [] };
  /** The line that is being left out now. It was the program's own if the two turn out to differ. */
  #left: number[] = [];

  take(port: number, bytes: Uint8Array): number[] {
    const out: number[] = [];
    for (const byte of bytes) {
      if (!this.#same) out.push(byte);
      else if (this.#ahead.port === port || this.#ahead.bytes.length === 0) {
        if (this.#ahead.port !== port) this.#left = [];
        this.#ahead.port = port;
        this.#ahead.bytes.push(byte);
        out.push(byte);
        // A program that only ever uses one of the two.
        if (this.#ahead.bytes.length > 4096) this.#same = false;
      } else if (this.#ahead.bytes[0] === byte) {
        this.#ahead.bytes.shift();
        this.#left.push(byte);
        if (byte === 10) this.#left = [];
      } else {
        this.#same = false;
        out.push(...this.#left, byte);
      }
    }
    return out;
  }
}

const WIFI = [undefined, "password", "joining", "joined", "wrong_password"] as const;

const DRIVES: readonly Drive[] = ["off", "pulled_down", "pulled_up", "low", "high"];

/** Machine code that the emulator makes while it runs. It goes into the emulator's own table. */
function maker(layer: () => Layer) {
  const free: number[] = [];
  return {
    host_jit_compile(at: number, length: number) {
      try {
        const { memory, __indirect_function_table: table } = layer();
        const module = new WebAssembly.Module(new Uint8Array(memory.buffer, at, length).slice());
        const { exports } = new WebAssembly.Instance(module, { env: { memory, table } });
        const place = free.pop() ?? table.grow(1);
        table.set(place, exports.run);
        return place;
      } catch {
        // It then goes on without, slower.
        return 0;
      }
    },
    host_jit_release(place: number) {
      layer().__indirect_function_table.set(place, null);
      free.push(place);
    },
  };
}

export class Esp32 implements Chip {
  readonly pins: readonly string[];
  readonly levels: Chip["levels"];
  /** Only the S3 is a USB device by itself. The C3's USB port is a serial port. */
  readonly usb: UsbComputer | undefined;
  readonly #model: EspModel;
  readonly #of: (typeof CHIPS)[EspModel];
  readonly phone = new Phone({
    now: () => {
      const layer = this.#layer;
      const state = WIFI[layer.wifi()];
      if (!state) return;
      const name = new Uint8Array(layer.memory.buffer, layer.network_at(), layer.network()).slice();
      return { network: new TextDecoder().decode(name), state };
    },
    join: (password) => {
      const bytes = new TextEncoder().encode(password);
      this.#layer.join(this.#give(bytes), bytes.length);
    },
    ask: (request) => this.#layer.ask(this.#give(request), request.length),
    answered: () => this.#layer.answered(),
    answer: () => {
      const layer = this.#layer;
      const bytes = new Uint8Array(layer.memory.buffer, layer.answered_at(), layer.answered()).slice();
      return { bytes, closed: layer.hung_up() !== 0 };
    },
  });
  bus: I2cBus | undefined;
  spi: SpiBus | undefined;
  onDrive: (pin: string) => void = () => {};
  onSerial: (byte: number) => void = () => {};
  onAnalogRead: (pin: string) => void = () => {};
  readonly #layer: Layer;
  readonly #volts = new Map<number, number>();
  readonly #levels = new Map<number, number>();
  #ports = new TwoPorts();
  #starts = 0;
  #why = "";

  /** The whole flash in one file, as `arduino-cli` and `esptool merge-bin` make it. */
  constructor(model: EspModel, flash: Uint8Array) {
    this.#model = model;
    this.#of = CHIPS[model];
    const { name, numbers } = this.#of;
    this.pins = numbers.map((n) => `io${n}`);
    this.levels = this.#of.levels;
    if (model === "esp32-s3") this.usb = new UsbComputer();
    const own = files.get(model);
    if (!own) throw new Error(`The simulated ${name} is not loaded yet.`);
    checkFlash(flash, this.#of);
    const layer: Layer = new WebAssembly.Instance(own.module, {
      env: maker(() => layer),
      twin: {
        driven: (pin: number) => {
          if (numbers.includes(pin)) this.onDrive(`io${pin}`);
        },
        measured: (pin: number) => {
          this.onAnalogRead(`io${pin}`);
          return this.#volts.get(pin) ?? Number.NaN;
        },
        failed: (at: number, length: number) => {
          this.#why = new TextDecoder().decode(new Uint8Array(layer.memory.buffer, at, length));
        },
        connect: (data: number, clock: number, address: number, write: number) =>
          Number(this.bus?.connect(address, write !== 0, { data: `io${data}`, clock: `io${clock}` }) ?? false),
        write: (byte: number) => Number(this.bus?.write(byte) ?? false),
        read: () => this.bus?.read() ?? 0xff,
        stop: () => this.bus?.stop(),
        sent: (data: number, clock: number, selects: number, at: number, length: number) =>
          this.spi?.send(new Uint8Array(layer.memory.buffer, at, length).slice(), {
            data: named(data),
            clock: named(clock),
            selects: named(selects),
          }),
        usb: (kind: number, at: number, length: number) =>
          this.usb?.hears(kind, new Uint8Array(layer.memory.buffer, at, length).slice()),
      },
    }).exports as unknown as Layer;
    this.#layer = layer;
    const { rom } = own;
    this.#check(layer.start(this.#give(rom), rom.length, this.#give(flash), flash.length));
  }

  #give(bytes: Uint8Array) {
    const at = this.#layer.room(bytes.length);
    new Uint8Array(this.#layer.memory.buffer, at, bytes.length).set(bytes);
    return at;
  }

  #check(failed: number) {
    if (failed)
      throw new Error(
        `The simulated ${this.#of.name} stopped at ${this.seconds.toFixed(3)} s, because the simulation cannot follow this program. A real board may run it. (${this.#why})`,
      );
  }

  get seconds() {
    return this.#layer.cycles() / this.#of.hz;
  }

  runTo(seconds: number) {
    // The chip always finishes the piece that it is in, so that a run is the same
    // however the way there is cut up. It can be ahead of the twin by this much, and never behind.
    const piece = this.#of.hz / 1000;
    // A hair less, because a thousandth is no whole number to a computer.
    const end = Math.ceil((seconds * this.#of.hz) / piece - 1e-6) * piece;
    const layer = this.#layer;
    for (let next = Math.floor(layer.cycles() / piece + 1) * piece; next <= end; next += piece) {
      try {
        this.#check(layer.run(next));
      } catch (error) {
        // The emulator itself broke off, and has said why.
        if (error instanceof WebAssembly.RuntimeError) this.#check(1);
        throw error;
      }
      if (layer.starts() !== this.#starts) {
        this.#starts = layer.starts();
        this.#ports = new TwoPorts();
        this.phone.forget();
      }
      this.phone.tick();
      for (const port of [0, 1]) {
        const printed = new Uint8Array(layer.memory.buffer, layer.printed_at(port), layer.printed(port)).slice();
        for (const byte of this.#ports.take(port, printed)) this.onSerial(byte);
      }
    }
  }

  drive(pin: string): Drive {
    return DRIVES[this.#layer.drive(this.#number(pin))] ?? "off";
  }

  setVolts(pin: string, volts: number | undefined) {
    const n = this.#number(pin);
    if (volts === undefined) this.#volts.delete(n);
    else this.#volts.set(n, volts);
    let level = 2;
    if (volts !== undefined) {
      if (volts >= this.levels.highAbove) level = 1;
      else if (volts <= this.levels.lowBelow) level = 0;
      // Between the two the datasheet promises nothing, so the pin keeps what it read last.
      else return;
    }
    if (this.#levels.get(n) === level) return;
    this.#levels.set(n, level);
    this.#layer.put(n, level);
  }

  sendSerial(text: string) {
    const bytes = new TextEncoder().encode(text);
    this.#layer.receive(this.#give(bytes), bytes.length);
  }

  leavesOut() {
    const lost = this.#of.numbers.filter((n) => this.#layer.unseen(n)).map((n) => `io${n}`);
    const unfollowed =
      lost.length > 0
        ? [
            `The sketch uses PWM on ${lost.join(", ")} in a way that the simulation cannot follow, so its wire gets nothing.`,
          ]
        : [];
    if (this.#model === "esp32-c3") {
      return [
        "This simulated ESP32-C3 has not been compared with a real board. How long it calculates is only roughly right, and so is what it measures near the top of its range.",
        "Its SPI sends faster here than on a real board.",
        "The only Wi-Fi is the board's own network (WiFi.softAP), with one phone that opens its web pages on port 80. It runs no JavaScript, and there is no HTTPS or WebSocket. A board that joins another network finds none, and there is no Bluetooth. Sleep and the power that the chip takes are left out.",
        "Its USB port carries only what is printed, so the board cannot be a keyboard or another USB device.",
        "An input pin with nothing wired to it reads high, where a real one reads chance. The twin notices this only when the sketch measures the voltage on a pin.",
        ...unfollowed,
      ];
    }
    return [
      "This simulated ESP32-S3 has not been compared with a real board yet. How long it calculates is only roughly right, and so is what it measures above 2.9 V.",
      "Of its SPI controllers only the first works, which Arduino calls FSPI and uses by itself. It sends faster here than on a real board.",
      "The only Wi-Fi is the board's own network (WiFi.softAP), with one phone that opens its web pages on port 80. It runs no JavaScript, and there is no HTTPS or WebSocket. A board that joins another network finds none, and there is no Bluetooth. Sound, touch pins, sleep and the power that the chip takes are left out.",
      "An input pin with nothing wired to it reads high, where a real one reads chance. The twin notices this only when the sketch measures the voltage on a pin.",
      ...(this.usb?.now()
        ? [
            "The computer at the other end of the USB cable is openform's own model of USB, and has not been compared with a real board. A real computer may refuse the device.",
            "That computer has a US keyboard, so with another one some keys give other letters. It sends nothing back, so the light of Caps Lock and text over the same cable are left out.",
          ]
        : []),
      ...unfollowed,
    ];
  }

  #number(pin: string) {
    const n = Number(/^io(\d+)$/.exec(pin)?.[1]);
    if (!this.#of.numbers.includes(n)) throw new Error(`The ${this.#of.name} has no pin "${pin}".`);
    return n;
  }

  tick() {}
}

export class Esp32S3 extends Esp32 {
  constructor(flash: Uint8Array) {
    super("esp32-s3", flash);
  }
}

/** The pins of a mask, which has more bits than a computer's own whole numbers take. */
export const named = (mask: number) =>
  ESP32_S3_NUMBERS.filter((n) => Math.floor(mask / 2 ** n) % 2 === 1).map((n) => `io${n}`);

function checkFlash(flash: Uint8Array, { name, image }: (typeof CHIPS)[EspModel]) {
  const wrong = (why: string) => {
    throw new Error(`The firmware cannot be read: ${why}`);
  };
  if (flash[0] !== IMAGE)
    wrong("it does not start with a bootloader. It must be the merged .bin file of the whole flash.");
  const chip = (flash[12] ?? 0) | ((flash[13] ?? 0) << 8);
  if (chip !== image) wrong(`it was built for another chip than the ${name}. Build the sketch for the ${name}.`);
  if (flash[0x8000] !== 0xaa || flash[0x8001] !== 0x50)
    wrong(
      "the file has only a part of the flash. It must be the merged .bin file, with the bootloader and the partition table.",
    );
}
