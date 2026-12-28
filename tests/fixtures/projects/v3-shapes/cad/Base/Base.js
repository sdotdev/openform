// The plate that everything stands on. All sizes are in mm, and y points up.
const sizes = {
  width: { label: "Width", value: 60, min: 40, max: 200 },
  depth: { label: "Depth", value: 180, min: 90, max: 250 },
  height: { label: "Height", value: 10, min: 3, max: 40 },
};

function main(cad, { width, depth, height }) {
  // It grows down from y = 10, where the servo stands on it.
  // The lid stands at its back, and the Uno in front of the lid.
  return cad.makeBox([-width / 2, 10 - height, -45], [width / 2, 10, depth - 45]);
}
