import { describe, expect, it } from "vitest";
import type { AgentSession, Item, SessionsState } from "../../sessions/store";
import { activityOf, handoffOf, inProject, rolesOf } from "./activity";

const tool = (label: string, more: Partial<Extract<Item, { kind: "tool" }>> = {}): Item => ({
  kind: "tool",
  call: "c1",
  label,
  tool: "other",
  outcome: undefined,
  interrupted: false,
  output: "",
  summary: undefined,
  files: [],
  ...more,
});
/** `saved` is what the events hold of it, and `text` what has come in all. */
const reply = (text: string, saved = text) =>
  ({ kind: "reply", block: "b1", text: saved, come: text }) as unknown as Item;

function at(items: Item[], more: Partial<SessionsState> = {}, ended?: object) {
  const session = { id: "s", turns: [{ id: "t", items, ended }] } as unknown as AgentSession;
  const state = { open: new Set(["s"]), stopping: new Set(), approvals: [], ...more } as unknown as SessionsState;
  const written = items.find((i) => i.kind === "reply") as { come: string } | undefined;
  return activityOf(state, session, "C:\\Users\\me\\lamp", (_turn, _block, saved) => written?.come ?? saved);
}

describe("what the agent is doing", () => {
  it("is nothing when no turn runs, or its program is not open", () => {
    expect(at([tool("x")], {}, { outcome: "completed" })).toBeUndefined();
    expect(at([tool("x")], { open: new Set() })).toBeUndefined();
    expect(at([tool("x")], { stopping: new Set(["s"]) as SessionsState["stopping"] })).toBeUndefined();
  });

  it("names the file that is written, and finds it in the project", () => {
    const label = "Create C:\\Users\\me\\lamp\\firmware\\lamp.ino";
    expect(at([tool(label, { tool: "edit" })])).toMatchObject({
      words: "Writing lamp.ino",
      view: "files",
      file: "firmware/lamp.ino",
      open: true,
    });
    const wires = tool("Edit /x", { tool: "edit", outcome: "completed", files: ["wires/a.json"] });
    expect(at([wires])).toMatchObject({ words: "Wrote a.json", view: "view3d" });
    const both = `Delete ${label.slice(7)}, ${label}`;
    expect(at([tool(both, { tool: "edit" })])?.words).toBe("Writing lamp.ino");
  });

  it("opens nothing for a file outside the project", () => {
    expect(inProject("/etc/hosts", "C:\\Users\\me\\lamp")).toBeUndefined();
    expect(inProject("../other/x", "/p")).toBeUndefined();
    expect(at([tool("Edit /etc/hosts", { tool: "edit" })])?.view).toBeUndefined();
  });

  it("says nothing of a step that was refused", () => {
    expect(at([tool("Create a.txt", { tool: "edit", outcome: "refused" })])?.words).toBe("Thinking");
  });

  it("follows openform's own tools under every program's names", () => {
    for (const label of ["openform_app: wiring", "mcp__openform_app__wiring", "openform_app.wiring"])
      expect(at([tool(label)])).toMatchObject({ words: "Checking the wiring", view: "view3d" });
  });

  it("stays with a step that still runs when one beside it is over", () => {
    const items = [tool("openform_app: run"), tool("openform_app: wiring", { outcome: "completed" })];
    expect(at(items)?.words).toBe("Running the simulation");
  });

  it("reads what a reply is writing", () => {
    const design = '```openform\n{"kind":"design","parts":[{"name":"Base"},{"id":"h","name":"Lamp head","pins":[';
    expect(at([reply(design)])).toMatchObject({ words: "Designing: Lamp head", view: "view3d" });
    expect(at([reply(`${design}]}]}\n\`\`\`\nThere.`)])?.words).toBe("Thinking");
    expect(at([reply("Hello there", "Hello")])?.words).toBe("Replying");
    expect(at([reply("Hello")])?.words).toBe("Thinking");
  });

  it("waits while the user is asked", () => {
    const approvals = [{ sessionId: "s" }] as unknown as SessionsState["approvals"];
    expect(at([tool("rm")], { approvals })?.words).toBe("Waiting for you");
  });
});

it("the step that sends a helper stands with that helper", () => {
  const sent = { kind: "tool", tool: "other", label: "model: Cut the grooves" } as never;
  expect(rolesOf([sent])).toEqual(["mechanical"]);
  expect(handoffOf(sent)?.task).toBe("Cut the grooves");
});
