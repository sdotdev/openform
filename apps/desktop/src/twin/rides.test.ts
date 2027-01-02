import type { Project } from "@openform/contracts";
import { expect, it } from "vitest";
import { workedBy } from "./hands";

it("takes a press on a cap to the button that it is fixed to, and no other", () => {
  const project = {
    parts: [{ id: "button", twin_model: "push-button" }, { id: "cap" }],
    instances: [
      { id: "key", part_id: "button" },
      { id: "cap", part_id: "cap" },
      { id: "lid", part_id: "cap" },
    ],
    joints: [
      { parent: "key", child: "cap", moves: { motion: "fixed" } },
      { parent: "chassis", child: "key", moves: { motion: "fixed" } },
    ],
  } as unknown as Project;
  expect(["cap", "key", "lid"].map((id) => workedBy(project, id))).toEqual(["key", "key", "lid"]);
});
