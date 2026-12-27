// The shapes that the print estimate is judged on. They were chosen, with their
// settings, and committed before the estimator was written, so do not swap one
// that turns out badly. `tools/slicer.mjs` records what PrusaSlicer says of each.
//
// Every shape stands on Z = 0 the way it would be printed, in millimetres.

/** Fine, everyday and coarse, as [`PrintSettings`] of the contracts. */
export const settings = {
  everyday: { layer_mm: 0.2, line_mm: 0.45, walls: 2, top_layers: 5, bottom_layers: 4, infill: 0.15, supports: false },
  strong: { layer_mm: 0.28, line_mm: 0.5, walls: 4, top_layers: 4, bottom_layers: 3, infill: 0.4, supports: false },
  light: { layer_mm: 0.16, line_mm: 0.42, walls: 2, top_layers: 6, bottom_layers: 5, infill: 0.08, supports: false },
};

/** @param {import("manifold-3d").ManifoldToplevel} wasm */
export function printShapes({ Manifold, CrossSection }) {
  const box = (x, y, z, at = [0, 0, 0]) => Manifold.cube([x, y, z]).translate(at);
  const rod = (h, r, at = [0, 0, 0], r2 = r) => Manifold.cylinder(h, r, r2, 96).translate(at);
  const outline = (points, h) => new CrossSection([points]).extrude(h);
  /** An outline drawn in X and Z, `w` thick, standing up. */
  const standing = (points, w) => outline(points, w).rotate([90, 0, 0]).translate([0, w, 0]);
  const spin = (points) => new CrossSection([points]).revolve(96);

  const ball = Manifold.sphere(20, 96);
  const teeth = Array.from({ length: 48 }, (_, i) => {
    const r = i % 4 < 2 ? 22 : 18;
    const a = ((i + (i % 2 ? 0.8 : 0.2)) / 48) * 2 * Math.PI;
    return [r * Math.cos(a), r * Math.sin(a)];
  });
  const holes = [];
  for (let x = 10; x < 100; x += 16) for (let y = 10; y < 60; y += 13) holes.push(rod(4, 3, [x, y, 0]));

  return {
    cube: box(20, 20, 20),
    "open box": box(80, 50, 30).subtract(box(76, 46, 28, [2, 2, 2])),
    "phone stand": standing([[0, 0], [70, 0], [70, 6], [28, 6], [52, 70], [46, 70], [18, 6], [6, 6], [6, 14], [0, 14]], 60),
    cylinder: rod(40, 15),
    cone: rod(50, 20, [0, 0, 0], 1),
    ball: ball.translate([0, 0, 18]).subtract(box(60, 60, 30, [-30, -30, -30])),
    vase: spin([[0, 0], [18, 0], [27, 35], [16, 60], [14.4, 60], [25.3, 35], [16.6, 2], [0, 2]]),
    gear: outline(teeth, 10).subtract(rod(10, 4)),
    "plate with holes": box(105, 60, 4).subtract(Manifold.union(holes)),
    "ribbed bracket": Manifold.union([
      box(50, 40, 5),
      box(5, 40, 45),
      standing([[4, 4], [40, 4], [4, 40]], 4).translate([0, 18, 0]),
    ]).subtract(rod(5, 2.6, [38, 8, 0]).add(rod(5, 2.6, [38, 32, 0]))),
    knob: rod(16, 17)
      .subtract(Manifold.union(Array.from({ length: 8 }, (_, i) =>
        rod(16, 4, [19 * Math.cos((i * Math.PI) / 4), 19 * Math.sin((i * Math.PI) / 4), 0]))))
      .intersect(Manifold.sphere(24, 96).translate([0, 0, -5]))
      .subtract(rod(10, 3)),
    clip: standing([[0, 0], [30, 0], [30, 1.2], [1.2, 1.2], [1.2, 18], [6, 21], [5.4, 22], [0, 19]], 12),
    wedge: standing([[0, 0], [60, 0], [0, 34]], 30),
    spacer: outline(Array.from({ length: 6 }, (_, i) => [9 * Math.cos((i * Math.PI) / 3), 9 * Math.sin((i * Math.PI) / 3)]), 35)
      .subtract(rod(35, 4.2)),
  };
}

/** Shapes to develop the estimator against. Their figures were already known from trial 0.5. */
export function knownShapes({ Manifold }) {
  const ball = Manifold.sphere(15, 128).translate([0, 0, 13]);
  return { dome: ball.subtract(Manifold.cube([40, 40, 20]).translate([-20, -20, -20])) };
}
