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

/** More of them, for `knownShapes` only. */
export const knownSettings = {
  shell: { ...settings.everyday, infill: 0 },
  half: { ...settings.everyday, infill: 0.5 },
  full: { ...settings.everyday, infill: 1 },
  thin: { ...settings.everyday, walls: 1, top_layers: 2, bottom_layers: 2, infill: 0.25 },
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
    "phone stand": standing(
      [
        [0, 0],
        [70, 0],
        [70, 6],
        [28, 6],
        [52, 70],
        [46, 70],
        [18, 6],
        [6, 6],
        [6, 14],
        [0, 14],
      ],
      60,
    ),
    cylinder: rod(40, 15),
    cone: rod(50, 20, [0, 0, 0], 1),
    ball: ball.translate([0, 0, 18]).subtract(box(60, 60, 30, [-30, -30, -30])),
    vase: spin([
      [0, 0],
      [18, 0],
      [27, 35],
      [16, 60],
      [14.4, 60],
      [25.3, 35],
      [16.6, 2],
      [0, 2],
    ]),
    gear: outline(teeth, 10).subtract(rod(10, 4)),
    "plate with holes": box(105, 60, 4).subtract(Manifold.union(holes)),
    "ribbed bracket": Manifold.union([
      box(50, 40, 5),
      box(5, 40, 45),
      standing(
        [
          [4, 4],
          [40, 4],
          [4, 40],
        ],
        4,
      ).translate([0, 18, 0]),
    ]).subtract(rod(5, 2.6, [38, 8, 0]).add(rod(5, 2.6, [38, 32, 0]))),
    knob: rod(16, 17)
      .subtract(
        Manifold.union(
          Array.from({ length: 8 }, (_, i) =>
            rod(16, 4, [19 * Math.cos((i * Math.PI) / 4), 19 * Math.sin((i * Math.PI) / 4), 0]),
          ),
        ),
      )
      .intersect(Manifold.sphere(24, 96).translate([0, 0, -5]))
      .subtract(rod(10, 3)),
    clip: standing(
      [
        [0, 0],
        [30, 0],
        [30, 1.2],
        [1.2, 1.2],
        [1.2, 18],
        [6, 21],
        [5.4, 22],
        [0, 19],
      ],
      12,
    ),
    wedge: standing(
      [
        [0, 0],
        [60, 0],
        [0, 34],
      ],
      30,
    ),
    spacer: outline(
      Array.from({ length: 6 }, (_, i) => [9 * Math.cos((i * Math.PI) / 3), 9 * Math.sin((i * Math.PI) / 3)]),
      35,
    ).subtract(rod(35, 4.2)),
  };
}

/** Shapes that need supports, chosen after the support estimate was settled, to judge it. */
export function heldShapes({ Manifold }) {
  const box = (x, y, z, at = [0, 0, 0]) => Manifold.cube([x, y, z]).translate(at);
  return {
    mushroom: Manifold.cylinder(25, 6, 6, 96).add(
      Manifold.sphere(22, 96).translate([0, 0, 25]).trimByPlane([0, 0, 1], 20),
    ),
    window: box(50, 12, 50).subtract(box(30, 12, 25, [10, 0, 12])),
    "side tube": Manifold.cylinder(60, 12, 12, 96)
      .subtract(Manifold.cylinder(60, 9, 9, 96))
      .rotate([90, 0, 0])
      .translate([0, 30, 12]),
    hook: box(8, 15, 60)
      .add(box(35, 15, 8, [0, 0, 52]))
      .add(box(8, 15, 25, [27, 0, 30])),
  };
}

/** Shapes that need supports, used to settle the support estimate. Only the supports are compared. */
export function hangingShapes({ Manifold }) {
  const box = (x, y, z, at = [0, 0, 0]) => Manifold.cube([x, y, z]).translate(at);
  return {
    table: box(50, 40, 4, [0, 0, 26]).add(box(8, 8, 26, [21, 16, 0])),
    arch: box(60, 20, 40).subtract(Manifold.cylinder(20, 20, 20, 96).rotate([90, 0, 0]).translate([30, 20, 0])),
    egg: Manifold.sphere(15, 96).scale([1, 1, 1.4]).translate([0, 0, 21]),
    shelf: box(10, 40, 50)
      .add(box(40, 40, 5, [10, 0, 45]))
      .add(box(30, 40, 5, [10, 0, 15])),
  };
}

/**
 * Chosen after `printShapes` showed that thin walls read up to 11.5% heavy, and
 * committed before that was put right, so that they can judge the change.
 */
export function thinShapes({ Manifold, CrossSection }) {
  const box = (x, y, z, at = [0, 0, 0]) => Manifold.cube([x, y, z]).translate(at);
  const rod = (h, r, at = [0, 0, 0], r2 = r) => Manifold.cylinder(h, r, r2, 96).translate(at);
  return {
    tube: rod(50, 15).subtract(rod(50, 13.6)),
    "soap dish": box(90, 60, 22)
      .subtract(box(86.4, 56.4, 20, [1.8, 1.8, 2]))
      .add(box(1.8, 56.4, 12, [45, 1.8, 2])),
    channel: box(100, 24, 24).subtract(box(100, 19.2, 21.6, [0, 2.4, 2.4])),
    "lamp shade": rod(60, 32, [0, 0, 0], 18).subtract(rod(60, 29.8, [0, 0, 0], 15.8)),
    "thin fins": Manifold.union([
      box(40, 40, 3),
      ...[0, 1, 2, 3, 4, 5].map((i) => box(1 + 0.3 * i, 40, 20, [i * 7, 0, 3])),
    ]),
    letters: new CrossSection([
      [
        [0, 0],
        [24, 0],
        [24, 1.5],
        [1.5, 1.5],
        [1.5, 14],
        [18, 14],
        [18, 15.5],
        [1.5, 15.5],
        [1.5, 28.5],
        [24, 28.5],
        [24, 30],
        [0, 30],
      ],
    ]).extrude(12),
  };
}

/**
 * Shapes to develop the estimate against. They are not the ones that judge it.
 * They are like the parts in trial 0.5, whose slicer figures were already known.
 */
export function knownShapes({ Manifold }) {
  const box = (x, y, z, at = [0, 0, 0]) => Manifold.cube([x, y, z]).translate(at);
  const rod = (h, r, at = [0, 0, 0], r2 = r) => Manifold.cylinder(h, r, r2, 96).translate(at);
  const posts = [
    [8, 8],
    [82, 8],
    [8, 62],
    [82, 62],
  ];
  return {
    dome: Manifold.sphere(15, 128)
      .translate([0, 0, 13])
      .subtract(box(40, 40, 20, [-20, -20, -20])),
    base: box(90, 70, 40)
      .subtract(box(84, 64, 37, [3, 3, 3]))
      .add(Manifold.union(posts.map(([x, y]) => rod(38, 3.5, [x, y, 2]))))
      .subtract(Manifold.union(posts.map(([x, y]) => rod(10, 1.25, [x, y, 30])))),
    lid: box(90, 70, 3)
      .add(box(83.4, 63.4, 4, [3.3, 3.3, 3]).subtract(box(79.4, 59.4, 4, [5.3, 5.3, 3])))
      .subtract(rod(3, 12, [45, 35, 0])),
    arm: box(120, 20, 8)
      .add(rod(8, 10, [0, 10, 0]))
      .add(rod(8, 10, [120, 10, 0]))
      .subtract(rod(8, 3, [0, 10, 0])),
    ...Object.fromEntries(
      [1, 1.3, 1.7, 2, 2.3, 2.6, 3.4].map((w) => [
        `${w} mm wall`,
        box(40, 40, 30).subtract(box(40 - 2 * w, 40 - 2 * w, 30, [w, w, 0])),
      ]),
    ),
    funnel: rod(30, 12, [0, 0, 0], 25).subtract(rod(27, 9, [0, 0, 3], 22)),
  };
}

/** Layer heights, walls and infill across a slicer's normal range, for `gridShapes`. */
export const gridSettings = Object.fromEntries(
  [0.1, 0.2, 0.3].flatMap((layer_mm) =>
    [1, 2, 4].flatMap((walls) =>
      [0, 0.15, 0.4, 1].map((infill) => [
        `${layer_mm} mm, ${walls} walls, ${infill * 100}%`,
        { ...settings.everyday, layer_mm, walls, infill },
      ]),
    ),
  ),
);

/** Settings at the edges, to find how far the estimate holds. Sliced for `gridShapes` too. */
export const edgeSettings = {
  "no skin": { ...settings.everyday, top_layers: 0, bottom_layers: 0 },
  "thin skin": { ...settings.everyday, top_layers: 2, bottom_layers: 2 },
  "thick skin": { ...settings.everyday, top_layers: 9, bottom_layers: 9 },
  "8 walls": { ...settings.everyday, walls: 8 },
  "0.4 mm lines": { ...settings.everyday, line_mm: 0.4 },
  "0.6 mm lines": { ...settings.everyday, line_mm: 0.6 },
  "0.07 mm layers": { ...settings.everyday, layer_mm: 0.07 },
  "0.35 mm layers": { ...settings.everyday, layer_mm: 0.35 },
};

/**
 * Ordinary parts that no rule was fitted to. They were chosen and committed after
 * the rules for bridges, thin walls and empty prints were settled, to judge them.
 */
export function gridShapes({ Manifold, CrossSection }) {
  const box = (x, y, z, at = [0, 0, 0]) => Manifold.cube([x, y, z]).translate(at);
  const rod = (h, r, r2 = r, at = [0, 0, 0]) => Manifold.cylinder(h, r, r2, 72).translate(at);
  const spin = (points) => new CrossSection([points]).revolve(72);
  return {
    "phone case": box(74, 150, 10)
      .subtract(box(71, 147, 9, [1.5, 1.5, 1.2]))
      .subtract(box(24, 24, 2, [10, 116, -0.5])),
    "name plate": box(70, 25, 1.4)
      .add(box(50, 3, 1, [10, 6, 1.4]))
      .add(box(40, 3, 1, [10, 14, 1.4])),
    "hinge leaf": box(40, 30, 2.4)
      .add(rod(12, 4).rotate([0, 90, 0]).translate([0, 0, 4]))
      .add(rod(12, 4).rotate([0, 90, 0]).translate([28, 0, 4]))
      .subtract(rod(40, 1.6).rotate([0, 90, 0]).translate([0, 0, 4]))
      .subtract(rod(6, 2, 2, [10, 20, -1]))
      .subtract(rod(6, 2, 2, [30, 20, -1]))
      .trimByPlane([0, 0, 1], 0),
    bowl: spin([
      [0, 0],
      [18, 0],
      [38, 24],
      [36, 24],
      [17, 2],
      [0, 2],
    ]),
    terraces: box(50, 50, 4)
      .add(box(38, 38, 4, [4, 4, 4]))
      .add(box(24, 24, 4, [8, 8, 8]))
      .add(box(10, 10, 8, [12, 12, 12])),
    "chess pawn": spin([
      [0, 0],
      [12, 0],
      [12, 4],
      [6, 9],
      [4.5, 22],
      [8, 25],
      [4, 27],
      [7, 32],
      [5, 37],
      [0, 39],
    ]),
    "wall hook": box(20, 4, 50)
      .add(box(20, 25, 5, [0, 4, 0]))
      .add(box(20, 4, 14, [0, 25, 0])),
    "cable tray": box(100, 30, 18).subtract(box(98.4, 28.4, 18, [0.8, 0.8, 1])),
    "low dome": Manifold.sphere(60, 120).trimByPlane([0, 0, 1], 50).translate([0, 0, -50]),
    "tall post": rod(90, 7, 5).subtract(rod(80, 2.5, 2.5, [0, 0, 15])),
  };
}

/**
 * Plain parts that an outside reviewer found the first rules got wrong. The rules
 * were corrected on these, so they prove nothing new, but they must stay right.
 */
export function plainShapes({ Manifold }) {
  const block = (x, y, z) => Manifold.cube([x, y, z]);
  const tray = (wall, floor) =>
    block(60, 40, 15).subtract(block(60 - 2 * wall, 40 - 2 * wall, 15).translate([wall, wall, floor]));
  return {
    "1 mm plate": block(80, 60, 1),
    "1.5 mm plate": block(80, 60, 1.5),
    "tray with 1 mm walls": tray(1, 1),
    "tray with 0.6 mm walls": tray(0.6, 1),
    "stepped block": block(40, 40, 10).add(block(20, 40, 20)),
  };
}

export const plainSettings = {
  "0.1 mm": { ...settings.everyday, layer_mm: 0.1 },
  "0.3 mm": { ...settings.everyday, layer_mm: 0.3 },
  "0.2 mm, 0%": { ...settings.everyday, infill: 0 },
};
