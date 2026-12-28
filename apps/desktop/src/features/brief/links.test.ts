import type { Project } from "@openform/contracts";
import { expect, test } from "vitest";
import { linksOf } from "./links";

const project = {
  parts: [{ id: "arm", name: "Arm" }],
  artifacts: [{ kind: "shape", about: { record: "part", id: "arm" } }],
  instances: [{ id: "arm-1", part_id: "arm", place: { state: "known" } }],
  wires: [],
  dossier: { links: [{ of: "Lifts 200 g", parts: ["arm", "Motor"], also: ["buy", "circuit"] }] },
} as unknown as Project;

test("links only to what the project has", () => {
  expect(linksOf("Lifts 200 g ", project)).toEqual({ parts: [{ name: "Arm", piece: "arm-1" }], also: ["buy"] });
});

test("guesses nothing from the words of a line", () => {
  expect(linksOf("The arm is black", project)).toEqual({ parts: [], also: [] });
});
