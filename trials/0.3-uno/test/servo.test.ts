import { describe, expect, it } from 'vitest';
import { pulseToAngle, Servo } from '../src/servo.ts';
import { CLOCK_HZ } from '../src/uno.ts';

const US = CLOCK_HZ / 1e6;
const MS = CLOCK_HZ / 1e3;

/** Sends hand-made pulses, so these tests need no firmware. */
function drive(servo: Servo, us: number, frames: number, startMs = 0) {
  for (let ms = 0; ms < frames * 20; ms++) {
    const cycle = (startMs + ms) * MS;
    if (ms % 20 === 0) {
      servo.signal(true, cycle);
      servo.signal(false, cycle + us * US);
    }
    servo.step(cycle + MS, 0.001);
  }
}

describe('pulse width to angle', () => {
  it.each([[544, 0], [1008, 45], [1472, 90], [1936, 135], [2400, 180]])('%i us is %i degrees', (us, degrees) => {
    expect(pulseToAngle(us)).toBeCloseTo(degrees, 9);
  });

  it('stops at its end stops', () => {
    expect(pulseToAngle(450)).toBe(0);
    expect(pulseToAngle(2550)).toBe(180);
  });
});

describe('servo', () => {
  it('turns no faster than its top speed: 60 degrees in 0.1 s', () => {
    const servo = new Servo(0);
    drive(servo, 2400, 5);
    expect(servo.angle).toBeCloseTo(60, 6);
  });

  it('does not move without a pulse', () => {
    const servo = new Servo(30);
    for (let ms = 0; ms < 500; ms++) servo.step(ms * MS, 0.001);
    expect(servo.angle).toBe(30);
    expect(servo.hasSignal).toBe(false);
  });

  it('stops where it is when the signal is lost', () => {
    const servo = new Servo(0);
    drive(servo, 2400, 5);
    // The last pulse arrived at 80 ms and stays good for 100 ms more.
    for (let ms = 100; ms < 1000; ms++) servo.step(ms * MS, 0.001);
    expect(servo.hasSignal).toBe(false);
    expect(servo.angle).toBeGreaterThan(100);
    expect(servo.angle).toBeLessThan(115);
  });

  it('ignores pulses that are not servo pulses', () => {
    const servo = new Servo(20);
    drive(servo, 100, 10);
    drive(servo, 5000, 10, 200);
    expect(servo.angle).toBe(20);
    expect(servo.rejectedPulses).toBe(20);
  });
});
