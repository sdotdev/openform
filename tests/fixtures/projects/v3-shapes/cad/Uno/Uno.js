// An Arduino Uno R3, drawn simply. All sizes are in mm, and y points up.
// The outline, the header pins and the two sockets for cables are figures of
// KiCad's footprint of the board. Heights are usual ones, and the chip and the
// reset button are only there to be seen.
// The far end, where the cables go in, is at z = 68.58.
const THICK = 1.6;

function main(cad) {
  // x goes along the board from the cable end, and y across it.
  const across = (y) => 26.67 - y;
  const along = (x) => 68.58 - x;
  const block = ([x1, x2], [y1, y2], low, high) =>
    cad.makeBox([across(y2), low, along(x2)], [across(y1), high, along(x1)]);
  // The middle of the board, and the part that sticks out at its end.
  let board = block([0, 66.04], [0, 53.34], 0, THICK).fuse(block([66.04, 68.58], [5.08, 37.85], 0, THICK));
  // A header's holes are 2.54 apart, and its block is as wide as that.
  const header = (first, last, y) => block([first - 1.27, last + 1.27], [y - 1.27, y + 1.27], THICK, THICK + 8.5);
  const more = [
    header(27.94, 45.72, 2.54),
    header(50.8, 63.5, 2.54),
    header(18.8, 41.66, 50.8),
    header(45.72, 63.5, 50.8),
    block([-6.35, 9.53], [32.38, 43.81], THICK, THICK + 11),
    block([-1.9, 11.43], [3.18, 12.07], THICK, THICK + 11),
    // The chip and the reset button.
    block([29, 64], [17, 24.6], THICK, THICK + 4),
    block([13, 19], [45, 48], THICK, THICK + 3),
  ];
  for (const one of more) board = board.fuse(one);
  return [{ shape: board, name: "Uno", colour: "#00858f" }];
}
