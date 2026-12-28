import type { Language } from "./build";

/** The code that a new part begins with: small enough to read, with something of each kind to copy. */
export const STARTER = `// All sizes are in mm. Change a size in its field, or change this code.
const sizes = {
  width: { label: "Width", value: 60, min: 20, max: 300 },
  depth: { label: "Depth", value: 40, min: 20, max: 300 },
  height: { label: "Height", value: 5, min: 1, max: 100 },
  hole: { label: "Hole diameter", value: 4, min: 1, max: 10 },
};

function main(cad, { width, depth, height, hole }) {
  let plate = cad.drawRoundedRectangle(width, depth, 3).sketchOnPlane("XY").extrude(height);
  // One hole in each corner, 7 mm from the sides.
  for (const x of [-1, 1]) {
    for (const y of [-1, 1]) {
      const at = [x * (width / 2 - 7), y * (depth / 2 - 7), -1];
      plate = plate.cut(cad.makeCylinder(hole / 2, height + 2, at));
    }
  }
  return plate;
}
`;

const SCRIPT = `# All sizes are in mm. Change a size in its field, or change this script.
from build123d import *

width = 60  # [20:300] Width
depth = 40  # [20:300] Depth
height = 5  # [1:100] Height
hole = 4  # [1:10] Hole diameter

with BuildPart() as part:
    Box(width, depth, height, align=(Align.CENTER, Align.CENTER, Align.MIN))
    fillet(part.edges().filter_by(Axis.Z), 3)
    # One hole in each corner, 7 mm from the sides.
    with GridLocations(width - 14, depth - 14, 2, 2):
        Hole(hole / 2)
`;

export const STARTERS: Record<Language, string> = { "part code": STARTER, build123d: SCRIPT };
