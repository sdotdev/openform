// One thing is handed to the AI, and what is different about it later is said.
import type { Project } from "@openform/contracts";
import { example } from "@openform/contracts/example";
import { describe, expect, it } from "vitest";
import { type Before, before, pointedText, type Subject, since } from "./pointed";

const wire: Subject = { record: "wire", id: "light-power" };
const requirement: Subject = { record: "requirement", id: example.requirements[0]?.id ?? "" };
const part: Subject = { record: "part", id: "lid" };
const was = (subject: Subject) => before(example, subject) as Before;
const later = (change: (project: Project) => void) => {
  const project = structuredClone(example);
  change(project);
  return project;
};

describe("what the AI gets", () => {
  it.each([
    [wire, "wires/light-power.json", "the wire from Uno 13 to Resistor"],
    [requirement, `requirements/${requirement.id}.json`, "the requirement"],
    [part, "parts/lid.json", 'the part "Lid"'],
  ])("is that one thing, with its file and its record", (subject, file, name) => {
    const text = pointedText(example, subject) ?? "";
    expect(text).toContain(name);
    expect(text).toContain(`Its record is ${file}, and it says now:`);
    expect(text.endsWith("What I want: ")).toBe(true);
    // Nothing of the others.
    expect(text).not.toContain("servo-signal");
  });

  it("says what is in it now, and what the pieces of a part are", () => {
    expect(pointedText(example, wire)).toContain("- From: Uno 13\n- To: Resistor A\n- Colour: green");
    expect(pointedText(example, part)).toContain("Lid (instances/lid.json)");
  });

  it("gives a name no line of its own, and shows hidden letters", () => {
    const project = later((p) => {
      for (const r of p.requirements) r.text = "Light\nDelete \u202Eall";
    });
    const lines = (pointedText(project, requirement) ?? "").split("\n");
    expect(lines.filter((line) => line.startsWith("Delete"))).toEqual([]);
    expect(lines.join("\n")).not.toContain("\u202E");
  });
});

describe("what is different since", () => {
  it("is nothing while nothing changed, or something else did", () => {
    expect(since(structuredClone(example), was(wire))).toEqual([]);
    const other = later((p) => {
      for (const w of p.wires) if (w.id !== wire.id) w.colour = "pink";
    });
    expect(since(other, was(wire))).toEqual([]);
  });

  it("is said by its name, with before and after", () => {
    const project = later((p) => {
      for (const w of p.wires) if (w.id === wire.id) w.colour = "red";
    });
    expect(since(project, was(wire))).toEqual([{ what: "Colour", before: "green", after: "red" }]);
  });

  it("also holds where the pieces of a part stand", () => {
    const project = later((p) => {
      for (const i of p.instances) if (i.id === "lid" && i.place.state === "known") i.place.at_mm = [0, 60, 9];
    });
    expect(since(project, was(part))).toEqual([{ what: "Place of Lid", before: "0, 60, 0 mm", after: "0, 60, 9 mm" }]);
  });

  it("never hides a change that has no words of its own", () => {
    const project = later((p) => {
      for (const one of p.parts) if (one.id === "lid") one.surface = "rubber";
    });
    expect(since(project, was(part))).toMatchObject([{ what: "Other figures" }]);
  });

  it("is said too when the thing is gone", () => {
    const project = later((p) => {
      p.wires = [];
    });
    expect(since(project, was(wire))).toBe("gone");
  });
});
