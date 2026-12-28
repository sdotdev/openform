# The shape of a part

openform makes a 3D shape from code. A file of code that you write does not become a shape by itself: put the code in the `shape` of a part in an openform design block, which openform adds. That also draws a part that is there already and has no shape: use its exact name, and an `at` for each piece that stands nowhere. Without such a block in your instructions, give the user the code and say that it is not in the model yet.

The code is JavaScript with a `sizes` object and `main(cad, sizes)`, which returns one solid. All sizes are in mm and z points up. Each size has a `label`, a `value`, a `min` and a `max`, and the user can change it in the app. There are no imports and nothing but `cad` and plain JavaScript.

A box with a lid's room cut out, open at the top:

```js
const sizes = {
  width: { label: "Width", value: 90, min: 50, max: 200 },
  depth: { label: "Depth", value: 70, min: 40, max: 200 },
  height: { label: "Height", value: 25, min: 10, max: 60 },
  wall: { label: "Wall", value: 2, min: 1, max: 5 },
};
function main(cad, { width, depth, height, wall }) {
  const outside = cad.drawRoundedRectangle(width, depth, 6).sketchOnPlane("XY").extrude(height);
  const inside = cad.drawRoundedRectangle(width - 2 * wall, depth - 2 * wall, 4).sketchOnPlane("XY").extrude(height).translateZ(wall);
  return outside.cut(inside);
}
```

A plate with square holes for key switches. The 14 mm is a guess to check against the switch's own datasheet, so say so:

```js
const sizes = {
  keys: { label: "Keys in a row", value: 3, min: 1, max: 6 },
  pitch: { label: "Key spacing", value: 19, min: 17, max: 25 },
  hole: { label: "Hole", value: 14, min: 12, max: 16 },
};
function main(cad, { keys, pitch, hole }) {
  let plate = cad.makeBox([0, 0, 0], [keys * pitch, pitch, 1.5]);
  for (let n = 0; n < keys; n++) {
    const x = n * pitch + (pitch - hole) / 2;
    const y = (pitch - hole) / 2;
    plate = plate.cut(cad.makeBox([x, y, -1], [x + hole, y + hole, 3]));
  }
  return plate;
}
```

## A script in build123d

For what part code cannot make, such as a sweep, a loft, a hollowed shell or a thread. Simple boxes stay part code. The script is Python and leaves its finished solid in `part`. A size is a plain number with a comment, `[min:max]` and a label, with `(deg)` or `(count)` after the range if it is not in mm. Not there: lettering, files, 3MF, SVG and DXF.

```python
from build123d import *

width = 60  # [20:200] Width
depth = 40  # [20:200] Depth
wall = 2  # [1:5] Wall

with BuildPart() as tray:
    Box(width, depth, 15)
    fillet(tray.edges().filter_by(Axis.Z), 4)
    offset(amount=-wall, openings=tray.faces().sort_by(Axis.Z)[-1])
part = tray.part
```

A design block takes part code only. Give a script to the user to put into the Parts tab, with "Make a part from a Python script", and say that it is not in the model yet.

## Look at it

If you have the tool "shape", try the code with it first, with `language` "build123d" for a script. Look at the picture it returns: a part that is wrong in a way no rule names, such as a hole on the wrong face, shows there. Repair and try again. Then check with "fit" that it stands clear of the other pieces.
