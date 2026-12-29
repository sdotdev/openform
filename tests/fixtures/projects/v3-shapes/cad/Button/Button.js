// A 12 mm push button: a square body with a round cap. All sizes are in mm, and y points up.
function main(cad) {
  const up = [0, 1, 0];
  const body = cad.makeCylinder(8, 3.5, [0, 0, 0], up).intersect(cad.makeBaseBox(12, 12, 12).translate([0, 0, -6]));
  const cap = cad.makeCylinder(3.5, 3.7, [0, 3.3, 0], up);
  return [{ shape: body.fuse(cap), name: "Button", colour: "#3a3f47" }];
}
