import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
// Tolerances used across the trial.
export const LENGTH = 0.001;  // mm, exact solids
export const VOLUME = 1e-6;   // share of volume, exact solids
export const near = (a, b, tol, what = "value") =>
  assert.ok(Math.abs(a - b) <= tol, `${what}: ${a} should be within ${tol} of ${b}`);
export const nearSize = (a, b, tol = LENGTH) => a.forEach((v, i) => near(v, b[i], tol, "XYZ"[i]));
export const fixture = (n) => readFileSync(new URL(`../fixtures/${n}`, import.meta.url));
