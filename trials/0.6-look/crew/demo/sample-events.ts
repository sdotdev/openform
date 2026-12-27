import type { CrewEvent, EventKind } from "../src/index.ts";
import { arm } from "./arm-geometry.ts";

/**
 * SAMPLE DATA. A written story, not a recording: no agent, model, compiler or
 * simulator produced any of this. Every event says so in its `source`.
 */
type Payload<K extends EventKind> = Extract<CrewEvent, { kind: K }>["payload"];
const events: CrewEvent[] = [];
const start = Date.UTC(2026, 11, 27, 9, 0, 0);
let clock = 0;
const task: Record<string, string> = {};

function add<K extends EventKind>(after: number, agent: string, kind: K, payload: Payload<K>) {
  clock += after;
  const sequence = events.length;
  if (kind === "task.assigned") task[agent] = `task-${sequence}`;
  events.push({
    event_id: `sample-${sequence}`,
    sequence,
    timestamp: new Date(start + clock * 1000).toISOString(),
    run_id: "sample-desk-arm",
    agent_id: agent,
    task_id: task[agent],
    kind,
    payload,
    source: "sample",
    schema_version: 1,
  } as unknown as CrewEvent);
  return sequence;
}
const running = (who: string) => add(0.3, who, "task.state", { state: "running" });
const calls: Record<string, number> = {};
const begin = (after: number, who: string, label: string, part?: string) => {
  calls[who] = (calls[who] ?? 0) + 1;
  return add(after, who, "tool.started", { call_id: `${who}-${calls[who]}`, label, ...(part && { target: { part_id: part } }) });
};
const end = (after: number, who: string, summary: string, files?: string[], ok = true) =>
  add(after, who, "tool.ended", { call_id: `${who}-${calls[who]}`, ok, summary, ...(files && { files }) });

const [claude, sonnet] = [{ provider: "Claude", model: "Opus 5.6" }, { provider: "Claude", model: "Sonnet 5.6" }];
add(0, "lead", "agent.joined", { name: "Lead", discipline: "lead", tier: "lead", ...claude });
add(0.2, "mech", "agent.joined", { name: "Mechanical", discipline: "mechanical", tier: "discipline", reports_to: "lead", ...claude });
add(0.2, "fw", "agent.joined", { name: "Firmware", discipline: "firmware", tier: "discipline", reports_to: "lead", provider: "Codex" });
add(0.2, "elec", "agent.joined", { name: "Electronics", discipline: "electronics", tier: "discipline", reports_to: "lead", ...sonnet });
add(0.2, "brand", "agent.joined", { name: "Brand", discipline: "brand", tier: "discipline", reports_to: "lead", provider: "Gemini" });
add(0.2, "test", "agent.joined", { name: "Tester", discipline: "tester", tier: "discipline", reports_to: "lead", ...claude });
add(0.2, "cad", "agent.joined", { name: "Lid helper", discipline: "mechanical", tier: "helper", reports_to: "mech", ...sonnet });
add(0.2, "sweep", "agent.joined", { name: "Swing helper", discipline: "tester", tier: "helper", reports_to: "test", ...sonnet });

add(0.6, "lead", "task.assigned", { title: "Lead the desk arm", from: "you" });
running("lead");
add(1, "lead", "message.public", { text: "One desk arm. Press the button and it lifts out of its case." });
add(0.8, "mech", "task.assigned", { title: "Model the base, arm and lid", from: "lead" });
running("mech");
add(0.4, "fw", "task.assigned", { title: "Write the servo sweep", from: "lead" });
running("fw");
add(0.4, "elec", "task.assigned", { title: "Wire the servo and button", from: "lead" });
running("elec");
add(0.4, "brand", "task.assigned", { title: "Draft the box label", from: "lead" });
running("brand");
add(0.4, "test", "task.assigned", { title: "Check the full swing", from: "lead", waits_for: ["mech", "fw"] });
add(0.3, "test", "task.state", { state: "blocked", waits_for: ["mech", "fw"] });

begin(1, "mech", "Measuring the lid", "lid");
begin(0.5, "elec", "Tracing the servo wire", "servo");
begin(0.5, "fw", "Reading the button pin", "button");
begin(0.4, "brand", "Drawing the label");
add(0.6, "mech", "drawing.added", { drawing_id: "lid-size", drawing: { type: "measure", partId: "lid", from: [0, 14, 40], to: [-arm.before, 14, 40], text: `${arm.before} mm` } });
end(1, "elec", "Signal on pin 9, button on pin 2", ["wiring.json"]);
export const moments = { working: events.length - 1 } as Record<"working" | "handoff" | "clash" | "approval" | "fixed", number>;
add(0.6, "elec", "handoff.sent", { to: "fw", artifact: "wiring.json", summary: "Servo signal is on pin 9. The button pulls pin 2 low." });
add(0.3, "elec", "cursor.left", {});
add(0.2, "elec", "task.state", { state: "submitted" });
end(0.4, "fw", "Button is on pin 2");
begin(0.4, "fw", "Building arm-sweep.ino");
end(1.4, "mech", `Lid is ${arm.before} mm long`, ["lid.step", "arm.step"]);
add(0.4, "mech", "drawing.removed", { drawing_ids: ["lid-size"] });
add(0.4, "mech", "artifact.published", { artifact: "lid.step", revision: 1 });
add(0.4, "mech", "handoff.sent", { to: "test", artifact: "lid.step", summary: "First shape of the lid and arm." });
add(0.2, "test", "task.state", { state: "blocked", waits_for: ["fw"] });
add(0.3, "mech", "cursor.left", {});
end(1, "fw", "Built, 2 files changed", ["arm-sweep.ino", "arm-sweep.hex"]);
moments.handoff = add(0.5, "fw", "handoff.sent", { to: "test", artifact: "arm-sweep.hex", summary: "Sweeps from 0 to 90 degrees." });
add(0.2, "fw", "cursor.left", {});
add(0.5, "test", "task.state", { state: "running" });
add(0.4, "sweep", "task.assigned", { title: "Step through the swing", from: "test" });
running("sweep");
begin(0.5, "test", "Watching for touching parts", "lid");
export const lifts = begin(0.8, "sweep", "Lifting the arm", "arm");
end(2, "sweep", "Stopped at 29 degrees", undefined, false);
add(0.3, "test", "drawing.added", { drawing_id: "clash", drawing: { type: "circle", partId: "lid", at: [-28, -5, 0], text: "Touches at 29°", tone: "problem" } });
add(0.3, "test", "test.recorded", { name: "Full swing", passed: false, evidence: "the arm touches the lid at 29 degrees" });
add(0.5, "test", "message.public", { to: "mech", text: "The arm hits the lid at 29 degrees." });
add(0.8, "mech", "tool.started", { call_id: "mech-look", label: "Looking at the clash", target: { part_id: "lid" } });
begin(0.4, "fw", "Checking the sweep limit", "servo");
moments.clash = add(0.8, "mech", "message.public", { to: "lead", text: `I can shorten the lid from ${arm.before} to ${arm.after} mm.` });
end(0.7, "fw", "Could stop at 25 degrees instead");
add(0.4, "fw", "message.public", { to: "lead", text: "Or I stop the servo at 25 degrees." });
add(1, "lead", "message.public", { to: "mech", text: "Shorten the lid. Keep the full swing." });
add(0.5, "mech", "tool.ended", { call_id: "mech-look", ok: true, summary: "Lid is too long" });
add(0.4, "mech", "drawing.added", { drawing_id: "cut", drawing: { type: "arrow", partId: "lid", from: [-arm.before, 14, 40], to: [-arm.after, 14, 40], text: `Cut back to ${arm.after} mm` } });
moments.approval = add(0.5, "mech", "approval.requested", { approval_id: "ap-1", action: `Shorten the lid to ${arm.after} mm?`, reason: "It changes lid.step, which the box label also uses." });
add(2.5, "mech", "approval.resolved", { approval_id: "ap-1", allowed: true });
add(0.4, "cad", "task.assigned", { title: "Shorten the lid", from: "mech" });
running("cad");
begin(0.5, "cad", "Cutting the lid back", "lid");
export const cuts = end(1.4, "cad", `Lid is ${arm.after} mm long`, ["lid.step"]);
add(0.2, "mech", "drawing.removed", { drawing_ids: ["cut", "clash"] });
add(0.3, "cad", "artifact.published", { artifact: "lid.step", revision: 2 });
add(0.4, "cad", "handoff.sent", { to: "test", artifact: "lid.step", summary: "Shorter lid, same post." });
add(0.2, "cad", "task.state", { state: "submitted" });
add(0.1, "cad", "cursor.left", {});
add(0.1, "mech", "cursor.left", {});
add(0.1, "fw", "cursor.left", {});
end(0.2, "test", "Starting again with the new lid");
begin(0.4, "test", "Watching for touching parts", "lid");
export const relifts = begin(0.6, "sweep", "Lifting the arm", "arm");
end(2, "sweep", "Reached 90 degrees");
add(0.2, "test", "test.recorded", { name: "Full swing", passed: true, evidence: "nothing touches from 0 to 90 degrees" });
add(0.3, "test", "drawing.added", { drawing_id: "clear", drawing: { type: "outline", partId: "lid", text: "Clears by 7.6 mm", tone: "good" } });
end(0.3, "test", "The arm clears the lid by 7.6 mm");
add(0.2, "sweep", "task.state", { state: "accepted" });
add(0.2, "test", "task.state", { state: "accepted" });
add(0.4, "mech", "task.state", { state: "accepted" });
add(0.2, "fw", "task.state", { state: "accepted" });
add(0.3, "test", "handoff.sent", { to: "lead", artifact: "swing-report", summary: "Nothing touches from 0 to 90 degrees." });
moments.fixed = add(0.8, "test", "message.public", { to: "lead", text: "The full swing is clear now." });
end(1, "brand", "Label drafted for a 20 mm lid", ["label.svg"]);
add(0.4, "brand", "task.state", { state: "submitted" });

export const sampleEvents: readonly CrewEvent[] = events;

/** Where the scripted arm and lid are after a given event. */
export function poseAt(sequence: number) {
  return {
    angle: sequence >= relifts ? 90 : sequence >= cuts ? 0 : sequence >= lifts ? 29 : 0,
    lid: sequence >= cuts ? arm.after : arm.before,
  };
}
