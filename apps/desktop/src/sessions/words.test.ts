import type { RunLimits } from "@openform/contracts";
import { describe, expect, it, test } from "vitest";
import { allowText, asksBack, beginning, risks, runText, shortly } from "./words";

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

test("a question shows every danger that openform knows, and only leaves out what is none", () => {
  const start = [
    "/bin/codex is a link to /opt/codex",
    "It is given its own CODEX_HOME, PATH",
    "Codex has no sandbox on this computer. It can change any file that you can, run any program and use the network",
    "openform cannot confirm that Codex asks before it acts",
    "Something new that this screen does not know",
    // Only a path at the start makes it the note about a link.
    "Write anywhere in /home/me/a is a link to b",
  ];
  const of = (askedBy: "openform" | "agent", details: object) => risks({ askedBy, details: { raw: null, ...details } });
  expect(of("openform", { extra_access: start })).toEqual(start.slice(2).map((t) => `${t}.`));
  expect(of("openform", { hosts: ["example.org:443"] })).toEqual(["It connects to example.org:443."]);
  // An agent could write openform's own words, so nothing of its own is left out.
  expect(of("agent", { extra_access: start.slice(0, 2), command: "ls" })).toHaveLength(3);
  expect(of("agent", { files: [{ path: "a" }, { path: "b" }] })).toEqual(["This changes 2 files on this computer."]);
  expect(of("agent", { command: "x", hosts: ["https://a.b"] })).toEqual([
    "What it sends to https://a.b leaves this computer.",
  ]);
  expect(of("agent", {})).toEqual(["openform does not know what this can do. Look at the details first."]);
});

test("a text that does not fit says so", () => {
  expect(beginning("ls", 3, 10)).toEqual({ text: "ls", cut: false });
  expect(beginning("ls\n", 1, 10).cut).toBe(false);
  expect(beginning("ls\n\n\n\nrm -r /", 3, 100)).toEqual({ text: "ls\n\n…", cut: true });
  expect(beginning("a".repeat(11), 3, 10)).toEqual({ text: `${"a".repeat(10)}…`, cut: true });
});

test("an answer that ends with a question waits for the user", () => {
  const reply = (text: string) => [{ kind: "tool" }, { kind: "reply", text }];
  for (const text of ["Which servo?", "**Which servo?**\n", "Is it (this one?)"])
    expect(asksBack(reply(text))).toBe(true);
  expect(asksBack(reply("Which servo? I took the SG90."))).toBe(false);
  expect(asksBack([...reply("Which?"), { kind: "tool" }])).toBe(false);
  expect(asksBack([])).toBe(false);
});

describe("a step's line", () => {
  it("names a file of the project from the project's folder", () => {
    expect(shortly("Edit /work/arm/firmware/arm.ino", "/work/arm")).toBe("Edit firmware/arm.ino");
    expect(shortly("Edit C:\\Users\\s\\arm\\a.json", "C:\\Users\\s\\arm")).toBe("Edit a.json");
  });
  it("leaves every other path whole", () => {
    expect(shortly("Edit /work/armory/a", "/work/arm")).toBe("Edit /work/armory/a");
    expect(shortly("Read /etc/hosts", "")).toBe("Read /etc/hosts");
  });
});
