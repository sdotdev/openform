// Ties the three together: firmware -> pin -> servo -> joint -> clash check.
import * as THREE from 'three';
import { ClashPair, type Contact } from './clash.ts';
import { createDeskArm, LID_OPEN_DEGREES } from './scene.ts';
import { Servo } from './servo.ts';
import { CLOCK_HZ, Uno } from './uno.ts';

export const SERVO_PIN = 9;
/** The servo and the clash check run a thousand times per simulated second. */
const STEP_CYCLES = CLOCK_HZ / 1000;

export interface ClashStart extends Contact {
  seconds: number;
  servoAngle: number;
}

export class Twin {
  readonly uno: Uno;
  readonly servo = new Servo();
  readonly model = createDeskArm();
  clash: Contact | null = null;
  readonly clashStarts: ClashStart[] = [];
  lidOpen = 0;
  private readonly pair = new ClashPair(this.model.arm, this.model.lid);
  private nextStep = STEP_CYCLES;
  private checkedAngle = NaN;
  private checkedLid = NaN;

  /** Physics must be loaded first, with loadPhysics(). */
  constructor(hex: string) {
    this.uno = new Uno(hex);
    this.uno.onPinChange(SERVO_PIN, (high, cycle) => this.servo.signal(high, cycle));
    this.settle();
  }

  /** 0 is closed, 1 is fully open. */
  setLid(open: number) {
    this.lidOpen = Math.min(1, Math.max(0, open));
    this.settle();
  }

  run(seconds: number) {
    const end = this.uno.cpu.cycles + seconds * CLOCK_HZ;
    while (this.nextStep <= end) {
      this.uno.runUntil(this.nextStep);
      this.servo.step(this.nextStep, STEP_CYCLES / CLOCK_HZ);
      this.settle();
      this.nextStep += STEP_CYCLES;
    }
    this.uno.runUntil(end);
  }

  /** Moves the 3D parts to match the servo and lid, then checks them if either moved. */
  private settle() {
    if (this.servo.angle === this.checkedAngle && this.lidOpen === this.checkedLid) return;
    this.checkedAngle = this.servo.angle;
    this.checkedLid = this.lidOpen;
    this.model.shoulder.rotation.z = THREE.MathUtils.degToRad(this.servo.angle);
    this.model.lidHinge.rotation.z = THREE.MathUtils.degToRad(-LID_OPEN_DEGREES * this.lidOpen);
    const before = this.clash;
    this.clash = this.pair.check();
    if (this.clash && !before) {
      this.clashStarts.push({ ...this.clash, seconds: this.uno.seconds, servoAngle: this.servo.angle });
    }
  }
}
