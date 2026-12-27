// Loads the trial's material table. Every number has a unit, a source and a range; unknown values are null.
import { readFileSync } from "node:fs";
export const table = JSON.parse(readFileSync(new URL("../materials/materials.json", import.meta.url)));

/** Density in g/mm³, or an error. A missing density must never become zero mass. */
export function density(id) {
  const m = table.materials[id];
  if (!m) throw new Error(`unknown material: ${id}`);
  if (m.density.value === null) throw new Error(`${m.name} has no density we can use: ${m.density.note}`);
  const g = (v) => (v === null ? null : v * 1e-6);
  return { value: g(m.density.value), min: g(m.density.min), max: g(m.density.max) };
}
