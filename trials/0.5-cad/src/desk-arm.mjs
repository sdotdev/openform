// Parametric desk arm base and lid. Every size is a parameter, in millimetres.
// The part is centred on X and Y and stands on Z = 0.
import { drawRoundedRectangle, drawCircle, makeCylinder } from "replicad";

export const DEFAULTS = Object.freeze({
  width: 90, depth: 70, height: 40,
  wall: 3, floor: 3, cornerRadius: 8,
  bossRadius: 3.5, pilotRadius: 1.25, pilotDepth: 10, bossInset: 10,
  cableRadius: 4, cableFromLeft: 25, cableHeight: 20,
  lidThickness: 3, lipHeight: 4, lipThickness: 2, clearance: 0.3,
  screwRadius: 1.6, servoRadius: 12, servoFromLeft: 45,
});

const withDefaults = (p) => {
  const q = { ...DEFAULTS, ...p };
  if (q.cornerRadius <= q.wall + q.clearance + q.lipThickness)
    throw new RangeError("cornerRadius must be larger than wall + clearance + lipThickness");
  if (q.bossInset - q.bossRadius <= q.wall + q.clearance + q.lipThickness)
    throw new RangeError("bosses would touch the lid lip; increase bossInset");
  return q;
};
const corners = ({ width, depth, bossInset: i }) =>
  [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([x, y]) => [x * (width / 2 - i), y * (depth / 2 - i)]);
const slab = (w, d, r, h, z) => drawRoundedRectangle(w, d, r).sketchOnPlane("XY", z).extrude(h);

export function makeBase(params) {
  const p = withDefaults(params);
  let s = slab(p.width, p.depth, p.cornerRadius, p.height, 0)
    .cut(slab(p.width - 2 * p.wall, p.depth - 2 * p.wall, p.cornerRadius - p.wall, p.height - p.floor, p.floor));
  for (const [x, y] of corners(p)) {
    s = s.fuse(drawCircle(p.bossRadius).translate(x, y).sketchOnPlane("XY", p.floor).extrude(p.height - p.floor))
      .cut(makeCylinder(p.pilotRadius, p.pilotDepth, [x, y, p.height - p.pilotDepth]));
  }
  // Cable hole through the flat back wall, positioned from the left edge.
  return s.cut(makeCylinder(p.cableRadius, 3 * p.wall,
    [p.cableFromLeft - p.width / 2, p.depth / 2 - 2 * p.wall, p.cableHeight], [0, 1, 0]));
}

/** The lid in its closed position on top of the base. */
export function makeLid(params) {
  const p = withDefaults(params);
  const inset = p.wall + p.clearance;
  const ring = (off, h) => slab(p.width - 2 * off, p.depth - 2 * off, p.cornerRadius - off, h, p.height - p.lipHeight);
  let s = slab(p.width, p.depth, p.cornerRadius, p.lidThickness, p.height)
    .fuse(ring(inset, p.lipHeight).cut(ring(inset + p.lipThickness, p.lipHeight)));
  for (const [x, y] of corners(p)) s = s.cut(makeCylinder(p.screwRadius, 3 * p.lidThickness, [x, y, p.height - p.lidThickness]));
  return s.cut(makeCylinder(p.servoRadius, 3 * p.lidThickness, [p.servoFromLeft - p.width / 2, 0, p.height - p.lidThickness]));
}

// Closed-form volumes, worked out by hand from the drawing rather than asked of the CAD engine.
const area = (w, d, r) => w * d - (4 - Math.PI) * r * r;
const disc = (r) => Math.PI * r * r;

export function baseVolume(params) {
  const p = withDefaults(params);
  return area(p.width, p.depth, p.cornerRadius) * p.height
    - area(p.width - 2 * p.wall, p.depth - 2 * p.wall, p.cornerRadius - p.wall) * (p.height - p.floor)
    + 4 * (disc(p.bossRadius) * (p.height - p.floor) - disc(p.pilotRadius) * p.pilotDepth)
    - disc(p.cableRadius) * p.wall;
}

export function lidVolume(params) {
  const p = withDefaults(params);
  const a = (off) => area(p.width - 2 * off, p.depth - 2 * off, p.cornerRadius - off);
  const inset = p.wall + p.clearance;
  return (a(0) - 4 * disc(p.screwRadius) - disc(p.servoRadius)) * p.lidThickness
    + (a(inset) - a(inset + p.lipThickness)) * p.lipHeight;
}
