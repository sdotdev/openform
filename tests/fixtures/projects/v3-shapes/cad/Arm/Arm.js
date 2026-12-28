// The arm: a link with a round boss where the servo turns it, at x = -40, y = 0.
// All sizes are in mm.
const sizes = {
  length: { label: "Length", value: 80, min: 20, max: 120 },
  height: { label: "Height above the shaft", value: 6, min: 3, max: 20 },
  width: { label: "Width", value: 12, min: 4, max: 40 },
};

function main(cad, { length, height, width }) {
  const tip = length - 40;
  // Seen from the side: a round boss around the shaft, and a bar that starts at it.
  // Nothing of the bar hangs below the shaft, or it would drag on the lid further up.
  let arm = cad
    .draw([-40, -6])
    .lineTo([-36.5, -6])
    .lineTo([-32, 0])
    .lineTo([tip, 0])
    .lineTo([tip, height])
    .lineTo([-40, height])
    .lineTo([-43.5, height])
    .lineTo([-46, height - 3.5])
    .lineTo([-46, -2.5])
    .lineTo([-43.5, -6])
    .close()
    .sketchOnPlane("XY", -width / 2)
    .extrude(width);
  // A slot that saves weight.
  const slot = tip - 8 - -30;
  if (slot > 8 && height >= 5) {
    const hole = cad
      .draw([-30, height / 2])
      .lineTo([-28, 1.5])
      .lineTo([-32 + slot, 1.5])
      .lineTo([-30 + slot, height / 2])
      .lineTo([-32 + slot, height - 1.5])
      .lineTo([-28, height - 1.5])
      .close()
      .sketchOnPlane("XY", -width)
      .extrude(2 * width);
    arm = arm.cut(hole);
  }
  // The screw that holds it on the servo.
  const screw = cad.makeCylinder(3, 1.6, [-40, 0, width / 2], [0, 0, 1]);
  return [{ shape: arm.fuse(screw), name: "Arm", colour: "#e8eaee" }];
}
