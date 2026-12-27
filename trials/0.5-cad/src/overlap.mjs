// Overlap check: OpenCascade shapes are turned into triangles, then Manifold intersects them exactly.
// The triangles are the only approximation, so the tolerance is the error budget.
export function overlap(a, b, { tolerance = 0.01, angularTolerance = 0.1 } = {}) {
  const [ma, mb] = [a, b].map((s) => s.meshShape({ tolerance, angularTolerance }));
  const hit = ma.intersect(mb);
  const volume = hit.isEmpty ? 0 : hit.volume();
  return { volume, bounds: hit.isEmpty ? null : hit.boundingBox.bounds, triangles: ma.numTri() + mb.numTri() };
}
