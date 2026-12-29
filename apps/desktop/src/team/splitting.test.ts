import type { ConnectionSetup, Project } from "@openform/contracts";
import { describe, expect, it } from "vitest";
import { example } from "../../../../crates/contracts/ts/example";
import { isBig, splitRun, splitTasks } from "./splitting";

const empty = { ...example, parts: [], tasks: [] } as Project;
const codex = (pays: "plan" | "key"): ConnectionSetup => ({
  provider: "codex",
  title: "Codex",
  state: "ready",
  gets: [],
  choice: { on: true, pays, accepts_plan_risk: false, crew_on_plan: false },
  models: [
    { id: "gpt-6.3-astra", name: "Astra", on: false },
    { id: "gpt-6.2-sol", name: "Sol", on: true },
  ],
  facts: {
    needs: "",
    costs: "",
    data: "",
    links: [],
    at_start: "",
    asks_who_pays: true,
    takes_key: true,
    keeps_key: false,
    can_sign_in: true,
    sign_in: "",
    can_sign_out: true,
    sign_out: "",
  },
});

describe("sharing a first request between agents", () => {
  it("is asked only for a first product with electronics in it", () => {
    expect(isBig("Design me a desk lamp that waves", empty)).toBe(true);
    expect(isBig("Make me a phone stand", empty)).toBe(false);
    expect(isBig("Make an LED blink", empty)).toBe(false);
    expect(isBig("Build a simple lamp", empty)).toBe(false);
    expect(isBig("How would you build a lamp?", empty)).toBe(false);
    expect(isBig("How do I make a robot arm", empty)).toBe(false);
    expect(isBig("Should I build the lamp with a servo", empty)).toBe(false);
    expect(isBig("Can you make me a robot arm with two servos?", empty)).toBe(true);
    expect(isBig("Make the lamp head smaller", example as Project)).toBe(false);
  });

  it("makes the circuit and the shapes side by side, and the program after the circuit", () => {
    const [brief, circuit, shapes, program] = splitTasks("Build a lamp", "x");
    expect(circuit?.waits_for).toEqual([brief?.id]);
    expect(shapes?.waits_for).toEqual([brief?.id]);
    expect(program?.waits_for).toEqual([circuit?.id]);
    expect(brief?.detail).toContain("Build a lamp");
  });

  it("uses plans alone, and none of the models that are switched off", () => {
    const run = splitRun([codex("plan")], undefined);
    expect(run?.at_once).toBe(2);
    expect(run?.models[0]?.models.map((m) => m.model)).toEqual(["gpt-6.2-sol", undefined]);
    expect(run?.budget).toEqual({ prompts: 8 });
    expect(splitRun([codex("key")], undefined)).toBeUndefined();
    expect(splitRun([codex("plan")], "claude")).toBeUndefined();
  });
});
