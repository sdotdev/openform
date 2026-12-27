import * as THREE from 'three';
import { beforeAll, describe, expect, it } from 'vitest';
import { loadPhysics } from '../src/clash.ts';
import { Twin } from '../src/twin.ts';
import { firmware } from './hex.ts';

beforeAll(loadPhysics);

const jointDegrees = (twin: Twin) => {
  // Read from the 3D part itself, not from the servo model.
  const direction = new THREE.Vector3(1, 0, 0).applyQuaternion(twin.model.arm.getWorldQuaternion(new THREE.Quaternion()));
  return THREE.MathUtils.radToDeg(Math.atan2(direction.y, direction.x));
};

function command(twin: Twin, text: string, seconds = 0.6) {
  twin.uno.sendSerial(`${text}\n`);
  twin.run(seconds);
}

describe('compiled firmware moves the 3D arm', () => {
  // The Servo library's timer counts in 0.5 us; the rest of the 3 us allows for interrupt delay.
  it.each([[0, 544], [45, 1008], [90, 1472], [135, 1936], [180, 2400]])(
    'write(%i) makes a %i us pulse and turns the arm to that angle',
    (degrees, us) => {
      const twin = new Twin(firmware('desk-arm'));
      command(twin, `a${degrees}`);
      expect(twin.uno.serialOutput).toContain(`ok a${degrees}`);
      expect(Math.abs(twin.servo.pulseUs! - us)).toBeLessThan(3);
      expect(twin.servo.periodMs).toBeCloseTo(20, 1);
      expect(Math.abs(jointDegrees(twin) - degrees)).toBeLessThan(0.3);
    },
  );

  it.each([[1000, 44.22], [1500, 92.72], [2000, 141.21]])(
    'writeMicroseconds(%i) turns the arm to %f degrees',
    (us, degrees) => {
      const twin = new Twin(firmware('desk-arm'));
      command(twin, `u${us}`);
      expect(Math.abs(twin.servo.pulseUs! - us)).toBeLessThan(3);
      expect(Math.abs(jointDegrees(twin) - degrees)).toBeLessThan(0.3);
    },
  );

  it('leaves the arm still when the firmware never drives the pin', () => {
    const twin = new Twin(firmware('no-servo'));
    twin.run(1);
    expect(twin.uno.serialOutput).toContain('no servo here');
    expect(twin.servo.pulseUs).toBeNull();
    expect(jointDegrees(twin)).toBe(0);
  });

  it('leaves the arm still when the signal is on the wrong pin', () => {
    const twin = new Twin(firmware('wrong-pin'));
    let edges = 0;
    twin.uno.onPinChange(10, () => edges++);
    twin.run(1);
    expect(edges).toBeGreaterThan(90);
    expect(twin.servo.pulseUs).toBeNull();
    expect(jointDegrees(twin)).toBe(0);
  });

  it('follows the pin when the serial text says something else', () => {
    const twin = new Twin(firmware('serial-lies'));
    twin.run(1);
    expect(twin.uno.serialOutput).toContain('ok a45');
    expect(Math.abs(jointDegrees(twin) - 120)).toBeLessThan(0.3);
  });

  it('notices when the firmware detaches the servo', () => {
    const twin = new Twin(firmware('desk-arm'));
    command(twin, 'a20');
    expect(twin.servo.hasSignal).toBe(true);
    command(twin, 'd');
    expect(twin.servo.hasSignal).toBe(false);
  });
});

describe('the sweep and the lid', () => {
  it('hits the closed lid near the angle worked out by hand', () => {
    const twin = new Twin(firmware('desk-arm'));
    twin.run(1);
    // Contact is at 32.77 degrees, and the servo turns up to 0.6 degrees between checks.
    expect(twin.clashStarts[0]!.servoAngle).toBeGreaterThan(32.77);
    expect(twin.clashStarts[0]!.servoAngle).toBeLessThan(32.77 + 0.61);
  });

  it('runs clean with the lid open', () => {
    const twin = new Twin(firmware('desk-arm'));
    twin.setLid(1);
    twin.run(4);
    expect(twin.uno.serialOutput).toContain('top');
    expect(twin.clashStarts).toEqual([]);
  });

  it('clears an existing clash when the lid is moved', () => {
    const twin = new Twin(firmware('desk-arm'));
    command(twin, 'a45');
    expect(twin.clash).not.toBeNull();
    twin.setLid(1);
    expect(twin.clash).toBeNull();
    twin.setLid(0);
    expect(twin.clash).not.toBeNull();
  });

  it('runs clean with the lid closed when the firmware is changed to stop at 30 degrees', () => {
    const twin = new Twin(firmware('desk-arm-limited'));
    twin.run(4);
    expect(twin.uno.serialOutput).toContain('top');
    expect(twin.clashStarts).toEqual([]);
  });

  it('gives the same result however the run is split up', () => {
    const whole = new Twin(firmware('desk-arm'));
    const pieces = new Twin(firmware('desk-arm'));
    whole.run(2);
    for (let i = 0; i < 125; i++) pieces.run(0.016);
    expect(pieces.servo.angle).toBeCloseTo(whole.servo.angle, 9);
    expect(pieces.clashStarts.length).toBe(whole.clashStarts.length);
  });
});
