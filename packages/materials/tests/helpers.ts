import type { Evidence, Material, Part, Quantity, Unit } from "@openform/contracts";
import type { Mesh } from "../src/mesh";

export const today = "2026-12-27";
export const evidence: Evidence = { supplied_by: "openform", obtained: "calculated", source: "A test", date: today };
export const known = (number: number, unit: Unit, more: Partial<Evidence> = {}): Quantity => ({
  state: "known",
  number,
  unit,
  evidence: { ...evidence, ...more },
});

interface Solid {
  getMesh(): { vertProperties: Float32Array; triVerts: Uint32Array };
}
export function meshOf(solid: Solid): Mesh {
  const { vertProperties, triVerts } = solid.getMesh();
  return { positions: vertProperties, triangles: triVerts };
}

export function solidPart(material: Material, mass: Partial<Extract<Part["mass"], { from: "calculated" }>>): Part {
  return {
    id: "p",
    name: "Block",
    count: 1,
    pins: [],
    joined_pins: [],
    shared_limits: [],
    settings: {},
    mass: {
      from: "calculated",
      material_id: material.id,
      process: { process: "solid" },
      geometry: {
        volume: { state: "unknown", reason: "Not measured." },
        centre: { state: "unknown", reason: "Not measured." },
        volume_inertia: { state: "unknown", reason: "Not measured." },
      },
      masses: [],
      ...mass,
    },
  };
}

/** The same shape as a CAD engine gives it: faces share no corners, even where they meet. */
export function asCad({ positions, triangles }: Mesh): Mesh {
  return {
    positions: Array.from(triangles).flatMap((c) => [0, 1, 2].map((k) => positions[3 * c + k] as number)),
    triangles: Array.from(triangles, (_, i) => i),
  };
}
