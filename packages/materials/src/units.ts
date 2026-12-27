import type { Property, Unit } from "@openform/contracts";

// The core has the same table in crates/core/src/units.rs. A test compares them,
// because the screens cannot ask the core to convert a figure yet.
const INCH = 25.4;
const POUND = 0.45359237;
const GRAVITY = 9.80665;

/** What to multiply by, then what to divide by. Two whole numbers keep 2.7 g/cm³ exact. */
type Scale = [names: string[], stored: Unit, times: number, over: number];

export const scales: Scale[] = [
  [["mm"], "mm", 1, 1],
  [["cm"], "mm", 10, 1],
  [["m"], "mm", 1e3, 1],
  [["in", '"'], "mm", INCH, 1],
  [["mm3"], "mm3", 1, 1],
  [["cm3", "ml", "mL"], "mm3", 1e3, 1],
  [["l", "L"], "mm3", 1e6, 1],
  [["m3"], "mm3", 1e9, 1],
  [["in3"], "mm3", INCH ** 3, 1],
  [["kg"], "kg", 1, 1],
  [["g"], "kg", 1, 1e3],
  [["mg"], "kg", 1, 1e6],
  [["t"], "kg", 1e3, 1],
  [["lb"], "kg", POUND, 1],
  [["oz"], "kg", POUND, 16],
  [["kg/mm3"], "kg/mm3", 1, 1],
  [["g/cm3", "g/ml", "g/mL", "kg/l", "kg/L"], "kg/mm3", 1, 1e6],
  [["kg/m3", "g/l", "g/L"], "kg/mm3", 1, 1e9],
  [["lb/in3"], "kg/mm3", POUND, INCH ** 3],
  [["lb/ft3"], "kg/mm3", POUND, 1728 * INCH ** 3],
  [["N/mm2", "MPa"], "N/mm2", 1, 1],
  [["GPa"], "N/mm2", 1e3, 1],
  [["kPa"], "N/mm2", 1, 1e3],
  [["Pa", "N/m2"], "N/mm2", 1, 1e6],
  [["psi"], "N/mm2", POUND * GRAVITY, INCH ** 2],
  [["ksi"], "N/mm2", POUND * GRAVITY * 1e3, INCH ** 2],
  [["degC", "°C", "C"], "degC", 1, 1],
  [["1/degC", "1/°C", "1/K", "/K", "/°C"], "1/degC", 1, 1],
  [["um/m*K", "ppm/K", "ppm/°C"], "1/degC", 1, 1e6],
  [["1/degF", "1/°F", "/°F"], "1/degC", 9, 5],
  [["1", ""], "1", 1, 1],
  [["%"], "1", 1, 100],
];

/** The unit each property is stored in. */
export const unitOf: Record<Property, Unit> = {
  density: "kg/mm3",
  stiffness: "N/mm2",
  tensile_strength: "N/mm2",
  yield_strength: "N/mm2",
  compressive_strength: "N/mm2",
  bending_strength: "N/mm2",
  stretch_at_break: "1",
  poissons_ratio: "1",
  friction: "1",
  thermal_expansion: "1/degC",
  softening_temperature: "degC",
};

/** Turns a number in the unit `given` into the stored unit `wanted`, or says why it cannot. */
export function toStored(number: number, given: string, wanted: Unit): number {
  const plain = given.trim().replaceAll("²", "2").replaceAll("³", "3").replace(/[·⋅]/g, "*");
  const known = scales.filter(([names]) => names.includes(plain));
  if (!known.length) throw new Error(`openform does not know the unit "${given}".`);
  const scale = known.find(([, stored]) => stored === wanted);
  if (!scale) throw new Error(`"${given}" cannot be turned into ${wanted}, because they measure different things.`);
  const stored = (number * scale[2]) / scale[3];
  if (!Number.isFinite(stored)) throw new Error(`${number} is not a usable number.`);
  return stored;
}
