import type { NotTaken, ProjectRecord } from "@openform/contracts";
import { describe, expect, it } from "vitest";
import { agentsWere, differences, nameOf, whyText } from "./words";

const need = (text: string, priority = "must") =>
  ({ record: "requirement", value: { id: "r1", text, priority } }) as ProjectRecord;

describe("changes that were not taken over", () => {
  it("never says who made them", () => {
    const all = Object.values(whyText) as string[];
    expect(all).toHaveLength(4);
    for (const said of [...all, agentsWere(["Claude Code"])]) {
      expect(said).not.toMatch(/(agent|Claude Code) (changed|removed|wrote|made)/i);
    }
    expect(agentsWere(["Claude Code"])).toBe("while Claude Code was working");
    expect(agentsWere(["Claude Code", "Codex"])).toBe("while Claude Code and Codex were working");
    expect(agentsWere([])).toBe("while an agent was working");
    const why: NotTaken = "goals";
    expect(whyText[why]).toContain("as it was");
  });

  it("shows only what is different, also when something is new or gone", () => {
    expect(differences(need("Lifts 200 g"), need("Lifts 20 g"))).toEqual([
      { field: "Text", now: "Lifts 200 g", written: "Lifts 20 g" },
    ]);
    expect(differences(need("a"), need("a"))).toEqual([]);
    expect(differences(undefined, { record: "brief", value: "New" })).toEqual([
      { field: "", now: "nothing", written: "New" },
    ]);
    const part = (list: unknown) =>
      ({ record: "part", value: { id: "a", pin_list: list } }) as unknown as ProjectRecord;
    expect(differences(part([{ x: 1 }]), part([{ x: 1 }, { x: 2 }]))).toEqual([
      { field: "Pin list › 2", now: "nothing", written: '{"x":2}' },
    ]);
  });

  it("calls a thing by its name", () => {
    expect(nameOf({ record: "brief" }, [])).toBe("The brief");
    expect(nameOf({ record: "requirement", id: "r1" }, [need("Lifts")])).toBe("Requirement “Lifts”");
    expect(nameOf({ record: "requirement", id: "r1" }, [undefined])).toBe("Requirement “r1”");
  });
});
