// An Arduino Uno: avr8js runs the ATmega328P, this file wires up its clock, ports and serial.
import {
  AVRClock, AVRIOPort, AVRTimer, AVRUSART, CPU, avrInstruction, clockConfig,
  portBConfig, portCConfig, portDConfig, timer0Config, timer1Config, timer2Config, usart0Config,
} from 'avr8js';

export const CLOCK_HZ = 16_000_000;

export function parseIntelHex(hex: string, size = 32 * 1024): Uint8Array {
  const bytes = new Uint8Array(size).fill(0xff);
  for (const [index, raw] of hex.split('\n').entries()) {
    const line = raw.trim();
    if (!line) continue;
    if (!/^:([0-9a-f]{2}){5,}$/i.test(line)) throw new Error(`line ${index + 1} is not Intel HEX`);
    const record = Uint8Array.from(line.slice(1).match(/../g)!, (pair) => parseInt(pair, 16));
    if (record.reduce((sum, b) => sum + b, 0) & 0xff) throw new Error(`line ${index + 1} has a bad checksum`);
    const type = record[3];
    if (type === 1) return bytes;
    if (type !== 0) continue; // The Uno's 32 KB needs no extended addresses.
    const address = (record[1]! << 8) | record[2]!;
    const data = record.subarray(4, 4 + record[0]!);
    if (address + data.length > size) throw new Error(`line ${index + 1} is outside the Uno's flash`);
    bytes.set(data, address);
  }
  throw new Error('the HEX file has no end record');
}

export class Uno {
  readonly cpu: CPU;
  serialOutput = '';
  private readonly ports: [AVRIOPort, AVRIOPort, AVRIOPort];
  private readonly usart: AVRUSART;
  private readonly serialInput: number[] = [];

  constructor(hex: string) {
    const flash = parseIntelHex(hex);
    this.cpu = new CPU(new Uint16Array(flash.buffer));
    this.ports = [
      new AVRIOPort(this.cpu, portDConfig),
      new AVRIOPort(this.cpu, portBConfig),
      new AVRIOPort(this.cpu, portCConfig),
    ];
    new AVRClock(this.cpu, CLOCK_HZ, clockConfig);
    for (const config of [timer0Config, timer1Config, timer2Config]) new AVRTimer(this.cpu, config);
    this.usart = new AVRUSART(this.cpu, usart0Config, CLOCK_HZ);
    this.usart.onByteTransmit = (byte) => { this.serialOutput += String.fromCharCode(byte); };
    this.usart.onRxComplete = () => this.feedSerial();
  }

  get seconds(): number {
    return this.cpu.cycles / CLOCK_HZ;
  }

  /** Calls back with the CPU cycle on every change of a digital pin (0 to 13). */
  onPinChange(pin: number, listener: (high: boolean, cycle: number) => void) {
    const port = this.ports[pin < 8 ? 0 : 1];
    const mask = 1 << (pin % 8);
    port.addListener((value, old) => {
      if ((value ^ old) & mask) listener((value & mask) !== 0, this.cpu.cycles);
    });
  }

  sendSerial(text: string) {
    for (const char of text) this.serialInput.push(char.charCodeAt(0));
    if (!this.usart.rxBusy) this.feedSerial();
  }

  private feedSerial() {
    // Refused until the sketch has called Serial.begin; run() tries again.
    const next = this.serialInput[0];
    if (next !== undefined && this.usart.writeByte(next)) this.serialInput.shift();
  }

  runUntil(cycle: number) {
    if (this.serialInput.length && !this.usart.rxBusy) this.feedSerial();
    const { cpu } = this;
    while (cpu.cycles < cycle) {
      avrInstruction(cpu);
      cpu.tick();
    }
  }
}
