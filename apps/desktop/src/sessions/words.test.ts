import type { RunLimits } from "@openform/contracts";
import { expect, test } from "vitest";
import { allowText, runText } from "./words";

const agents: RunLimits = {
  allows: {
    action: "start_agents",
    program: "/bin/codex",
    arguments: ["--in", "<its own folder>"],
    inside: "/data/crew/arm",
    at_once: 3,
    pays: "your plan for Codex",
  },
};

test("a yes for all agents of a run says what it is for", () => {
  const text = runText(agents);
  for (const part of ["/bin/codex --in <its own folder>", "up to 3 agents", "/data/crew/arm", "your plan for Codex"])
    expect(text).toContain(part);
  expect(allowText("allow_once", agents)).toBe("Only this one");
  expect(allowText("allow_for_run", agents)).toBe("All agents of this run");
});

test("any other yes keeps its name", () => {
  const command: RunLimits = {
    allows: { action: "run_command", commands: [{ program: "/bin/ls", arguments: [], folder: "/" }] },
  };
  for (const run of [undefined, command]) {
    expect(allowText("allow_once", run)).toBe("Allow once");
    expect(allowText("allow_for_run", run)).toBe("Allow for this run");
  }
});
