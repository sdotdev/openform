// The lid: a hood with sloped shoulders that stands on the base, open where the arm
// comes out, with a window at each end. All sizes are in mm, and y points up.
// The base's top is at y = -50.
const sizes = {
  height: { label: "Height above the base", value: 60, min: 40, max: 150 },
  width: { label: "Width", value: 60, min: 20, max: 200 },
  depth: { label: "Depth", value: 80, min: 40, max: 200 },
  wall: { label: "Wall thickness", value: 2, min: 1, max: 5 },
};

function main(cad, { height, width, depth, wall }) {
  const floor = -50;
  const top = floor + height;
  const half = depth / 2;
  const round = Math.min(10, depth / 4);
  // The cross-section as height and depth, run along x.
  const arch = (low, high, deep, r) =>
    cad
      .draw([low, -deep])
      .lineTo([high - r, -deep])
      .lineTo([high, r - deep])
      .lineTo([high, deep - r])
      .lineTo([high - r, deep])
      .lineTo([low, deep])
      .close()
      .sketchOnPlane("YZ", -width / 2)
      .extrude(width);
  let hood = arch(floor, top, half, round).cut(arch(floor, top - wall, half - wall, round - wall * (2 - Math.SQRT2)));
  const [wide, high] = [width / 2 - 7, floor + height - round - 8];
  const window = cad
    .draw([-wide, floor + 8])
    .lineTo([wide, floor + 8])
    .lineTo([wide, high - 6])
    .lineTo([wide - 6, high])
    .lineTo([6 - wide, high])
    .lineTo([-wide, high - 6])
    .close()
    .sketchOnPlane("XY", -depth)
    .extrude(2 * depth);
  hood = hood.cut(window);
  return [{ shape: hood, name: "Lid", colour: "#2f55b8" }];
}
