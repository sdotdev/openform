// How figures about materials are written. Every one is shown with its range.
import type { Property, Quantity } from "@openform/contracts";

export const PROPERTY: Record<Property, string> = {
  density: "Density",
  stiffness: "Stiffness",
  tensile_strength: "Tensile strength",
  yield_strength: "Yield strength",
  compressive_strength: "Compressive strength",
  bending_strength: "Bending strength",
  stretch_at_break: "Stretch at break",
  poissons_ratio: "Poisson's ratio",
  friction: "Friction",
  thermal_expansion: "Thermal expansion",
  softening_temperature: "Softening temperature",
};

const number = (n: number) => String(Number(n.toPrecision(3)));

/** A figure in the unit that people read it in. */
export function figureText(figure: Quantity): string {
  if (figure.state === "unknown") return "Not known";
  const { unit } = figure;
  const [by, name] =
    unit === "kg/mm3"
      ? [1e6, "g/cm³"]
      : unit === "N/mm2"
        ? figure.number >= 1000
          ? [1e-3, "GPa"]
          : [1, "MPa"]
        : unit === "kg"
          ? [1000, "g"]
          : [1, unit === "1" ? "" : unit];
  const { low, high } = figure.range ?? { low: figure.number, high: figure.number };
  const [value, from, to] = [figure.number, low, high].map((n) => number(n * by));
  // A range that reads the same as the figure says nothing.
  const range = from === value && to === value ? "" : ` (${from} to ${to})`;
  return `${value} ${name}${range}`.trim();
}

/** Where a figure came from, a line for each thing on record. */
export function whereFrom(figure: Quantity): [string, string][] {
  if (figure.state === "unknown") return [["Why", figure.reason]];
  const { source, as_printed, date, licence, conditions, confirmed_by_user } = figure.evidence;
  const lines: [string, string | undefined][] = [
    ["Source", source],
    ["As printed", as_printed],
    ["Conditions", conditions],
    ["Date", date],
    ["Licence", licence],
    ["Confirmed by you", confirmed_by_user],
  ];
  return lines.flatMap(([name, text]) => (text ? [[name, text] as [string, string]] : []));
}

export const today = () => new Date().toLocaleDateString("sv-SE");
