// 2.42 inch 128x64 OLED, SSD1309, LCDWiki MC242GW. Shows along +z; zero is the middle of the
// board's front face. Header on the -x edge. The back parts block is a guess at where they sit. In mm.
function draw(cad) {
  const box = (x1, x2, y1, y2, z1, z2) => cad.makeBox([x1, y1, z1], [x2, y2, z2]);
  let board = box(-36, 36, -21.5, 21.5, -1.2, 0);
  for (const x of [-34, 34]) for (const y of [-19.5, 19.5]) board = board.cut(cad.makeCylinder(1.25, 3, [x, y, -2]));
  const glass = box(-30.25, 30.25, -18.5, 18.5, 0.85, 2.85);
  const frame = box(-31.05, 31.05, -19.4, 19.4, 0, 2.85).cut(glass.clone());
  // The part that lights up lies 0.1 below the glass around it, as on the small screen.
  const window = box(-27.505, 27.505, -11.05, 16.44, 2.65, 2.85);
  const lit = box(-27.505, 27.505, -11.05, 16.44, 2.65, 2.75);
  const back = box(-20, 20, -12, 12, -3.4, -1.2);
  const strip = box(-34.77, -32.23, -5.08, 7.62, -3.7, -1.2);
  let pins = box(-33.82, -33.18, -4.13, -3.49, -9.54, -1.2);
  for (const y of [-1.27, 1.27, 3.81, 6.35]) pins = pins.fuse(box(-33.82, -33.18, y - 0.32, y + 0.32, -9.54, -1.2));
  return [
    { shape: board, name: "Board", colour: "#1f57a8" },
    { shape: frame, name: "Metal frame", colour: "#b9bdc4" },
    { shape: glass.cut(window), name: "Glass", colour: "#101216" },
    { shape: lit, name: "Lit area", colour: "#0b2233" },
    { shape: back, name: "Back parts", colour: "#2b2d33" },
    { shape: strip.cut(pins.clone()), name: "Header", colour: "#17181c" },
    { shape: pins, name: "Header pins", colour: "#d4af37" },
  ];
}
// biome-ignore lint/correctness/noUnusedVariables: openform calls main
function main(cad) {
  return draw(cad);
}
