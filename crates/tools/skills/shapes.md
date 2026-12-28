# The shape of a part

openform makes a 3D shape from code. A file of code that you write does not become a shape by itself: put the code in the `shape` of a part in an openform design block, which the user adds with one press. Without such a block in your instructions, give the user the code and say that it is not in the model yet.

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

## Look at it

If you have the tool "shape", give it the code before you save it. Look at the picture it returns: a part that is wrong in a way no rule names, such as a hole on the wrong face, shows there. Repair and try again. Then check with "fit" that it stands clear of the other pieces.
