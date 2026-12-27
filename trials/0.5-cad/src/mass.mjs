// Mass, centre of gravity and moment of inertia. Millimetres and grams, so inertia is in g·mm².
import { getOC } from "replicad";

const zero = () => [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
/** Inertia of a point mass m at offset d, used to move a tensor between points. */
const shift = (m, [x, y, z]) => [
  [m * (y * y + z * z), -m * x * y, -m * x * z], [-m * x * y, m * (x * x + z * z), -m * y * z], [-m * x * z, -m * y * z, m * (x * x + y * y)]];
const add = (a, b, k = 1) => a.map((r, i) => r.map((v, j) => v + k * b[i][j]));

/** An unknown density must never turn into a mass of zero. */
export function checkDensity(density) {
  if (!(Number.isFinite(density) && density > 0)) throw new Error("density must be a number above zero; this material's density is unknown");
}

/**
 * One solid with an even density in g/mm³. Inertia is about its own centre of gravity.
 * Mass and centre come from the exact solid. replicad's stock engine cannot return inertia,
 * so that comes from a fine mesh, scaled to the exact mass.
 */
export function solidMass(shape, density) {
  checkDensity(density);
  const oc = getOC(), props = new oc.GProp_GProps();
  oc.BRepGProp.VolumeProperties(shape.wrapped, props, false, false, false);
  const c = props.CentreOfMass(), mass = props.Mass() * density;
  const m = meshMass(shape.meshShape({ tolerance: 0.005, angularTolerance: 0.05 }), density);
  return { mass, centre: [c.X(), c.Y(), c.Z()], inertia: m.inertia.map((r) => r.map((v) => v * mass / m.mass)) };
}

/** Joins parts, each already in its place, into one body. Negative mass is a hole. */
export function combine(parts) {
  const mass = parts.reduce((s, p) => s + p.mass, 0);
  const centre = [0, 1, 2].map((i) => parts.reduce((s, p) => s + p.mass * p.centre[i], 0) / mass);
  const inertia = parts.reduce((I, p) => add(add(I, p.inertia), shift(p.mass, p.centre.map((v, i) => v - centre[i]))), zero());
  return { mass, centre, inertia };
}

/** The same body, with inertia about another point, such as a servo's axis. */
export const inertiaAbout = (b, point) => add(b.inertia, shift(b.mass, b.centre.map((v, i) => v - point[i])));

/** Mass and inertia from triangles. */
export function meshMass(mesh, density) {
  const { vertProperties: v, triVerts: t, numProp: n } = mesh.wrapped.getMesh();
  let six = 0; const c = [0, 0, 0], q = zero();
  for (let k = 0; k < t.length; k += 3) {
    const p = [0, 1, 2].map((i) => [0, 1, 2].map((j) => v[t[k + i] * n + j])), [a, b, d] = p;
    const det = a[0] * (b[1] * d[2] - b[2] * d[1]) - a[1] * (b[0] * d[2] - b[2] * d[0]) + a[2] * (b[0] * d[1] - b[1] * d[0]);
    const s = [0, 1, 2].map((i) => a[i] + b[i] + d[i]);
    six += det;
    for (let i = 0; i < 3; i++) {
      c[i] += det * s[i];
      for (let j = 0; j < 3; j++) q[i][j] += det * (s[i] * s[j] + a[i] * a[j] + b[i] * b[j] + d[i] * d[j]);
    }
  }
  const volume = six / 6, centre = c.map((x) => x / (24 * volume)), Q = q.map((r) => r.map((x) => x / 120));
  const tr = Q[0][0] + Q[1][1] + Q[2][2];
  const origin = Q.map((r, i) => r.map((x, j) => ((i === j ? tr : 0) - x) * density));
  return { mass: volume * density, centre, inertia: add(origin, shift(volume * density, centre), -1) };
}
