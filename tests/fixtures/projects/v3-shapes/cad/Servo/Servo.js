// A micro servo of 9 g, drawn simply. All sizes are in mm. Its shaft points along
// x, 24 above the origin. 22.2 long, 32.2 with its ears, 11.8 wide, 31 to the top
// of its horn and 16 to its ears are the maker's figures. The rest is read off the
// maker's drawing.
function main(cad) {
  // From the bottom of the case towards the top of the horn, which meets the side of the arm.
  const block = ([u1, u2], [y1, y2], wide) =>
    cad.makeBox([37 - u2, y1, -wide / 2], [37 - u1, y2, wide / 2]);
  const shaft = 24;
  // The shaft is not in the middle, but near one end of the case.
  const top = shaft + 5.9;
  const round = (u1, u2, radius) => cad.makeCylinder(radius, u2 - u1, [37 - u2, shaft, 0], [1, 0, 0]);
  return block([0, 22.5], [top - 22.2, top], 11.8)
    .fuse(block([16, 18.5], [top - 27.2, top + 5], 11.8))
    .fuse(round(22.5, 27, 5.9))
    .fuse(round(27, 31, 2.4));
}
