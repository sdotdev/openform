// The bought pieces of a four-wheel car kit that are no board or motor.
import { evidence, type Known, type Source, weighs } from "./known.ts";

const KIT: Source = {
  source:
    "Read off the parts in Lee Curiosity's car video, https://www.youtube.com/watch?v=Cw3SF7lulDo. No drawing gives the sizes.",
  supplied_by: "published_reference",
  obtained: "estimate",
};

function bought(
  id: string,
  name: string,
  product: string,
  about: string,
  kg: number,
  box_mm: Known["box_mm"],
  shape: string,
): Known {
  return {
    id,
    name,
    kind: "basic",
    about,
    words: ["car", "motor", "bracket", "robot", "kit"],
    product,
    notes: ["It comes with a car kit, so it is bought and not printed."],
    choices: [],
    figures: {
      mass: weighs({
        state: "known",
        number: kg,
        unit: "kg",
        evidence: evidence(KIT),
      }),
      pins: [],
      joined_pins: [],
      shared_limits: [],
      settings: { bought: { kind: "yes", value: true }, library: { kind: "word", value: id } },
    },
    sizes: { from: [KIT], estimates: "All of it." },
    box_mm,
    shape,
  };
}

export const car: readonly Known[] = [
  bought(
    "bracket-tt",
    "Motor bracket",
    "Metal L bracket for a TT gear motor",
    "A bent strip of metal that holds a TT gear motor under a plate, with two screws through each side.",
    0.004,
    { min: [-12, -12, -15], max: [12, 0, 0] },
    `// An L bracket for a TT motor. All sizes are in mm. Its flange lies under a plate at z = 0,
// and its leg hangs against the motor's side, which is at y = 0.
function main(cad) {
  const hole = (x, y) => cad.makeCylinder(1.6, 3, [x, y, -2.5]);
  let flange = cad.makeBox([-12, -12, -2], [12, 0, 0]);
  for (const x of [-7, 7]) flange = flange.cut(hole(x, -6));
  return [{ shape: flange.fuse(cad.makeBox([-12, -2, -15], [12, 0, 0])), name: "Steel", colour: "#b8bcc2" }];
}
`,
  ),
  bought(
    "switch-rocker",
    "Rocker switch",
    "Rocker switch on the red lead of a battery case",
    "The on and off switch that a car kit's battery case comes with, already wired into its red lead.",
    0.003,
    { min: [-7, -5, -8], max: [7, 5, 4] },
    `// A small rocker switch. All sizes are in mm. Its face rests on z = 0 and its body is below.
function main(cad) {
  const body = cad.makeBox([-5.8, -3.8, -8], [5.8, 3.8, 0]);
  const face = cad.makeBox([-7, -5, 0], [7, 5, 1.5]);
  const rocker = cad.makeBox([-5, -3, 1.5], [5, 3, 4]);
  return [{ shape: body.fuse(face), name: "Case", colour: "#1f2023" }, { shape: rocker, name: "Rocker", colour: "#d6322b" }];
}
`,
  ),
];
