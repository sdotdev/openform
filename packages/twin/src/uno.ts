// An Arduino Uno R3. avr8js runs the ATmega328P, and this file connects its clock, pins, serial port and I2C.
import {
  ADCMuxInputType,
  AVRADC,
  AVRClock,
  AVREEPROM,
  AVRIOPort,
  AVRSPI,
  AVRTimer,
  AVRTWI,
  AVRUSART,
  AVRWatchdog,
  adcConfig,
  avrInstruction,
  CPU,
  clockConfig,
  EEPROMMemoryBackend,
  eepromConfig,
  PinState,
  portBConfig,
  portCConfig,
  portDConfig,
  spiConfig,
  timer0Config,
  timer1Config,
  timer2Config,
  twiConfig,
  usart0Config,
  watchdogConfig,
} from "avr8js";
import { UNO_LEVELS, UNO_PLACES } from "./board.ts";
import type { Chip, Drive, I2cBus, SpiBus } from "./chip.ts";

const HZ = 16_000_000;
const FLASH_BYTES = 32 * 1024;

export function readHex(hex: string): Uint8Array {
  const flash = new Uint8Array(FLASH_BYTES).fill(0xff);
  let base = 0;
  let bytes = 0;
  for (const [index, raw] of hex.split("\n").entries()) {
    const line = raw.trim();
    if (!line) continue;
    const wrong = (why: string) => new Error(`The firmware cannot be read: line ${index + 1} ${why}.`);
    if (!/^:([0-9a-f]{2}){5,}$/i.test(line)) throw wrong("is not in Intel HEX format");
    const record = Uint8Array.from(line.slice(1).match(/../g) ?? [], (pair) => Number.parseInt(pair, 16));
    const [count = 0, high = 0, low = 0, type = 0] = record;
    if (record.length !== count + 5) throw wrong("has the wrong length");
    if (record.reduce((sum, byte) => sum + byte, 0) & 0xff) throw wrong("has a bad checksum");
    const data = record.subarray(4, 4 + count);
    if (type === 1) {
      if (bytes === 0) throw new Error("The firmware is empty. Build the sketch again.");
      return flash;
    }
    if (type === 2 || type === 4) base = (((data[0] ?? 0) << 8) | (data[1] ?? 0)) * (type === 2 ? 16 : 65536);
    if (type !== 0) continue;
    const address = base + ((high << 8) | low);
    if (address + count > FLASH_BYTES) throw wrong("does not fit in the Uno's 32 KB");
    flash.set(data, address);
    bytes += count;
  }
  throw new Error("The firmware cannot be read: the file has no end, so part of it may be missing.");
}

const DRIVES: Record<PinState, Drive> = {
  [PinState.Low]: "low",
  [PinState.High]: "high",
  [PinState.Input]: "off",
  [PinState.InputPullUp]: "pulled_up",
};

export class Uno implements Chip {
  readonly pins = [...UNO_PLACES.keys()];
  readonly levels = UNO_LEVELS;
  bus: I2cBus | undefined;
  spi: SpiBus | undefined;
  onDrive: (pin: string) => void = () => {};
  onSerial: (byte: number) => void = () => {};
  onAnalogRead: (pin: string) => void = () => {};
  readonly #cpu: CPU;
  readonly #ports: readonly [AVRIOPort, AVRIOPort, AVRIOPort];
  readonly #adc: AVRADC;
  readonly #usart: AVRUSART;
  readonly #waiting: number[] = [];
  readonly #told = new Map<string, Drive>();

  constructor(hex: string) {
    this.#cpu = new CPU(new Uint16Array(readHex(hex).buffer));
    const cpu = this.#cpu;
    this.#ports = [new AVRIOPort(cpu, portDConfig), new AVRIOPort(cpu, portBConfig), new AVRIOPort(cpu, portCConfig)];
    const clock = new AVRClock(cpu, HZ, clockConfig);
    new AVRWatchdog(cpu, watchdogConfig, clock);
    for (const config of [timer0Config, timer1Config, timer2Config]) new AVRTimer(cpu, config);
    new AVREEPROM(cpu, new EEPROMMemoryBackend(1024), eepromConfig);
    this.#connectSpi(new AVRSPI(cpu, spiConfig, HZ));
    this.#adc = new AVRADC(cpu, adcConfig);
    const convert = this.#adc.onADCRead;
    this.#adc.onADCRead = (input) => {
      const pin = input.type === ADCMuxInputType.SingleEnded ? `a${input.channel}` : "";
      if (UNO_PLACES.has(pin)) this.onAnalogRead(pin);
      convert(input);
    };
    this.#usart = new AVRUSART(cpu, usart0Config, HZ);
    this.#usart.onByteTransmit = (byte) => this.onSerial(byte);
    this.#usart.onRxComplete = () => this.#feedSerial();
    this.#connectI2c(new AVRTWI(cpu, twiConfig, HZ));

    for (const [index, port] of this.#ports.entries()) {
      const mine = this.pins.filter((pin) => UNO_PLACES.get(pin)?.port === index);
      port.addListener(() => this.#tellChanges(mine));
    }
  }

  #tellChanges(pins: readonly string[]) {
    for (const pin of pins) {
      const drive = this.drive(pin);
      if (drive === (this.#told.get(pin) ?? "off")) continue;
      this.#told.set(pin, drive);
      this.onDrive(pin);
    }
  }

  /** Each byte takes as long as it does on the wire: eight bits and the answer. */
  #connectI2c(twi: AVRTWI) {
    const after = (bits: number, done: () => void) =>
      this.#cpu.addClockEvent(done, Math.round((bits * HZ) / twi.sclFrequency));
    twi.eventHandler = {
      start: () => after(1, () => twi.completeStart()),
      stop: () => {
        this.bus?.stop();
        after(1, () => twi.completeStop());
      },
      connectToSlave: (address, write) =>
        after(9, () => twi.completeConnect(this.bus?.connect(address, write, { data: "a4", clock: "a5" }) ?? false)),
      writeByte: (byte) => after(9, () => twi.completeWrite(this.bus?.write(byte) ?? false)),
      readByte: () => after(9, () => twi.completeRead(this.bus?.read() ?? 0xff)),
    };
  }

  #connectSpi(spi: AVRSPI) {
    // Its hardware only reaches the wires of pins that the sketch made outputs.
    const wire = (pin: string) => (["high", "low"].includes(this.drive(pin)) ? [pin] : []);
    spi.onTransfer = (byte) => {
      if (!spi.isMaster) return 0xff;
      const flip = (value: number) => {
        if (spi.dataOrder !== "lsbFirst") return value;
        let turned = 0;
        for (let bit = 0; bit < 8; bit++) turned |= ((value >> bit) & 1) << (7 - bit);
        return turned;
      };
      const wires = { data: wire("d11"), clock: wire("d13"), selects: [], replies: ["d12"] };
      return flip(this.spi?.send(Uint8Array.of(flip(byte)), wires) ?? 0xff);
    };
  }

  get seconds() {
    return this.#cpu.cycles / HZ;
  }

  #off = false;

  power(on: boolean) {
    this.#off = !on;
    const cpu = this.#cpu;
    // The chip's registers go back to nought, so that every pin lets go, and the program starts again.
    cpu.data.fill(0, 0x20, 0x100);
    cpu.reset();
    this.#waiting.length = 0;
    this.#tellChanges(this.pins);
  }

  runTo(seconds: number) {
    const end = Math.round(seconds * HZ);
    const cpu = this.#cpu;
    // Without power no instruction runs, and time goes on.
    while (this.#off && cpu.cycles < end) {
      cpu.cycles = end;
      cpu.tick();
    }
    while (cpu.cycles < end) {
      avrInstruction(cpu);
      cpu.tick();
    }
  }

  after(seconds: number, what: () => void) {
    this.#cpu.addClockEvent(what, Math.max(1, Math.round(seconds * HZ)));
  }

  drive(pin: string): Drive {
    const place = UNO_PLACES.get(pin);
    if (!place) throw new Error(`The Uno has no pin "${pin}".`);
    return DRIVES[this.#ports[place.port].pinState(place.bit)];
  }

  setVolts(pin: string, volts: number | undefined) {
    const place = UNO_PLACES.get(pin);
    if (!place || volts === undefined) return;
    if (place.port === 2) this.#adc.channelValues[place.bit] = volts;
    // Between the two levels the datasheet promises nothing, so the pin keeps what it read last.
    if (volts >= this.levels.highAbove) this.#ports[place.port].setPin(place.bit, true);
    else if (volts <= this.levels.lowBelow) this.#ports[place.port].setPin(place.bit, false);
  }

  sendSerial(text: string) {
    this.#waiting.push(...new TextEncoder().encode(text));
  }

  tick() {
    // A watchdog reset lets go of every pin, and avr8js does not say so.
    this.#tellChanges(this.pins);
    if (!this.#usart.rxBusy) this.#feedSerial();
  }

  /** The chip refuses a byte until the sketch has called Serial.begin, so it is tried again later. */
  #feedSerial() {
    const next = this.#waiting[0];
    if (next !== undefined && this.#usart.writeByte(next)) this.#waiting.shift();
  }

  leavesOut() {
    return [
      "An input pin with nothing wired to it keeps what it read last, where a real one reads chance. The twin notices this only when the sketch measures the voltage on a pin.",
      "With analogWrite, pins 5 and 6 are on for 1 part in 256 less than on a real Uno.",
    ];
  }

  /** All of its memory, to compare two runs. */
  memory(): Uint8Array {
    return this.#cpu.data.slice();
  }
}
