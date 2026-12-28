// How large the product is as it is drawn, which its box has to hold.

import type { Size } from "@openform/brand";
import type { Project } from "@openform/contracts";
import type { Mesh } from "../cad/files";
import { poseOf, reach, upOf } from "../cad/place";

export interface Drawn {
  /** Absent when nothing is drawn. */
  size?: Size;
  /** The pieces that are not in the size, because they have no shape or no place. */
  missing: string[];
}

export function drawnSize(project: Project, meshes: Record<string, Mesh>): Drawn {
  const low = [Infinity, Infinity, Infinity];
  const high = [-Infinity, -Infinity, -Infinity];
  const missing: string[] = [];
  for (const piece of project.instances) {
    const mesh = meshes[piece.part_id];
    const pose = poseOf(project, piece.id);
    if (!mesh || !pose) {
      missing.push(project.parts.find((part) => part.id === piece.part_id)?.name ?? piece.id);
      continue;
    }
    const { min, max } = reach(mesh.positions, pose);
    for (const axis of [0, 1, 2] as const) {
      low[axis] = Math.min(low[axis] as number, min[axis]);
      high[axis] = Math.max(high[axis] as number, max[axis]);
    }
  }
  const extent = high.map((to, axis) => to - (low[axis] as number));
  if (!extent.every(Number.isFinite)) return { missing };
  const { axis: up } = upOf(project.manifest.up ?? [0, 1, 0]);
  const [a, b] = extent.filter((_, axis) => axis !== up) as [number, number];
  // The longer side across is the front of the box.
  return { size: { length: Math.max(a, b), width: Math.min(a, b), height: extent[up] as number }, missing };
}
