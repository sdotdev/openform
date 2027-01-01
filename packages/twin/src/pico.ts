// A Raspberry Pi Pico. rp2040js runs the RP2040's first core, and this file connects its clock, pins, USB serial, I2C and SPI.
import { GPIOPinState, I2CMode, RP2040, USBCDC } from "rp2040js";
import { PICO_LEVELS, PICO_NUMBERS } from "./board.ts";
import type { Chip, Drive, I2cBus, SpiBus } from "./chip.ts";

const FLASH_BYTES = 2 * 1024 * 1024;
const FLASH_AT = 0x1000_0000;
/** The RP2040's function numbers in GPIOx_CTRL. */
const SPI = 1;
const I2C = 3;
const BY_HAND = 5;
/** The bit of IC_RAW_INTR_STAT that says there is nothing left to send. */
const TX_EMPTY = 1 << 4;
/** The PIOs run in pieces of this many cycles of the chip's clock, so that a counting loop can be run in one go. */
const PIO_BATCH = 200;

type Clock = RP2040["clock"] & { readonly nanosToNextAlarm: number; tick(nanos: number): void };

interface Machine {
  readonly clockDivInt: number;
  readonly clockDivFrac: number;
  readonly cycles: number;
  readonly pc: number;
  x: number;
  y: number;
}

/**
 * Runs a loop that only counts down in one go, and gives the cycles that it took. `Servo` and `tone` spend nearly all
 * their time in one, and step by step the simulation would run far behind.
 */
function skip(machine: Machine, code: Uint32Array, owed: number): number {
  const at = (n: number) => code[n & 31] ?? 0;
  const here = at(machine.pc);
  if (here >>> 13 !== 0) return 0;
  const condition = (here >> 5) & 7;
  const to = here & 31;
  // `jmp x--` or `jmp y--` to itself.
  if (to === machine.pc && (condition === 2 || condition === 4)) {
    const each = 1 + ((here >> 8) & 31);
    const register = condition === 2 ? "x" : "y";
    const times = Math.min(machine[register] >>> 0, Math.floor(owed / each));
    machine[register] = (machine[register] >>> 0) - times;
    return times * each;
  }
  // The loop of `Servo`: `jmp x!=y` to a `nop`, and `jmp y--` back.
  const back = at(to + 1);
  // Only without delays or side-set, which would make a turn longer than three cycles or move a pin.
  if (condition !== 5 || here & 0x1f00 || at(to) !== 0xa042 || back !== (0x80 | machine.pc)) return 0;
  const times = Math.min((machine.y >>> 0) - (machine.x >>> 0), Math.floor(owed / 3));
  if (times <= 0) return 0;
  machine.y = (machine.y >>> 0) - times;
  return times * 3;
}

let rom: Uint32Array | undefined;

/** Reads the chip's start-up code once, before the first Pico is made. */
export async function loadPico(file: () => Promise<Uint8Array>) {
  rom ??= new Uint32Array((await file()).slice().buffer);
}

const DRIVES: Record<GPIOPinState, Drive> = {
  [GPIOPinState.Low]: "low",
  [GPIOPinState.High]: "high",
  [GPIOPinState.Input]: "off",
  [GPIOPinState.InputPullUp]: "pulled_up",
  [GPIOPinState.InputPullDown]: "pulled_down",
  [GPIOPinState.InputBusKeeper]: "off",
};

const number = new Map(PICO_NUMBERS.map((n) => [`gp${n}`, n]));

export class Pico implements Chip {
  readonly pins = [...number.keys()];
  readonly levels = PICO_LEVELS;
  bus: I2cBus | undefined;
  spi: SpiBus | undefined;
  onDrive: (pin: string) => void = () => {};
  onSerial: (byte: number) => void = () => {};
  onAnalogRead: (pin: string) => void = () => {};
  readonly #mcu = new RP2040();
  /** rp2040js's own clock, of which its types show only half. */
  readonly #clock = this.#mcu.clock as Clock;
  readonly #usb: USBCDC;
  readonly #waiting: number[] = [];
  readonly #told = new Map<string, Drive>();
  /** Clock cycles that each PIO state machine still has to use. */
  readonly #owed = new Float64Array(8);
  #connected = false;
  #behind = 0;
  /** The pins that the sketch gave to I2C at some time. */
  readonly #i2cPins = new Set<number>();
  /** For each SDA pin that the processor drives by hand: the lines as they were, and the bits so far. */
  readonly #byHand = new Map<number, { data: boolean; clock: boolean; bits: number; byte: number; on: boolean }>();
  #halted = false;

  constructor(firmware: Uint8Array) {
    if (!rom) throw new Error("The simulated Pico is not loaded.");
    if (firmware.length === 0) throw new Error("The firmware is empty. Build the sketch again.");
    if (firmware.length > FLASH_BYTES) throw new Error("The firmware does not fit in the Pico's 2 MB.");
    const mcu = this.#mcu;
    const quiet = () => {};
    mcu.logger = { debug: quiet, info: quiet, warn: quiet, error: quiet };
    mcu.loadBootrom(rom);
    mcu.flash.fill(0xff);
    mcu.flash.set(firmware);
    // The second boot stage at the start of the flash sets up the rest.
    mcu.core.PC = FLASH_AT;
    mcu.onBreak = () => {
      this.#halted = true;
    };
    // rp2040js would run the PIOs on the computer's own timers. They run on the chip's clock here, so a run repeats.
    for (const pio of mcu.pio) pio.run = quiet;

    this.#usb = new USBCDC(mcu.usbCtrl);
    this.#usb.onDeviceConnected = () => {
      this.#connected = true;
    };
    this.#usb.onSerialData = (bytes) => {
      for (const byte of bytes) this.onSerial(byte);
    };

    mcu.adc.channelValues.fill(0);
    // The chip's own thermometer reads 27 °C.
    mcu.adc.channelValues[4] = Math.round((0.706 / 3.3) * 4095);
    const convert = mcu.adc.onADCRead;
    mcu.adc.onADCRead = (channel) => {
      if (channel < 3) this.onAnalogRead(`gp${26 + channel}`);
      convert(channel);
    };
    this.#connectI2c();
    this.#connectSpi();
    for (const [pin, n] of number) {
      mcu.gpio[n]?.addListener(() => {
        this.#tell(pin);
        this.#watchByHand(n);
      });
    }
  }

  #tell(pin: string) {
    const drive = this.drive(pin);
    if (drive === (this.#told.get(pin) ?? "off")) return;
    this.#told.set(pin, drive);
    this.onDrive(pin);
  }

  /**
   * `Wire` asks whether anything is at an address, as `endTransmission` with no bytes does, by moving the two pins
   * itself. Only that question is read here: the address, and the answer to it.
   */
  #watchByHand(changed: number) {
    const gpio = this.#mcu.gpio;
    if (gpio[changed]?.functionSelect === I2C) this.#i2cPins.add(changed);
    const sda = changed - (changed % 2);
    const [dataPin, clockPin] = [gpio[sda], gpio[sda + 1]];
    if (!dataPin || !clockPin || !this.#i2cPins.has(sda) || !this.#i2cPins.has(sda + 1)) return;
    if (dataPin.functionSelect !== BY_HAND || clockPin.functionSelect !== BY_HAND) return;
    const data = dataPin.value !== GPIOPinState.Low;
    const clock = clockPin.value !== GPIOPinState.Low;
    const seen = this.#byHand.get(sda) ?? { data: true, clock: true, bits: 0, byte: 0, on: false };
    this.#byHand.set(sda, seen);
    if (seen.clock && clock && seen.data !== data) {
      // Data that moves while the clock is high starts or ends a transfer.
      if (!data) Object.assign(seen, { bits: 0, byte: 0, on: true });
      else if (seen.on) {
        seen.on = false;
        this.bus?.stop();
        dataPin.setInputValue(true);
      }
    } else if (seen.on && !seen.clock && clock) {
      if (seen.bits < 8) seen.byte = (seen.byte << 1) | (data ? 1 : 0);
      else if (seen.bits === 8) {
        const wires = { data: `gp${sda}`, clock: `gp${sda + 1}` };
        if (this.bus?.connect(seen.byte >> 1, (seen.byte & 1) === 0, wires)) dataPin.setInputValue(false);
      }
      seen.bits++;
    }
    Object.assign(seen, { data, clock });
  }

  /** The pins that the sketch gave to a peripheral, of those that can carry this signal of it. */
  #pinsFor(peripheral: number, can: (n: number) => boolean) {
    return this.pins.filter((pin) => {
      const n = number.get(pin) ?? 0;
      return can(n) && this.#mcu.gpio[n]?.functionSelect === peripheral;
    });
  }

  /** Each byte takes as long as it does on the wire: eight bits and the answer. */
  #connectI2c() {
    const mcu = this.#mcu;
    for (const [index, i2c] of mcu.i2c.entries()) {
      let then = () => {};
      const alarm = mcu.clock.createAlarm(() => then());
      const after = (bits: number, done: () => void) => {
        then = done;
        alarm.schedule((bits * (i2c.sclLowPeriod + i2c.sclHighPeriod) * 1e9) / mcu.clkSys);
      };
      // SDA and SCL of the two controllers take turns along the pins, four at a time.
      const wire = (place: number) => this.#pinsFor(I2C, (n) => n % 4 === index * 2 + place)[0] ?? "";
      i2c.onStart = () => after(1, () => i2c.completeStart());
      i2c.onStop = () => {
        this.bus?.stop();
        after(1, () => i2c.completeStop());
      };
      i2c.onConnect = (address, mode) =>
        after(9, () => {
          const wires = { data: wire(0), clock: wire(1) };
          const ack = this.bus?.connect(address, mode === I2CMode.Write, wires) ?? false;
          i2c.completeConnect(ack);
          // The chip empties what waits to be sent when nothing answers. rp2040js does not say so, and the sketch waits.
          if (!ack) (i2c as unknown as { setInterrupts(mask: number): void }).setInterrupts(TX_EMPTY);
        });
      i2c.onWriteByte = (byte) => after(9, () => i2c.completeWrite(this.bus?.write(byte) ?? false));
      i2c.onReadByte = () => after(9, () => i2c.completeRead(this.bus?.read() ?? 0xff));
    }
  }

  #connectSpi() {
    const mcu = this.#mcu;
    for (const [index, spi] of mcu.spi.entries()) {
      // SPI0 has GP0 to GP7 and GP16 to GP23, and SPI1 the rest. In each four: receive, select, clock, send.
      const signal = (place: number) => this.#pinsFor(SPI, (n) => (n >> 3) % 2 === index && n % 4 === place);
      let reply = 0;
      const alarm = mcu.clock.createAlarm(() => spi.completeTransmit(reply));
      spi.onTransmit = (value) => {
        const bits = spi.dataBits;
        const bytes = bits > 8 ? Uint8Array.of(value >> 8, value & 0xff) : Uint8Array.of(value);
        const wires = {
          data: signal(3),
          clock: signal(2),
          selects: signal(1).filter((pin) => this.drive(pin) === "low"),
          replies: signal(0),
        };
        reply = this.spi?.send(bytes, wires) ?? (1 << bits) - 1;
        alarm.schedule((bits * 1e9) / (spi.clockFrequency || 1e6));
      };
    }
  }

  get seconds() {
    return this.#mcu.clock.nanos / 1e9;
  }

  /** Runs the PIO state machines for so many cycles of the chip's clock, each at its own divided speed. */
  #runPio(cycles: number) {
    for (const [block, pio] of this.#mcu.pio.entries()) {
      if (pio.stopped) continue;
      for (const [index, machine] of pio.machines.entries()) {
        if (!machine.enabled) continue;
        // All of these are there, which the types do not say.
        const inside = machine as unknown as Machine;
        const slot = block * 4 + index;
        const divider = (inside.clockDivInt || 65536) + inside.clockDivFrac / 256;
        let owed = (this.#owed[slot] ?? 0) + cycles / divider;
        while (owed >= 1) {
          owed -= skip(inside, pio.instructions, owed);
          if (owed < 1) break;
          const before = inside.cycles;
          machine.step();
          // A step that only waits counts nothing. It gets nothing until the processor runs again.
          if (machine.waiting) owed = 0;
          else owed -= inside.cycles - before || 1;
          pio.checkChangedPins();
        }
        this.#owed[slot] = owed;
      }
    }
  }

  runTo(seconds: number) {
    const mcu = this.#mcu;
    const clock = this.#clock;
    const end = seconds * 1e9;
    while (clock.nanos < end) {
      const cycle = 1e9 / mcu.clkSys;
      const pio = mcu.pio.some((block) => !block.stopped);
      if (mcu.core.waiting || this.#halted) {
        // Asleep: nothing happens until the next alarm.
        const next = clock.nanosToNextAlarm || Number.POSITIVE_INFINITY;
        const nanos = Math.min(next, end - clock.nanos, pio ? PIO_BATCH * cycle : Number.POSITIVE_INFINITY);
        if (pio) this.#runPio(nanos / cycle);
        clock.tick(nanos);
      } else {
        const cycles = mcu.core.executeInstruction();
        if (pio) this.#behind += cycles;
        if (this.#behind >= PIO_BATCH) {
          this.#runPio(this.#behind);
          this.#behind = 0;
        }
        clock.tick(cycles * cycle);
      }
    }
  }

  after(seconds: number, what: () => void) {
    this.#mcu.clock.createAlarm(what).schedule(Math.max(1, seconds * 1e9));
  }

  drive(pin: string): Drive {
    const n = number.get(pin);
    const gpio = n === undefined ? undefined : this.#mcu.gpio[n];
    if (!gpio) throw new Error(`The Pico has no pin "${pin}".`);
    return DRIVES[gpio.value];
  }

  setVolts(pin: string, volts: number | undefined) {
    const n = number.get(pin);
    if (n === undefined || volts === undefined) return;
    if (n >= 26) this.#mcu.adc.channelValues[n - 26] = Math.round(Math.min(1, Math.max(0, volts / 3.3)) * 4095);
    // Between the two levels the datasheet promises nothing, so the pin keeps what it read last.
    if (volts >= this.levels.highAbove) this.#mcu.gpio[n]?.setInputValue(true);
    else if (volts <= this.levels.lowBelow) this.#mcu.gpio[n]?.setInputValue(false);
  }

  sendSerial(text: string) {
    this.#waiting.push(...new TextEncoder().encode(text));
  }

  tick() {
    if (!this.#connected) return;
    while (this.#waiting.length > 0 && !this.#usb.txFIFO.full) this.#usb.sendSerialByte(this.#waiting.shift() ?? 0);
  }

  leavesOut() {
    return [
      "The simulated Pico runs only the first of its two cores, so setup1 and loop1 do nothing.",
      "Serial is the Pico's USB port. What a sketch sends on Serial1 or Serial2 goes nowhere.",
      "Writing to the Pico's flash, and with it EEPROM.commit and LittleFS, is not simulated. Neither is a restart of the chip.",
      "An input pin with nothing wired to it keeps what it read last, where a real one reads chance.",
      ...(this.#halted ? ["The sketch stopped with a fault, and the simulated Pico ran nothing after it."] : []),
    ];
  }
}
