// A quarter-watt resistor lying down, along x. All sizes are in mm, and y points up.
function main(cad) {
  const along = [1, 0, 0];
  const body = cad.makeCylinder(1.2, 6.3, [-3.15, 1.2, 0], along);
  const leads = cad.makeCylinder(0.3, 20, [-10, 1.2, 0], along);
  return [{ shape: body.fuse(leads), name: "Resistor", colour: "#d8b384" }];
}
