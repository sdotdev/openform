// The arm. All sizes are in mm. The servo turns it at x = -40, y = 0.
const sizes = {
  length: { label: "Length", value: 80, min: 20, max: 120 },
  height: { label: "Height", value: 6, min: 3, max: 20 },
  width: { label: "Width", value: 12, min: 4, max: 40 },
};

function main(cad, { length, height, width }) {
  return cad.makeBox([-40, 0, -width / 2], [length - 40, height, width / 2]);
}
