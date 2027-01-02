// Made by openform's own AI. Not checked against a real board.
// Seeed XIAO ESP32-S3 Sense without its camera, drawn simply from seller figures (21 x 17.8 mm); heights are estimates. USB-C at -x. In mm.
// biome-ignore lint/correctness/noUnusedVariables: openform calls main
function main(cad) {
  const box = (x1, x2, y1, y2, z1, z2) => cad.makeBox([x1, y1, z1], [x2, y2, z2]);
  const main1 = box(-10.5, 10.5, -8.9, 8.9, 0, 1.2);
  const usb = box(-12, -4.5, -4.5, 4.5, 1.2, 4.4);
  const join = box(-2, 8, -6, 6, 1.2, 7);
  const sense = box(-3, 10.5, -8.9, 8.9, 7, 8.2);
  const socket = box(2.85, 6.85, -7, 7, 8.2, 9.25);
  return [
    { shape: main1, name: "Main board", colour: "#1d6b3a" },
    { shape: usb, name: "USB-C", colour: "#c9ccd2" },
    { shape: join, name: "Board connector", colour: "#2b2d33" },
    { shape: sense, name: "Sense board", colour: "#17181c" },
    { shape: socket, name: "Camera socket", colour: "#e9e7df" },
  ];
}
