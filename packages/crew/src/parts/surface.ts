import type { PartId } from "@openform/contracts";
import type { Vec3 } from "../crew";
import type { Pt } from "./geometry";

export interface PartView {
  id: PartId;
  label: string;
  outline: readonly Pt[];
}

/**
 * What the overlay needs from any viewer: 3D, a schematic or a web preview.
 * Make a new object whenever the camera or a part moves; the overlay follows it.
 */
export interface PartsSurface {
  width: number;
  height: number;
  parts: readonly PartView[];
  /** From a part's own space to pixels. */
  project(partId: PartId, point: Vec3): Pt;
  /** From pixels to a part's own space, on a plane facing the viewer through `near`. For marks that run past the part's edge. */
  lift(partId: PartId, at: Pt, near: Vec3): Vec3;
  /** What is under a pixel, if anything. */
  pick(at: Pt): { partId: PartId; point: Vec3 } | undefined;
}
