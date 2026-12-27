import * as THREE from 'three';
import { beforeAll, expect, it } from 'vitest';
import { ClashPair, loadPhysics } from '../src/clash.ts';
import { ARM, createDeskArm, LID_CLEARANCE } from '../src/scene.ts';

beforeAll(loadPhysics);

/** The arm's upper tip corner touches the lid when L sin(a) + h cos(a) equals the clearance. */
const h = ARM.height / 2;
const CONTACT_DEGREES = THREE.MathUtils.radToDeg(
  Math.asin(LID_CLEARANCE / Math.hypot(ARM.length, h)) - Math.atan2(h, ARM.length),
);

function clashAt(armDegrees: number, lidDegrees = 0) {
  const { shoulder, lidHinge, arm, lid } = createDeskArm();
  shoulder.rotation.z = THREE.MathUtils.degToRad(armDegrees);
  lidHinge.rotation.z = THREE.MathUtils.degToRad(-lidDegrees);
  return new ClashPair(arm, lid).check();
}

it('contact angle worked out by hand is 32.77 degrees', () => {
  expect(CONTACT_DEGREES).toBeCloseTo(32.77, 2);
});

it('is clear just below the contact angle and clashes just above it', () => {
  expect(clashAt(CONTACT_DEGREES - 0.05)).toBeNull();
  expect(clashAt(CONTACT_DEGREES + 0.05)).not.toBeNull();
});

it('reports how far the arm is through the lid', () => {
  const degrees = CONTACT_DEGREES + 1;
  const a = THREE.MathUtils.degToRad(degrees);
  const expected = ARM.length * Math.sin(a) + h * Math.cos(a) - LID_CLEARANCE;
  expect(clashAt(degrees)!.depth).toBeCloseTo(expected, 2);
});

it('is clear at every arm angle once the lid is open', () => {
  for (let degrees = 0; degrees <= 180; degrees++) expect(clashAt(degrees, 90), `${degrees}`).toBeNull();
});
