import { expect, it } from "vitest";
import { byPiece } from "./by-piece";

it("puts each line under the piece it names, the longer name first", () => {
  const project = {
    instances: [
      { name: "Light", part_id: "l" },
      { name: "Shoulder servo", part_id: "s" },
    ],
    parts: [
      { id: "l", name: "Red light" },
      { id: "s", name: "Servo (SG90)" },
    ],
  } as never;
  const lines = ["The weight is left out.", "Red light: heat.", "Shoulder servo has no friction figure."];
  expect(byPiece(lines, project)).toEqual([
    ["Every run", [lines[0]]],
    ["Light", [lines[1]]],
    ["Shoulder servo", [lines[2]]],
  ]);
});
