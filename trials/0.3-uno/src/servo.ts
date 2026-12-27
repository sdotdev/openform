// A hobby servo that knows only what a real one does: the voltage on its signal wire over time.
// It covers pulse timing, range, end stops and top speed. It does not cover load,
// current, stall, overshoot, gear backlash or the spread between real servos.
import { CLOCK_HZ } from './uno.ts';

export interface ServoSpec {
  /** Pulse length at 0 and 180 degrees, in microseconds. */
  minPulseUs: number;
  maxPulseUs: number;
  /** Pulses outside these are treated as noise, not as a position. */
  acceptUs: [low: number, high: number];
  degreesPerSecond: number;
  /** With no pulse for this long, the servo reports that it has lost its signal. */
  signalTimeoutMs: number;
}

/** A generic micro servo. 544 and 2400 are the Arduino Servo library's default end points. */
export const MICRO_SERVO: ServoSpec = {
  minPulseUs: 544,
  maxPulseUs: 2400,
  acceptUs: [400, 2600],
  degreesPerSecond: 600, // 0.1 s per 60 degrees, unloaded
  signalTimeoutMs: 100,
};

export function pulseToAngle(us: number, spec = MICRO_SERVO): number {
  const angle = ((us - spec.minPulseUs) / (spec.maxPulseUs - spec.minPulseUs)) * 180;
  return Math.min(180, Math.max(0, angle));
}

export class Servo {
  readonly spec: ServoSpec;
  angle: number;
  /** Where the last accepted pulse told it to go. Null until there is one. */
  target: number | null = null;
  pulseUs: number | null = null;
  periodMs: number | null = null;
  rejectedPulses = 0;
  hasSignal = false;
  private riseCycle: number | null = null;
  private lastPulseCycle = 0;

  constructor(startAngle = 0, spec = MICRO_SERVO) {
    this.angle = startAngle;
    this.spec = spec;
  }

  signal(high: boolean, cycle: number) {
    if (high) {
      if (this.riseCycle !== null) this.periodMs = ((cycle - this.riseCycle) / CLOCK_HZ) * 1e3;
      this.riseCycle = cycle;
      return;
    }
    if (this.riseCycle === null) return;
    const us = ((cycle - this.riseCycle) / CLOCK_HZ) * 1e6;
    if (us < this.spec.acceptUs[0] || us > this.spec.acceptUs[1]) {
      this.rejectedPulses++;
      return;
    }
    this.pulseUs = us;
    this.target = pulseToAngle(us, this.spec);
    this.lastPulseCycle = cycle;
    this.hasSignal = true;
  }

  step(cycle: number, seconds: number) {
    if (this.hasSignal && cycle - this.lastPulseCycle > (this.spec.signalTimeoutMs / 1e3) * CLOCK_HZ) {
      this.hasSignal = false;
    }
    // Without a signal the motor is off. Nothing pushes the arm in this model, so it stays put.
    if (!this.hasSignal || this.target === null) return;
    const reach = this.spec.degreesPerSecond * seconds;
    this.angle += Math.min(reach, Math.max(-reach, this.target - this.angle));
  }
}
