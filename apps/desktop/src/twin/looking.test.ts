import type { Project } from "@openform/contracts";
import { expect, test } from "vitest";
import { lookingAt, withView } from "./looking";

test("says the picked piece and the moved joints with the request", () => {
  const project = {
    manifest: { id: "p" },
    instances: [{ id: "i", name: "Arm\nof lamp" }],
    joints: [{ id: "j", name: "Elbow", moves: { motion: "turns" } }],
  } as unknown as Project;
  lookingAt(project, "i", [{ joint_id: "j", position: 30.4 }] as never);
  expect(withView("p", "Make this longer")).toBe(
    'Make this longer\n\n(In the 3D view: the piece "Arm of lamp" is picked, joint "Elbow" is at 30°.)',
  );
  lookingAt(project, undefined, []);
  expect(withView("p", "Hi")).toBe("Hi");
});
