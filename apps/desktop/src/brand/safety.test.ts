import type { Project } from "@openform/contracts";
import { describe, expect, it } from "vitest";
import { safety } from "./safety";

const project = (brief: string, ...names: string[]) =>
  ({
    manifest: { name: "Thing" },
    brief,
    parts: names.map((name, n) => ({ id: `${n}`, name, pins: [], settings: {} })),
    requirements: [],
    artifacts: [],
    instances: [],
  }) as unknown as Project;
const titles = (p: Project) => safety(p).map((f) => f.title);

describe("the safety check", () => {
  it("finds what is unsafe as drawn, first", () => {
    const found = safety(project("A kids' night light that plugs into 230V", "LiPo cell", "CR2032 coin cell"));
    expect(found.filter((f) => f.level === "stop").map((f) => f.title)).toEqual([
      "Mains or high voltage",
      "Lithium cell with no protection or charger",
      "Button or coin cell",
    ]);
    expect(found.at(-1)?.level).toBe("rule");
  });

  it("knows that a charger is there", () => {
    expect(titles(project("", "Protected LiPo cell", "TP4056 charger"))).toEqual(["Lithium battery"]);
    expect(titles(project("", "LiPo cell", "Protective cover"))).toContain(
      "Lithium cell with no protection or charger",
    );
  });

  it("says nothing about a thing with nothing in it", () => {
    expect(safety(project("A paperweight"))).toEqual([]);
  });
});
