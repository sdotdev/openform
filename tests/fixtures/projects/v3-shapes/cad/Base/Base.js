// The plate that everything stands on, with the wall that holds the servo.
// All sizes are in mm, and y points up.
const sizes = {
  width: { label: "Width", value: 60, min: 40, max: 200 },
  depth: { label: "Depth", value: 180, min: 90, max: 250 },
  height: { label: "Height", value: 10, min: 3, max: 40 },
};

function main(cad, { width, depth, height }) {
  // It grows down from y = 10. The lid stands at its back, and the Uno in front of the lid.
  // Its corners are cut off.
  const [left, right, back, front, cut] = [-width / 2, width / 2, -45, depth - 45, 6];
  let plate = cad
    .draw([left + cut, back])
    .lineTo([right - cut, back])
    .lineTo([right, back + cut])
    .lineTo([right, front - cut])
    .lineTo([right - cut, front])
    .lineTo([left + cut, front])
    .lineTo([left, front - cut])
    .lineTo([left, back + cut])
    .close()
    .sketchOnPlane("XZ", -10)
    .extrude(height);
  // The servo hangs in a window of this wall by its two ears.
  const wall = cad.makeBox([-10, 10, -23.5], [10, 47, -21]);
  plate = plate.fuse(wall);
  for (const x of [-9.5, 7]) {
    const brace = cad
      .draw([10, -23.5])
      .lineTo([30, -23.5])
      .lineTo([10, -37])
      .close()
      .sketchOnPlane("YZ", x)
      .extrude(2.5);
    plate = plate.fuse(brace);
  }
  plate = plate.cut(cad.makeBox([-6.1, 17.5, -25], [6.1, 40.1, -20]));
  // A screw head near each corner of the plate.
  for (const x of [left + 7, right - 7]) {
    for (const z of [back + 13, front - 7]) plate = plate.fuse(cad.makeCylinder(3, 1.2, [x, 10, z], [0, 1, 0]));
  }
  return [{ shape: plate, name: "Base", colour: "#4a5261" }];
}
