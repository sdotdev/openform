import { CadClient } from "@openform/cad";
import { afterAll, expect, test } from "vitest";
import { thread } from "../../cad/tests/thread.ts";
import { LIBRARY } from "../src/index.ts";

const client = new CadClient(() => thread());
afterAll(() => client.close());

/** Along x, y and z (up), from the makers' drawings. */
const SIZES: Record<string, { size: [number, number, number]; floor: number }> = {
  "arduino-uno-r3": { size: [68.58 + 6.35, 53.34, 12.6], floor: 0 },
  "arduino-nano": { size: [18.04, 43.44 + 2.54, 4.3 + 8.5], floor: -8.5 },
  "raspberry-pi-pico": { size: [52.3, 21, 3.8], floor: 0 },
  "arduino-mega-2560": { size: [101.6 + 6.35, 53.34, 12.6], floor: 0 },
  "esp32-s3-devkitc-1": { size: [25.4, 68.9 + 0.8, 4.7 + 8.5], floor: -8.5 },
  "esp32-c3-devkitm-1": { size: [25.4, 44.3 + 0.8, 4 + 8.5], floor: -8.5 },
  "push-button": { size: [6.8, 6, 4.3 + 3.5], floor: -3.5 },
  "key-switch-mx": { size: [15.6, 15.6, 11.6 + 3.6 + 3.3], floor: -3.3 },
  "knob-10k": { size: [10, 5.5 + 7.2, 23.5], floor: -3.5 },
  "knob-endless": { size: [14, 7.7 + 7.2, 6.5 + 15 + 3.7], floor: -3.7 },
  "led-red-5mm": { size: [5.9, 5.9, 8.6 + 22], floor: -22 },
  "colour-240x240": { size: [39, 44, 4.5], floor: -2 },
  "oled-128x64": { size: [41.2, 26.2, 3.1], floor: 0 },
  "oled-128x64-242": { size: [61.5, 39.5, 4], floor: 0 },
  "lcd-16x2-i2c": { size: [82, 35, 18], floor: 0 },
  "servo-sg90": { size: [32, 12.4, 29.5], floor: 0 },
  "screw-m2x8": { size: [3.98, 3.98, 8 + 2], floor: -8 },
  "screw-m2-5x8": { size: [4.68, 4.68, 8 + 2.5], floor: -8 },
  "screw-m3x8": { size: [5.68, 5.68, 8 + 3], floor: -8 },
  "screw-m3x12": { size: [5.68, 5.68, 12 + 3], floor: -12 },
  "screw-m3x16": { size: [5.68, 5.68, 16 + 3], floor: -16 },
  "nut-m2": { size: [4, 4 * (2 / Math.sqrt(3)), 1.6], floor: 0 },
  "nut-m2-5": { size: [5, 5 * (2 / Math.sqrt(3)), 2], floor: 0 },
  "nut-m3": { size: [5.5, 5.5 * (2 / Math.sqrt(3)), 2.4], floor: 0 },
  "washer-m2": { size: [5, 5, 0.35], floor: 0 },
  "washer-m2-5": { size: [6, 6, 0.55], floor: 0 },
  "washer-m3": { size: [7, 7, 0.55], floor: 0 },
  "insert-m2": { size: [3.2, 3.2, 4], floor: -4 },
  "insert-m2-5": { size: [3.9, 3.9, 5.7], floor: -5.7 },
  "insert-m3": { size: [4, 4, 5.7], floor: -5.7 },
  "motor-tt": { size: [70, 27.4, 22.5], floor: 0 },
  "wheel-tt": { size: [63, 29, 63], floor: -31.5 },
  "bracket-tt": { size: [24, 12, 15], floor: -15 },
  "switch-rocker": { size: [14, 10, 12], floor: -8 },
  "buck-5v": { size: [43, 21, 12], floor: 0 },
  "ir-obstacle": { size: [32, 14, 6.5], floor: -6.5 },
  "shield-sensor-v5": { size: [56.58, 53.34, 12.8], floor: 10.2 },
  "bracket-sonar": { size: [8, 46, 18], floor: 0 },
  "driver-l298n": { size: [43, 43, 27], floor: 0 },
  "servo-mg90s": { size: [32, 12.4, 32], floor: 0 },
  "distance-hc-sr04": { size: [13.6, 45, 20], floor: 0 },
  "buzzer-passive": { size: [11.9, 11.9, 10.53], floor: -4 },
  "battery-4aa": { size: [63, 58, 16.1], floor: 0 },
  "battery-4aa-nimh": { size: [63, 58, 16.1], floor: 0 },
  "battery-2x18650": { size: [78, 42, 20.7], floor: 0 },
  "battery-3x18650": { size: [78, 62, 20.7], floor: 0 },
  "led-green-5mm": { size: [5.9, 5.9, 8.6 + 22], floor: -22 },
  "led-yellow-5mm": { size: [5.9, 5.9, 8.6 + 22], floor: -22 },
  "led-blue-5mm": { size: [5.9, 5.9, 8.6 + 22], floor: -22 },
  "led-white-5mm": { size: [5.9, 5.9, 8.6 + 22], floor: -22 },
  "led-rgb-5mm": { size: [8.22, 5.8, 8.6 + 6], floor: -6 },
  photoresistor: { size: [4.3, 4.3, 3 + 6], floor: -6 },
  thermistor: { size: [3.8, 3.8, 3 + 6], floor: -6 },
  "water-level-sensor": { size: [65, 20, 2 + 6], floor: -6 },
  "sound-sensor": { size: [35, 16, 10 + 6], floor: -6 },
  "motion-hc-sr501": { size: [32, 24, 18 + 6], floor: -6 },
  "relay-5v": { size: [34, 26, 18 + 6], floor: -6 },
  "shift-register-74hc595": { size: [20.3, 8.22, 4 + 6], floor: -6 },
  "seven-segment": { size: [12.5, 19, 8 + 6], floor: -6 },
  "seven-segment-4": { size: [50.3, 19, 8.1 + 6], floor: -6 },
  "led-matrix-max7219": { size: [32, 32, 14 + 6], floor: -6 },
  "stepper-28byj-48": { size: [35, 58, 29 + 6], floor: -6 },
  "clock-ds1307": { size: [28, 26, 5.6 + 6], floor: -6 },
  "motion-mpu6050": { size: [21, 16, 3 + 6], floor: -6 },
  "keypad-4x4": { size: [70, 77, 1 + 6], floor: -6 },
  "ir-receiver-vs1838b": { size: [15, 19, 8 + 6], floor: -6 },
  "card-reader-rc522": { size: [40, 60, 4 + 6], floor: -6 },
  "humidity-dht11": { size: [15, 28, 8 + 6], floor: -6 },
  joystick: { size: [34, 26, 26.4 + 6], floor: -6 },
  "slide-switch": { size: [8.6, 4.3, 7 + 6], floor: -6 },
  "tilt-switch": { size: [4.8, 4.8, 11 + 6], floor: -6 },
  "transistor-npn": { size: [5.68, 4.2, 5.3 + 6], floor: -6 },
  "mosfet-n": { size: [10, 4.6, 15.5 + 6], floor: -6 },
  "breadboard-power": { size: [53, 32, 12.5 + 6], floor: -6 },
  "battery-9v": { size: [26.5, 17.5, 48.5], floor: 0 },
  "camera-usb-38": { size: [38, 38, 22], floor: 0 },
  resistor: { size: [10.16 + 0.64, 2.29, 2.29 + 3.5], floor: -3.5 },
};

// What moves when a person works the part is a solid of its own, so that the view can move it.
const SOLIDS: Record<string, number> = {
  "push-button": 2,
  "key-switch-mx": 2,
  "knob-10k": 2,
  "knob-endless": 2,
  "slide-switch": 2,
  joystick: 3,
  "wheel-tt": 2,
};

test("every entry has a size to be checked against", () => {
  expect(Object.keys(SIZES).sort()).toEqual(LIBRARY.map((k) => k.id).sort());
});

test.each(LIBRARY.map((k) => [k.id, k] as const))(
  "%s is drawn whole, with the size of the maker's drawing, and its pins are on it",
  async (id, { shape, figures, box_mm }) => {
    const { step } = await client.run({ job: "build", code: shape, date: "2026-12-28" });
    const opened = await client.run({ job: "open", bytes: step });
    // Any other part may be a body for each of its colours.
    if (SOLIDS[id]) expect(opened.bodies).toHaveLength(SOLIDS[id]);
    const made = await client.run({ job: "make", bytes: step, date: "2026-12-28" });
    const along = (axis: number) => made.view.positions.filter((_, n) => n % 3 === axis);
    const min = [0, 1, 2].map((axis) => Math.min(...along(axis)));
    const size = min.map((least, axis) => Math.max(...along(axis)) - least);
    for (const axis of [0, 1, 2]) {
      expect(min[axis]).toBeCloseTo(box_mm.min[axis] as number, 1);
      expect(Math.max(...along(axis))).toBeCloseTo(box_mm.max[axis] as number, 1);
    }
    // The simulation finds contact with it.
    expect(made.contact.solids.length).toBeGreaterThan(0);
    const wanted = SIZES[id];
    for (const axis of [0, 1, 2]) expect(size[axis]).toBeCloseTo(wanted?.size[axis] ?? 0, 1);
    expect(min[2]).toBeCloseTo(wanted?.floor ?? 0, 2);
    for (const { id: pin, place } of figures.pins) {
      if (place.state !== "known") continue;
      const near = distanceTo(made.view, place.at_mm);
      expect(near, `${pin} is ${near} mm from the shape`).toBeLessThan(0.8);
    }
  },
  30_000,
);

/** From a point to the nearest triangle, by a search over points on it. */
function distanceTo({ positions, triangles }: { positions: Float32Array; triangles: Uint32Array }, at: number[]) {
  let least = Number.POSITIVE_INFINITY;
  const corner = (n: number) => [0, 1, 2].map((axis) => positions[3 * (triangles[n] as number) + axis] as number);
  for (let t = 0; t < triangles.length; t += 3) {
    const [a, b, c] = [corner(t), corner(t + 1), corner(t + 2)] as [number[], number[], number[]];
    // A triangle whose box is further away than the nearest point so far cannot be nearer.
    const off = [0, 1, 2].map((k) => {
      const [low, high] = [
        Math.min(a[k] as number, b[k] as number, c[k] as number),
        Math.max(a[k] as number, b[k] as number, c[k] as number),
      ];
      return Math.max(low - (at[k] as number), 0, (at[k] as number) - high);
    });
    if (Math.hypot(...off) >= least) continue;
    const STEPS = 40;
    for (let i = 0; i <= STEPS; i++) {
      for (let j = 0; j <= STEPS - i; j++) {
        const [u, v] = [i / STEPS, j / STEPS];
        const p = [0, 1, 2].map((k) => (a[k] as number) * (1 - u - v) + (b[k] as number) * u + (c[k] as number) * v);
        least = Math.min(least, Math.hypot(...p.map((n, k) => n - (at[k] as number))));
      }
    }
  }
  return least;
}
