// A flat arm with round ends. It turns about Z through a hole centred on the origin.
import { drawRoundedRectangle, makeCylinder } from "replicad";
export const ARM = Object.freeze({ length: 140, width: 20, thickness: 8, pivotRadius: 3, bottom: 50 });
export function makeArm(params) {
  const a = { ...ARM, ...params };
  return drawRoundedRectangle(a.length, a.width, a.width / 2).translate(a.length / 2 - a.width / 2, 0)
    .sketchOnPlane("XY", a.bottom).extrude(a.thickness).cut(makeCylinder(a.pivotRadius, a.thickness, [0, 0, a.bottom]));
}
