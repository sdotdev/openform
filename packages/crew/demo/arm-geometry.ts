/**
 * Sizes of the sample desk arm, in millimetres, seen from the side.
 * The arm turns about (0, 30). At rest it lies flat, pointing along +x.
 */
export const arm = { pivotY: 30, length: 120, half: 7, postX: 130, lidUnder: 95, lidThick: 10, before: 60, after: 20 };

const rad = (deg: number) => (deg * Math.PI) / 180;
const tip = (deg: number) => ({
  x: arm.length * Math.cos(rad(deg)) - arm.half * Math.sin(rad(deg)),
  y: arm.pivotY + arm.length * Math.sin(rad(deg)) + arm.half * Math.cos(rad(deg)),
});

/** The angle at which the arm first touches a lid of this length, or nothing if it swings clear. */
export function clashAngle(lid: number): number | undefined {
  for (let d = 0; d <= 90; d += 0.05) {
    const p = tip(d);
    if (p.y >= arm.lidUnder && p.x >= arm.postX - lid && p.x <= arm.postX) return d;
    if (p.y > arm.lidUnder + arm.lidThick) return;
  }
  return;
}
/** The smallest gap between the arm's swing and the lid's lower front edge. */
export const clearance = (lid: number) =>
  Math.hypot(arm.postX - lid, arm.lidUnder - arm.pivotY) - Math.hypot(arm.length, arm.half);
