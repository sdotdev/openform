// Mass properties of the desk arm worked out from formulas, with no CAD engine.
// Each part is a sum of rounded slabs and cylinders; a hole has negative mass.
import { DEFAULTS } from "./desk-arm.mjs";
import { ARM } from "./arm.mjs";
import { combine } from "./mass.mjs";

const diag = (x, y, z) => [[x, 0, 0], [0, y, 0], [0, 0, z]];
/** Second moment about the middle line of a w × d rectangle with corners of radius r. */
const second = (w, d, r) => {
  const c = d / 2 - r;
  const square = r * ((d / 2) ** 3 - c ** 3) / 3;
  const round = c * c * Math.PI * r * r / 4 + 2 * c * r ** 3 / 3 + Math.PI * r ** 4 / 16;
  return w * d ** 3 / 12 - 4 * (square - round);
};
const slab = (k, w, d, r, z0, h, x = 0, y = 0) => {
  const area = w * d - (4 - Math.PI) * r * r, m = k * area * h, x2 = k * h * second(w, d, r), y2 = k * h * second(d, w, r);
  return { mass: m, centre: [x, y, z0 + h / 2], inertia: diag(x2 + m * h * h / 12, y2 + m * h * h / 12, x2 + y2) };
};
const rod = (k, r, h, centre, axis = 2) => {
  const m = k * Math.PI * r * r * h, side = m * (3 * r * r + h * h) / 12, I = [side, side, side];
  I[axis] = m * r * r / 2;
  return { mass: m, centre, inertia: diag(...I) };
};
const corners = (p) => [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([x, y]) => [x * (p.width / 2 - p.bossInset), y * (p.depth / 2 - p.bossInset)]);

export function baseByHand(rho, p = DEFAULTS) {
  const h = p.height - p.floor;
  return combine([
    slab(rho, p.width, p.depth, p.cornerRadius, 0, p.height),
    slab(-rho, p.width - 2 * p.wall, p.depth - 2 * p.wall, p.cornerRadius - p.wall, p.floor, h),
    ...corners(p).flatMap(([x, y]) => [rod(rho, p.bossRadius, h, [x, y, p.floor + h / 2]),
      rod(-rho, p.pilotRadius, p.pilotDepth, [x, y, p.height - p.pilotDepth / 2])]),
    rod(-rho, p.cableRadius, p.wall, [p.cableFromLeft - p.width / 2, (p.depth - p.wall) / 2, p.cableHeight], 1),
  ]);
}

export function lidByHand(rho, p = DEFAULTS) {
  const t = p.lidThickness, mid = p.height + t / 2, a = p.wall + p.clearance, b = a + p.lipThickness;
  const ring = (k, o) => slab(k, p.width - 2 * o, p.depth - 2 * o, p.cornerRadius - o, p.height - p.lipHeight, p.lipHeight);
  return combine([slab(rho, p.width, p.depth, p.cornerRadius, p.height, t), ring(rho, a), ring(-rho, b),
    ...corners(p).map(([x, y]) => rod(-rho, p.screwRadius, t, [x, y, mid])),
    rod(-rho, p.servoRadius, t, [p.servoFromLeft - p.width / 2, 0, mid])]);
}

export function armByHand(rho, a = ARM) {
  return combine([slab(rho, a.length, a.width, a.width / 2, a.bottom, a.thickness, a.length / 2 - a.width / 2),
    rod(-rho, a.pivotRadius, a.thickness, [0, 0, a.bottom + a.thickness / 2])]);
}
