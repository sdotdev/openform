import type { ArtifactRef, Asker, Event, SourceAt, ToolKind } from "@openform/contracts";
import { arm } from "./arm-geometry";

/**
 * SAMPLE DATA. A written story, not a recording: no agent, model, compiler or
 * simulator produced any of this. Every event says so in its `source`.
 */
type Payload<K extends Event["kind"]> = Extract<Event, { kind: K }>["payload"];
export const sampleRun = "sample-run";
export const sampleProject = "sample-desk-arm";
const events: Event[] = [];
const start = Date.UTC(2026, 11, 27, 9, 0, 0);
let clock = 0;
const taskOf = (agent: string) => `task-${agent}`;
const hasTask = new Set<string>();

/** Adds an event and gives its place in the list. */
function add<K extends Event["kind"]>(after: number, agent: string, kind: K, payload: Payload<K>) {
  clock += after;
  if (kind === "attempt.started") hasTask.add(agent);
  events.push({
    event_id: `sample-${events.length + 1}`,
    sequence: events.length + 1,
    timestamp: new Date(start + clock * 1000).toISOString(),
    source: "sample",
    schema_version: 1,
    project_id: sampleProject,
    run_id: sampleRun,
    ...(agent && { agent_id: agent, session_id: `session-${agent}`, turn_id: "turn-1" }),
    ...(hasTask.has(agent) && { task_id: taskOf(agent), attempt_id: `try-${agent}` }),
    kind,
    payload,
  } as unknown as Event);
  return events.length - 1;
}
const you: Asker = { who: "user" };
const by = (agent_id: string): Asker => ({ who: "agent", agent_id });
/** Events hold only ids. In the app, the names come from the project's records. */
const artifacts: Record<string, string> = {};
export const artifactName = (id: string) => artifacts[id];
const file = (name: string, version = 1): ArtifactRef => {
  const artifact_id = `sample-artifact-${name.replace(".", "-")}`;
  artifacts[artifact_id] = name;
  return { artifact_id, version };
};
const tested = (name: string, version = 1): SourceAt[] => [
  { source: { from: "artifact", artifact_id: file(name).artifact_id }, revision: `sample-${version}` },
];
const running = (who: string) => add(0.3, who, "task.state", { state: "running", waits_for: [] });
const finish = (after: number, who: string, state: "submitted" | "merged") =>
  add(after, who, "attempt.ended", {
    state,
    cost: { state: "unknown", reason: "this is sample data" },
    tokens: {},
  });
const blocked = (after: number, who: string, others: string[]) =>
  add(after, who, "task.state", { state: "blocked", waits_for: others.map(taskOf) });
const give = (after: number, who: string, title: string, from: Asker) =>
  add(after, who, "attempt.started", { title, from });
const calls: Record<string, number> = {};
const begin = (after: number, who: string, tool: ToolKind, label: string, part?: string) => {
  calls[who] = (calls[who] ?? 0) + 1;
  return add(after, who, "tool.started", { call: `call-${calls[who]}`, tool, label, ...(part && { part_id: part }) });
};
const end = (after: number, who: string, summary: string, files?: string[]) =>
  add(after, who, "tool.ended", {
    call: `call-${calls[who]}`,
    outcome: "completed",
    summary,
    ...(files && { files: files.map((path) => ({ path })) }),
    interrupted: false,
  });

const [claude, sonnet] = [
  { provider: "Claude", model: "Opus 5.6" },
  { provider: "Claude", model: "Sonnet 5.6" },
];
add(0, "", "run.started", { name: "Build the desk arm", started_by: you });
add(0, "lead", "agent.joined", { name: "Lead", discipline: "lead", tier: "lead", ...claude });
add(0.2, "mech", "agent.joined", {
  name: "Mechanical",
  discipline: "mechanical",
  tier: "discipline",
  reports_to: "lead",
  ...claude,
});
add(0.2, "fw", "agent.joined", {
  name: "Firmware",
  discipline: "firmware",
  tier: "discipline",
  reports_to: "lead",
  provider: "Codex",
});
add(0.2, "elec", "agent.joined", {
  name: "Electronics",
  discipline: "electronics",
  tier: "discipline",
  reports_to: "lead",
  ...sonnet,
});
add(0.2, "brand", "agent.joined", {
  name: "Brand",
  discipline: "brand",
  tier: "discipline",
  reports_to: "lead",
  provider: "Gemini",
});
add(0.2, "test", "agent.joined", {
  name: "Tester",
  discipline: "tester",
  tier: "discipline",
  reports_to: "lead",
  ...claude,
});
add(0.2, "cad", "agent.joined", {
  name: "Lid helper",
  discipline: "mechanical",
  tier: "helper",
  reports_to: "mech",
  ...sonnet,
});
add(0.2, "sweep", "agent.joined", {
  name: "Swing helper",
  discipline: "tester",
  tier: "helper",
  reports_to: "test",
  ...sonnet,
});

give(0.6, "lead", "Lead the desk arm", you);
running("lead");
add(1, "lead", "message.public", { text: "One desk arm. Press the button and it lifts out of its case." });
give(0.8, "mech", "Model the base, arm and lid", by("lead"));
running("mech");
give(0.4, "fw", "Write the servo sweep", by("lead"));
running("fw");
give(0.4, "elec", "Wire the servo and button", by("lead"));
running("elec");
give(0.4, "brand", "Draft the box label", by("lead"));
running("brand");
give(0.4, "test", "Check the full swing", by("lead"));
blocked(0.3, "test", ["mech", "fw"]);

begin(1, "mech", "read", "Measuring the lid", "lid");
begin(0.5, "elec", "read", "Tracing the servo wire", "servo");
begin(0.5, "fw", "read", "Reading the button pin", "button");
begin(0.4, "brand", "edit", "Drawing the label");
add(0.6, "mech", "drawing.added", {
  drawing_id: "lid-size",
  drawing: {
    part_id: "lid",
    shape: { type: "measure", from: [0, 14, 40], to: [-arm.before, 14, 40] },
    text: `${arm.before} mm`,
    tone: "agent",
  },
});
end(1, "elec", "Signal on pin 9, button on pin 2", ["wiring.json"]);
export const moments = { working: events.length - 1 } as Record<
  "working" | "handoff" | "clash" | "approval" | "fixed",
  number
>;
add(0.6, "elec", "handoff.sent", {
  to: "fw",
  artifact: file("wiring.json"),
  summary: "Servo signal is on pin 9. The button pulls pin 2 low.",
});
add(0.3, "elec", "cursor.left", {});
finish(0.2, "elec", "submitted");
end(0.4, "fw", "Button is on pin 2");
begin(0.4, "fw", "command", "Building arm-sweep.ino");
end(1.4, "mech", `Lid is ${arm.before} mm long`, ["lid.step", "arm.step"]);
add(0.4, "mech", "drawing.removed", { drawing_ids: ["lid-size"] });
add(0.4, "mech", "artifact.published", { artifact: file("lid.step", 1) });
add(0.4, "mech", "handoff.sent", {
  to: "test",
  artifact: file("lid.step"),
  summary: "First shape of the lid and arm.",
});
blocked(0.2, "test", ["fw"]);
add(0.3, "mech", "cursor.left", {});
end(1, "fw", "Built, 2 files changed", ["arm-sweep.ino", "arm-sweep.hex"]);
moments.handoff = add(0.5, "fw", "handoff.sent", {
  to: "test",
  artifact: file("arm-sweep.hex"),
  summary: "Sweeps from 0 to 90 degrees.",
});
add(0.2, "fw", "cursor.left", {});
add(0.5, "test", "task.state", { state: "running", waits_for: [] });
give(0.4, "sweep", "Step through the swing", by("test"));
running("sweep");
begin(0.5, "test", "command", "Watching for touching parts", "lid");
export const lifts = begin(0.8, "sweep", "command", "Lifting the arm", "arm");
end(2, "sweep", "Stopped at 29 degrees");
add(0.3, "test", "drawing.added", {
  drawing_id: "clash",
  drawing: { part_id: "lid", shape: { type: "circle", at: [-28, -5, 0] }, text: "Touches at 29°", tone: "problem" },
});
add(0.3, "test", "test.recorded", {
  name: "Full swing",
  passed: false,
  evidence: "the arm touches the lid at 29 degrees",
  tested: tested("lid.step"),
});
add(0.5, "test", "message.public", { to: by("mech"), text: "The arm hits the lid at 29 degrees." });
begin(0.8, "mech", "read", "Looking at the clash", "lid");
begin(0.4, "fw", "read", "Checking the sweep limit", "servo");
moments.clash = add(0.8, "mech", "message.public", {
  to: by("lead"),
  text: `I can shorten the lid from ${arm.before} to ${arm.after} mm.`,
});
end(0.7, "fw", "Could stop at 25 degrees instead");
add(0.4, "fw", "message.public", { to: by("lead"), text: "Or I stop the servo at 25 degrees." });
add(1, "lead", "message.public", { to: by("mech"), text: "Shorten the lid. Keep the full swing." });
end(0.5, "mech", "Lid is too long");
add(0.4, "mech", "drawing.added", {
  drawing_id: "cut",
  drawing: {
    part_id: "lid",
    shape: { type: "arrow", from: [-arm.before, 14, 40], to: [-arm.after, 14, 40] },
    text: `Cut back to ${arm.after} mm`,
    tone: "agent",
  },
});
moments.approval = add(0.5, "mech", "approval.requested", {
  approval_id: "ap-1",
  asked_by: "agent",
  title: `Shorten the lid to ${arm.after} mm?`,
  details: { reason: "It changes lid.step, which the box label also uses.", files: [{ path: "lid.step" }], raw: null },
  choices: ["allow_once", "refuse"],
});
add(2.5, "mech", "approval.closed", {
  approval_id: "ap-1",
  asked_by: "agent",
  outcome: "allowed",
  decision: "allow_once",
  interrupted: false,
});
give(0.4, "cad", "Shorten the lid", by("mech"));
running("cad");
begin(0.5, "cad", "edit", "Cutting the lid back", "lid");
export const cuts = end(1.4, "cad", `Lid is ${arm.after} mm long`, ["lid.step"]);
add(0.2, "mech", "drawing.removed", { drawing_ids: ["cut", "clash"] });
add(0.3, "cad", "artifact.published", { artifact: file("lid.step", 2) });
add(0.4, "cad", "handoff.sent", { to: "test", artifact: file("lid.step", 2), summary: "Shorter lid, same post." });
finish(0.2, "cad", "submitted");
add(0.1, "cad", "cursor.left", {});
add(0.1, "mech", "cursor.left", {});
add(0.1, "fw", "cursor.left", {});
end(0.2, "test", "Starting again with the new lid");
begin(0.4, "test", "command", "Watching for touching parts", "lid");
export const relifts = begin(0.6, "sweep", "command", "Lifting the arm", "arm");
end(2, "sweep", "Reached 90 degrees");
add(0.2, "test", "test.recorded", {
  name: "Full swing",
  passed: true,
  evidence: "nothing touches from 0 to 90 degrees",
  tested: tested("lid.step", 2),
});
add(0.3, "test", "drawing.added", {
  drawing_id: "clear",
  drawing: { part_id: "lid", shape: { type: "outline" }, text: "Clears by 7.6 mm", tone: "good" },
});
end(0.3, "test", "The arm clears the lid by 7.6 mm");
finish(0.2, "sweep", "merged");
finish(0.2, "test", "merged");
finish(0.4, "mech", "merged");
finish(0.2, "fw", "merged");
add(0.3, "test", "handoff.sent", {
  to: "lead",
  artifact: file("swing-report"),
  summary: "Nothing touches from 0 to 90 degrees.",
});
moments.fixed = add(0.8, "test", "message.public", { to: by("lead"), text: "The full swing is clear now." });
end(1, "brand", "Label drafted for a 20 mm lid", ["label.svg"]);
finish(0.4, "brand", "submitted");

export const sampleEvents: readonly Event[] = events;

/** Where the scripted arm and lid are after the event at a place in the list. */
export function poseAt(at: number) {
  return {
    angle: at >= relifts ? 90 : at >= cuts ? 0 : at >= lifts ? 29 : 0,
    lid: at >= cuts ? arm.after : arm.before,
  };
}
