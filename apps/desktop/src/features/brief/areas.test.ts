import { example } from "@openform/contracts/example";
import { expect, test } from "vitest";
import { stageOf } from "./areas";

const area = (parts: string[]) => ({ name: "A", what: "B", parts, open: "" });

test("an area with no parts in the project is not designed", () => {
  expect(stageOf(area([]), example)).toEqual({ stage: "none", missing: [] });
  expect(stageOf(area(["Gripper"]), example)).toEqual({ stage: "none", missing: ["Gripper is not a part yet"] });
});

test("an area is modelled only when every part has a shape and a place", () => {
  const [part] = example.parts;
  if (!part) throw new Error("the example has parts");
  const bare = { ...example, artifacts: [] };
  expect(stageOf(area([part.name.toUpperCase()]), bare).stage).toBe("listed");
  expect(stageOf(area([part.name, "Gripper"]), example).stage).toBe("listed");
});
