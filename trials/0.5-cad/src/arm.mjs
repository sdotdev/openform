// A flat arm with round ends. It turns about Z through a hole centred on the origin.
import { drawRoundedRectangle, makeBox, makeCylinder, makeSphere } from "replicad";
export const ARM = Object.freeze({ length: 140, width: 20, thickness: 8, pivotRadius: 3, bottom: 50 });
export function makeArm(params) {
  const a = { ...ARM, ...params };
  return drawRoundedRectangle(a.length, a.width, a.width / 2).translate(a.length / 2 - a.width / 2, 0)
    .sketchOnPlane("XY", a.bottom).extrude(a.thickness).cut(makeCylinder(a.pivotRadius, a.thickness, [0, 0, a.bottom]));
}
/** A ball with its bottom cut flat, to see how the print estimate copes with curves. */
export const makeDome = (radius = 15, flat = 2) =>
  makeSphere(radius).cut(makeBox([-radius, -radius, -radius], [radius, radius, flat - radius]));
