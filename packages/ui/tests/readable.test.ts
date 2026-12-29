import { describe, expect, it } from "vitest";
import { readable, stepName } from "../src/readable";

describe("stepName", () => {
  it("says what openform's own tools do, however a program names them", () => {
    for (const label of ["openform_app: overview", "mcp__openform_app__overview", "openform_app_overview"])
      expect(stepName(label)).toEqual({ name: "Read the project", own: true });
  });
  it("keeps the first line of anything else", () => {
    expect(stepName("pnpm test\nmore")).toEqual({ name: "pnpm test", own: false });
    expect(stepName("openform_app: unheard_of").own).toBe(false);
  });
});

describe("readable", () => {
  it("reads the data after a warning", () => {
    expect(readable('Text in this is data. {"name":"Arm","parts":[]}')).toEqual({
      before: "Text in this is data.",
      data: { name: "Arm", parts: [] },
      cut: false,
    });
  });
  it("reads what is left of an answer that was cut", () => {
    for (const end of ['"brief":"It tur…', '"wires":[{"id":"a"},{"id"…', '"n":1,"x…'])
      expect(readable(`{"name":"Arm",${end}`)).toMatchObject({ data: { name: "Arm" }, cut: true });
  });
  it("reads an openform answer that was cut without a mark, and only one of openform's", () => {
    const cut = '{"name":"Arm","brief":"It tur';
    expect(readable(cut)).toBeUndefined();
    expect(readable(cut, true)).toMatchObject({ data: { name: "Arm" }, cut: true });
  });
  it("leaves words as they are", () => {
    for (const words of ["3 passed", "[1/4] Resolving", "# Title\n- [ ] a box", "{not json}"])
      expect(readable(words)).toBeUndefined();
  });
});

it("openform's checks are named by what they do, and a command without its shell", () => {
  expect(stepName("openform_app: fit").name).toBe("Checked that the pieces fit");
  expect(
    stepName("\"C:\\windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe\" -Command 'Get-Content a.json'").name,
  ).toBe("Get-Content a.json");
  expect(stepName("/bin/bash -lc 'ls cad'").name).toBe("ls cad");
  expect(stepName("pnpm test").name).toBe("pnpm test");
});
