// The lid: a roof on two walls that stand on the base, open where the arm comes out.
// All sizes are in mm, and y points up. The base's top is at y = -50.
const sizes = {
  height: { label: "Height above the base", value: 60, min: 40, max: 150 },
  width: { label: "Width", value: 60, min: 20, max: 200 },
  depth: { label: "Depth", value: 60, min: 40, max: 200 },
  wall: { label: "Wall thickness", value: 2, min: 1, max: 5 },
};

function main(cad, { height, width, depth, wall }) {
  const floor = -50;
  const block = cad.makeBox([-width / 2, floor, -depth / 2], [width / 2, floor + height, depth / 2]);
  const room = cad.makeBox([-width, floor - 1, wall - depth / 2], [width, floor + height - wall, depth / 2 - wall]);
  return block.cut(room);
}
