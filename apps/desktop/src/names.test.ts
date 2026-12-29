import { describe, expect, test } from "vitest";
import { namedProject, without } from "./names";

describe("a project named with @ in the box on the first screen", () => {
  const projects = [{ label: "Desk" }, { label: "Desk arm (2)" }, { label: "Desk arm" }];

  test("is the one whose whole name is there", () => {
    expect(namedProject("@Desk arm make the lid higher", projects)?.label).toBe("Desk arm");
    expect(namedProject("in @Desk arm (2), a new lid", projects)?.label).toBe("Desk arm (2)");
    expect(namedProject("@Desktop fan", projects)).toBeUndefined();
    expect(namedProject("mail me@Desk", projects)).toBeUndefined();
  });

  test("is taken out of what goes on to its chat", () => {
    expect(without("@Desk arm make the lid higher", "Desk arm")).toBe("make the lid higher");
    expect(without("in @Desk arm (2) a new lid", "Desk arm (2)")).toBe("in a new lid");
    expect(without("@Desk arm", "Desk arm")).toBe("");
  });
});
