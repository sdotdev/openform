// Estimates what a filament print weighs, layer by layer, without a slicer.
import { checkDensity, combine } from "./mass.mjs";

export const PRINT = Object.freeze({
  layer: 0.2, lineWidth: 0.45, nozzle: 0.4, walls: 2, top: 5, bottom: 4, infill: 0.2,
  solidBelow: 70, // mm²: slicers fill small islands solid
});

/** Area, first and second moments of a set of polygons with holes. */
function moments(polygons) {
  let A = 0, X = 0, Y = 0, XX = 0, YY = 0, XY = 0;
  for (const p of polygons) for (let i = 0; i < p.length; i++) {
    const [x0, y0] = p[i], [x1, y1] = p[(i + 1) % p.length], k = x0 * y1 - x1 * y0;
    A += k / 2; X += (x0 + x1) * k / 6; Y += (y0 + y1) * k / 6;
    XX += (x0 * x0 + x0 * x1 + x1 * x1) * k / 12; YY += (y0 * y0 + y0 * y1 + y1 * y1) * k / 12;
    XY += (x0 * y1 + 2 * x0 * y0 + 2 * x1 * y1 + x1 * y0) * k / 24;
  }
  return { A, X, Y, XX, YY, XY };
}
function sheet(polygons, z, h, k) {
  const { A, X, Y, XX, YY, XY } = moments(polygons), m = k * A * h;
  if (Math.abs(A) < 1e-9) return null;
  const x = X / A, y = Y / A, xx = k * h * (XX - A * x * x), yy = k * h * (YY - A * y * y), xy = -k * h * (XY - A * x * y), t = m * h * h / 12;
  return { mass: m, centre: [x, y, z], inertia: [[yy + t, xy, 0], [xy, xx + t, 0], [0, 0, xx + yy]] };
}

/** `shape` must be in its printing position. Density is of the filament, in g/mm³. */
export function printedMass(shape, density, settings) {
  checkDensity(density);
  const s = { ...PRINT, ...settings }, mesh = shape.meshShape({ tolerance: 0.02, angularTolerance: 0.1 }).wrapped;
  const { min, max } = mesh.boundingBox(), n = Math.round((max[2] - min[2]) / s.layer);
  // Neighbouring lines overlap a little because their edges are round.
  const spacing = s.lineWidth - s.layer * (1 - Math.PI / 4), wall = s.walls * spacing;
  const height = (i) => min[2] + (i + 0.5) * s.layer;
  // Most layers repeat, so each distinct outline and each distinct neighbourhood is worked out once.
  const shapes = [], known = new Map(), layer = Array.from({ length: n }, (_, i) => {
    const cut = mesh.slice(height(i)).simplify(0.002), m = moments(cut.toPolygons());
    const key = Object.values(m).map((v) => Math.round(v / (m.A || 1) * 200)).join() + `|${Math.round(m.A * 20)}`;
    if (!known.has(key)) { known.set(key, shapes.length); shapes.push({ cut, polygons: cut.toPolygons(), inside: cut.offset(-wall, "Miter", 2) }); }
    return known.get(key);
  });
  const once = (map, key, make) => map.get(key) ?? map.set(key, make()).get(key);
  const cores = new Map(), roofs = new Map();
  const windowKey = (i) => `${layer[i]}|${[...new Set(layer.slice(i - s.bottom, i + s.top + 1))].sort()}`;
  /** The part of a layer filled sparsely: inside the walls, with material on every layer near it. */
  const core = (i) => {
    if (i < s.bottom || i >= n - s.top || s.infill >= 1) return null;
    return once(cores, windowKey(i), () => {
      const near = new Set(layer.slice(i - s.bottom, i + s.top + 1));
      let c = shapes[layer[i]].inside;
      for (const k of near) if (k !== layer[i]) c = c.intersect(shapes[k].cut);
      const big = c.decompose().filter((p) => p.area() >= s.solidBelow);
      return big.length ? big.reduce((x, y) => x.add(y)) : null;
    });
  };
  // The first solid layer over sparse filling is laid as round, unsquashed strands, so it is thicker.
  const bridge = Math.PI * s.nozzle ** 2 / 4 / (s.nozzle + 0.05) / s.layer - 1;
  const parts = [], put = (area, i, k) => area && parts.push(sheet(area.toPolygons(), height(i), s.layer, k));
  for (let i = 0; i < n; i++) {
    parts.push(sheet(shapes[layer[i]].polygons, height(i), s.layer, density));
    const here = core(i), below = i > 0 ? core(i - 1) : null;
    put(here, i, -density * (1 - s.infill));
    if (below && below !== here) put(once(roofs, `${windowKey(i - 1)}/${here ? windowKey(i) : i >= n - s.top}/${layer[i]}`, () => {
      const over = below.intersect(shapes[layer[i]].cut);
      return here ? over.subtract(here) : over;
    }), i, density * bridge);
  }
  return combine(parts.filter(Boolean));
}
