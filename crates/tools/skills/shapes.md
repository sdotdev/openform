# The shape of a part

openform makes a 3D shape from code, and any shape can be made. A file of code that you write does not become a shape by itself. With the tool "save_shape" you give the code to openform, which builds it and keeps it as the part's shape. Without that tool, put the code in the `shape` of a part in an openform design block (with `"language": "build123d"` for a script), or give the user the code and say that it is not in the model yet.

## The order of work

1. Say to yourself what the forms are: for a desk lamp a heavy base, a curved neck, a hollow shade, a bulb. Note the size of each in mm, and where one meets the next.
2. Write one part's code, and try it with "shape". Look at the picture. Read `size_mm` against your note: a number comes from the answer, not from the picture. Give `cut` to see inside a hollow part.
3. Repair and try again until it is what you meant. When it fails twice in the same place, make it in smaller steps and try after each.
4. Keep it with "save_shape", with `at` where its pieces stand.
5. When all parts are there, call "look" and compare the whole product with what the user asked for. Then "fit": it says what overlaps and what only nearly touches. Repair, save, and look again.
6. Say what you did not check, in one sentence.

Name every dimension that someone may want to change as a size. For a print that goes together: walls of 1.2 mm or more, 0.3 mm between faces that move against each other, no part larger than the bed, and a part drawn the way it will be printed. "verify" checks these.

Print one body at a time the way it prints well. Something tall and narrow that stands on a wide base is a part of its own, printed lying down or on its own, with a tab that fits a slot in the base, 0.2 mm wider on each side. Keep a loaded neck lying in the layers, not standing across them.

openform weighs each printed part from its material and print settings, and the physics and the checks use that weight. Choose them for each part's job: ordinary parts 3 walls and 20% infill, a loaded part 4 walls and 40%, an arm or anything a small servo holds 2 walls and 10%. The user can change them under the part's material. In a design block give a part `"print": {"material": "pla", "walls": 2, "infill": 0.1}`.

All sizes are in mm and z points up. A part is drawn around its own zero point, and `at` puts that point in the product. Draw parts that meet around the same point, such as the foot of the neck, so that their places are easy to get right. Parts that are glued or screwed together must touch or overlap a little, and one part must be one body.

## Make it look like the thing

Someone who knows the real thing must recognise it in the picture. Before you code, list what makes it that thing, and draw those forms, not a box or a rod of the right size. A servo has its case, mounting ears with holes, the boss and shaft on one face, and a horn on the shaft. A gear motor has its gearbox, can, shaft and terminals. A wheel has a tyre, a hub with spokes or a dished face, and the hole for its axle; a gear has teeth. A board has its connectors and chips, a sensor its lens or probe, a button its cap and collar. Put each moving part in a part of its own, so that it can have a joint, and draw what moves it where the real one has it.

## Part code

JavaScript with a `sizes` object and `main(cad, sizes)`, which returns one solid. Each size has a `label`, a `value`, a `min` and a `max`, and the user can change it in the app. There are no imports and nothing but `cad` and plain JavaScript. It has boxes, cylinders, spheres, drawn outlines, `extrude`, `revolve`, `loftWith`, `cut`, `fuse`, `fillet` and `shell`. It has no sweep: for a curved tube use build123d.

A part with more than one colour: `main` returns `[{ shape, name, colour }, ...]`, each solid with a colour such as `"#e8731c"` (`colour`, not `color`). The picture of "shape" shows these colours. A solid with none shows its material.

One thing differs for a part that a person works (`twin_model` `joystick`, `push-button`, `key-switch`, `slide-switch`, `dial` or `rotary-encoder`): `main` returns `[{ shape, name }, ...]`, with the stick, cap, lever or shaft as a solid of its own that ends higher than the rest. That solid moves on screen when it is worked. A cap saved as its own part and fixed to a push button moves with it, and pressing the cap presses the button.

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

A round knob, turned from its outline. The outline is drawn from the side and turned about z:

```js
const sizes = {
  radius: { label: "Radius", value: 12, min: 6, max: 30 },
  height: { label: "Height", value: 14, min: 6, max: 40 },
};
function main(cad, { radius, height }) {
  const outline = cad.draw([0, 0]).hLine(radius).vLine(height * 0.6)
    .smoothSplineTo([radius * 0.6, height]).hLineTo(0).close();
  return outline.sketchOnPlane("XZ").revolve([0, 0, 1]);
}
```

Where another piece is fixed to this one (a hinge, a screw, a mating face), name the point in `mates(sizes)`, in the part's own directions. When the shape changes, the joint there moves with its name, and what hangs on it comes along. Without a name openform guesses from the box around the shape. build123d scripts cannot name points yet.

Such as `const mates = (sizes) => ({ elbow: [0, 0, sizes.length] });`.

## build123d, for any other shape

For a sweep, a loft, a hollowed shell, a thread or a free surface. Give `language` "build123d". The script is Python and leaves its finished solid in `part`. A size is a plain number with a comment, `[min:max]` and a label, with `(deg)` or `(count)` after the range if it is not in mm. Not there: lettering, files, 3MF, SVG and DXF.

A curved lamp neck: a tube swept along a path. The path starts upright and bends over to the front:

```python
from build123d import *

height = 220  # [80:400] Height
reach = 110  # [30:250] Reach to the front
radius = 7  # [3:20] Tube radius
wall = 1.6  # [1:4] Wall

path = Spline((0, 0, 0), (0, -reach * 0.15, height), (0, -reach, height * 0.9), tangents=((0, 0, 1), (0, -0.7, -0.7)))
ring = Plane(origin=path @ 0, z_dir=path % 0) * (Circle(radius) - Circle(radius - wall))
part = sweep(ring, path=path)
```

A lamp shade: an outline turned about its own axis, hollow and open below. A wall is made with `offset`, or as here by drawing both sides of it:

```python
from build123d import *

top = 22  # [10:60] Top radius
mouth = 65  # [30:120] Mouth radius
height = 75  # [30:150] Height
wall = 2  # [1:5] Wall

with BuildPart() as shade:
    with BuildSketch(Plane.XZ):
        with BuildLine():
            outer = Spline((top, height), (mouth * 0.75, height * 0.6), (mouth, 0))
            Line((mouth, 0), (mouth - wall, 0))
            Spline((mouth - wall, 0), (mouth * 0.75 - wall, height * 0.6 - wall), (top - wall, height - wall))
            Line((top - wall, height - wall), (0, height - wall))
            Line((0, height - wall), (0, height))
            Line((0, height), (top, height))
        make_face()
    revolve(axis=Axis.Z)
part = shade.part
```

A form that changes along its way, such as a handle or a duct, from outlines at several heights:

```python
from build123d import *

length = 100  # [40:250] Length

sections = [
    Pos(0, 0, 0) * Ellipse(22, 16),
    Pos(0, 0, length * 0.5) * Ellipse(14, 12),
    Pos(8, 0, length) * Ellipse(18, 18),
]
part = loft(sections)
```

## When it fails

- A sweep fails when the path bends tighter than the outline is wide. Widen the bend, or sweep the outline as a solid and hollow it afterwards.
- A fillet fails when its radius is larger than the smallest face beside it. Make it smaller, or fillet earlier.
- A warning about several bodies means that two forms only nearly meet. Let them overlap by 0.5 mm and fuse them.
- A boolean fails when two faces lie exactly on each other. Let the tool reach past the face it cuts.

## A plate with holes

Square holes for key switches. The 14 mm is a guess to check against the switch's own datasheet, so say so:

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

## Screws, inserts, hinges and wire channels

openform knows M2, M2.5 and M3 socket head screws, nuts, washers and heat-set inserts (`known_parts`, or `"known": "screw-m3x12"` in a design block). Use them as pieces where two parts are fastened, so that "verify" sees what holds a fixed joint and they are counted and bought. Do not draw your own.

| Hole in a print | M2 | M2.5 | M3 |
| --- | --- | --- | --- |
| Screw goes through | 2.4 | 2.9 | 3.4 |
| Head sinks in (wide × deep) | 4.4 × 2.2 | 5.1 × 2.7 | 6.1 × 3.2 |
| Heat-set insert, and wall round it | 3.2, 1.3 | 3.9, 1.6 | 4.0, 1.6 |
| Nut pocket, across the flats | 4.2 | 5.2 | 5.7 |

An insert's hole is at least 1 mm deeper than the insert. A screw into an insert or a nut must reach it: the printed thickness above it plus 3 to 6 mm of thread.

A hinge that stays where it is put: an M3 screw through both pieces, a washer between them and a nut that is tightened until it holds. Say that how stiff it is has not been measured.

A wire channel is a groove cut along the path the wires take, 3 mm wide and deep for two or three thin wires, open so that they can be laid in, and wider where a plug must pass:

```js
const sizes = {
  length: { label: "Length", value: 100, min: 40, max: 250 },
  channel: { label: "Wire channel", value: 3, min: 2, max: 8 },
};
function main(cad, { length, channel }) {
  const arm = cad.makeBox([0, 0, 0], [length, 14, 8]);
  return arm.cut(cad.makeBox([-1, 7 - channel / 2, 8 - channel], [length + 1, 7 + channel / 2, 9]));
}
```
