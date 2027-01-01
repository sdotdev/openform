// Every electrical part of openform's library, once, laid out in rows on the table to look
// at. Nothing is wired and nothing runs. Screws, nuts and wheels are left out. z is up.

import { LIBRARY } from "../../library/src/index.ts";
import type { Definition } from "../tests/make-examples.test.ts";

const ROW_MM = 360;
const GAP_MM = 14;

let x = 0;
let y = 0;
let deep = 0;
const pieces: Definition["pieces"] = LIBRARY.filter((e) => e.kind !== "hardware" && e.figures.pins.length).map((e) => {
  const { min, max } = e.box_mm;
  const width = max[0] - min[0];
  if (x + width > ROW_MM) {
    x = 0;
    y += deep + GAP_MM;
    deep = 0;
  }
  const at: [number, number, number] = [x - min[0], -y - max[1], -min[2]];
  x += width + GAP_MM;
  deep = Math.max(deep, max[1] - min[1]);
  return [e.id, e.id, e.name, at];
});

export const everyPart: Definition = {
  key: "every-part",
  name: "Every part",
  tagline: "Every electrical part openform knows, side by side.",
  summary: "A table of all the boards, sensors, screens, motors and other electrical parts that openform comes with.",
  brand: { tagline: "All the parts", shape: "square", letters: "EP", ink: "#1b1b1b", paper: "#ffffff" },
  brief:
    "Every electrical part that openform knows, once each, to look at. Nothing is wired.\n\nThis is an example that came with openform.",
  pieces,
  places: {},
  wires: [],
};
