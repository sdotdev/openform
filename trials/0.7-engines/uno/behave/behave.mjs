// Run two Uno firmware images in avr8js with the same inputs and compare what they do.
//   node behave.mjs <reference-hex-dir> <candidate-hex-dir> <report.json>
// "Same behaviour" means the same serial, I2C, SPI, EEPROM and pin events in the same
// order, each within TOLERANCE_US of the other image.
import { readFileSync, writeFileSync, readdirSync } from 'node:fs';
import { join, basename } from 'node:path';
import {
  CPU, avrInstruction, AVRIOPort, portBConfig, portCConfig, portDConfig, AVRTimer,
  timer0Config, timer1Config, timer2Config, AVRUSART, usart0Config, AVRTWI, twiConfig,
  AVRSPI, spiConfig, AVRADC, adcConfig, AVREEPROM, EEPROMMemoryBackend, AVRWatchdog,
  watchdogConfig, AVRClock, clockConfig, PinState,
} from 'avr8js';

const HZ = 16_000_000;
const SECONDS = 5;
const TOLERANCE_US = 100;

function loadHex(path) {
  const flash = new Uint8Array(0x8000).fill(0xff);
  for (const line of readFileSync(path, 'ascii').split(/\r?\n/)) {
    if (!line.startsWith(':') || line.slice(7, 9) !== '00') continue;
    const length = parseInt(line.slice(1, 3), 16);
    const address = parseInt(line.slice(3, 7), 16);
    for (let i = 0; i < length; i++) flash[address + i] = parseInt(line.slice(9 + i * 2, 11 + i * 2), 16);
  }
  return new Uint16Array(flash.buffer);
}

function run(path, sketch) {
  const cpu = new CPU(loadHex(path));
  const events = [];
  const log = (channel, value) => events.push({ channel, value, us: (cpu.cycles / HZ) * 1e6 });
  const ports = { B: new AVRIOPort(cpu, portBConfig), C: new AVRIOPort(cpu, portCConfig), D: new AVRIOPort(cpu, portDConfig) };
  new AVRTimer(cpu, timer0Config);
  new AVRTimer(cpu, timer1Config);
  new AVRTimer(cpu, timer2Config);
  new AVRClock(cpu, HZ, clockConfig);
  new AVRWatchdog(cpu, watchdogConfig, new AVRClock(cpu, HZ, clockConfig));
  const usart = new AVRUSART(cpu, usart0Config, HZ);
  usart.onByteTransmit = (byte) => log('serial', byte);

  const twi = new AVRTWI(cpu, twiConfig, HZ);
  twi.eventHandler = {
    start: () => twi.completeStart(),
    stop: () => twi.completeStop(),
    // One device answers, at 0x3C.
    connectToSlave: (address, write) => { log('i2c-address', address); twi.completeConnect(address === 0x3c && write); },
    writeByte: (byte) => { log('i2c-data', byte); twi.completeWrite(true); },
    readByte: () => twi.completeRead(0xff),
  };
  const spi = new AVRSPI(cpu, spiConfig, HZ);
  spi.onByte = (byte) => {
    log('spi', byte);
    cpu.addClockEvent(() => spi.completeTransfer(byte ^ 0x55), spi.transferCycles);
  };
  const adc = new AVRADC(cpu, adcConfig);
  adc.channelValues[0] = 3.3;
  const eeprom = new EEPROMMemoryBackend(1024);
  eeprom.memory[0] = 45;
  const writeByte = eeprom.writeMemory.bind(eeprom);
  eeprom.writeMemory = (address, value) => { log(`eeprom@${address}`, value); writeByte(address, value); };
  new AVREEPROM(cpu, eeprom);

  for (const [name, port] of Object.entries(ports)) {
    let last = [];
    port.addListener(() => {
      for (let pin = 0; pin < 8; pin++) {
        const state = port.pinState(pin);
        const level = state === PinState.High ? 1 : state === PinState.Low ? 0 : null;
        if (level !== null && level !== last[pin]) log(`P${name}${pin}`, level);
        last[pin] = level;
      }
    });
  }

  const at = (us, action) => cpu.addClockEvent(action, Math.round((us * HZ) / 1e6) - cpu.cycles);
  if (sketch === 'desk_arm') {
    ports.D.setPin(2, true);
    for (const press of [500_000, 1_500_000]) {
      at(press, () => ports.D.setPin(2, false));
      at(press + 50_000, () => ports.D.setPin(2, true));
    }
  }
  if (sketch === 'spi_softserial') {
    ports.D.setPin(7, true); // SoftwareSerial RX idles high.
    [0x4f, 0x46].forEach((byte, n) => {
      const start = 200_000 + n * 20_000;
      const bits = [0, ...Array.from({ length: 8 }, (_, i) => (byte >> i) & 1), 1];
      bits.forEach((bit, i) => at(start + (i * 1e6) / 9600, () => ports.D.setPin(7, bit === 1)));
    });
  }

  while (cpu.cycles < HZ * SECONDS) {
    avrInstruction(cpu);
    cpu.tick();
  }
  return events;
}

// Compare each channel's own sequence, so near-simultaneous events on two pins may swap.
function compare(a, b) {
  const byChannel = (events) => events.reduce((map, e) => (map.get(e.channel)?.push(e) ?? map.set(e.channel, [e]), map), new Map());
  const left = byChannel(a);
  const right = byChannel(b);
  let worst = 0;
  const problems = [];
  for (const channel of new Set([...left.keys(), ...right.keys()])) {
    const x = left.get(channel) ?? [];
    const y = right.get(channel) ?? [];
    // An event right at the end of the run may fall on either side of it.
    const end = SECONDS * 1e6 - TOLERANCE_US;
    const xs = x.filter((e) => e.us < end);
    const ys = y.filter((e) => e.us < end);
    if (xs.length !== ys.length) problems.push(`${channel}: ${xs.length} events against ${ys.length}`);
    for (let i = 0; i < Math.min(xs.length, ys.length); i++) {
      if (xs[i].value !== ys[i].value) { problems.push(`${channel}[${i}]: value ${xs[i].value} against ${ys[i].value}`); break; }
      worst = Math.max(worst, Math.abs(xs[i].us - ys[i].us));
    }
  }
  if (worst > TOLERANCE_US) problems.push(`timing differs by ${worst.toFixed(1)} us`);
  const channels = Object.fromEntries([...left].map(([name, list]) => [name, list.length]));
  return { same: problems.length === 0, worst_time_difference_us: Number(worst.toFixed(3)), events: channels, problems: problems.slice(0, 10) };
}

const [referenceDir, candidateDir, reportPath] = process.argv.slice(2);
const results = {};
for (const file of readdirSync(referenceDir).filter((f) => f.endsWith('.hex')).sort()) {
  const sketch = basename(file, '.hex');
  results[sketch] = compare(run(join(referenceDir, file), sketch), run(join(candidateDir, file), sketch));
  console.log(sketch, JSON.stringify(results[sketch]));
}
const passed = Object.keys(results).length > 0 && Object.values(results).every((r) => r.same);
writeFileSync(reportPath, `${JSON.stringify({ simulator: 'avr8js 0.21.2', simulated_seconds: SECONDS, tolerance_us: TOLERANCE_US, passed, sketches: results }, null, 2)}\n`);
process.exit(passed ? 0 : 1);
