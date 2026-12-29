// A 5 mm light with its two legs, the long one at -x. All sizes are in mm, and y points up.
function main(cad) {
  const up = [0, 1, 0];
  const rim = cad.makeCylinder(2.9, 1, [0, 6, 0], up);
  const glass = cad.makeCylinder(2.5, 5.2, [0, 6.8, 0], up);
  const dome = cad.makeSphere(2.5).translate([0, 12, 0]);
  let light = rim.fuse(glass).fuse(dome);
  for (const x of [-1.27, 1.27]) light = light.fuse(cad.makeCylinder(0.3, 6.2, [x, 0, 0], up));
  return [{ shape: light, name: "Light", colour: "#e5484d" }];
}
