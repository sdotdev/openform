// OV2640 module, Union Image ZY-XSF3M2640B-V1.0. Looks along +z; the ribbon leaves towards -y
// and is drawn folded back to the board behind it. In mm.
function draw(cad) {
  const box = (x, y1, y2, z1, z2) => cad.makeBox([-x, y1, z1], [x, y2, z2]);
  const pad = box(4, -4, 4, 0, 0.5);
  const stiffener = box(3.75, -3.75, 3.75, 0.5, 0.95);
  const housing = box(4.25, -4.25, 4.25, 0.95, 2.65);
  const barrel = cad.makeCylinder(3.6, 2, [0, 0, 2.65]);
  const tip = cad.makeCylinder(2.7, 0.89, [0, 0, 4.65]);
  const glass = cad.makeCylinder(1.6, 0.3, [0, 0, 5.24]);
  // Neck 6 wide, 8 long in all: down 2.5, then back 5.5. Then the tail, 12.5 by 4 by 0.3.
  const ribbon = box(3, -6.75, -3.75, 0.5, 0.65).fuse(box(3, -6.75, -6.6, -5, 0.65));
  const tail = box(6.25, -6.75, -6.45, -9, -5);
  return [
    { shape: pad, name: "Foam pad", colour: "#33343a" },
    { shape: stiffener, name: "Stiffener", colour: "#8a8f98" },
    { shape: housing, name: "Lens housing", colour: "#17181c" },
    { shape: barrel, name: "Barrel", colour: "#222428" },
    { shape: tip.cut(glass.clone()), name: "Lens", colour: "#2a2c31" },
    { shape: glass, name: "Glass", colour: "#3a4a78" },
    { shape: ribbon, name: "Ribbon", colour: "#c98a2b" },
    { shape: tail, name: "Connector tail", colour: "#d9a23c" },
  ];
}
// biome-ignore lint/correctness/noUnusedVariables: openform calls main
function main(cad) {
  const bodies = draw(cad);
  return bodies.map((body, n) => ({
    ...body,
    shape: bodies.slice(n + 1).reduce((left, later) => left.cut(later.shape.clone()), body.shape),
  }));
}
