// "Point at it and ask": one part, wire or requirement is handed to the AI with
// exactly what it is, and openform keeps what it was, to show what changed.
import type { JointAt, PinAt, Project } from "@openform/contracts";
import { known } from "@openform/twin";
import { filesOf } from "../cad/files";
import { visible } from "../sessions/visible";
import { massText } from "../words";

export interface Subject {
  record: "part" | "piece" | "joint" | "wire" | "requirement";
  id: string;
  /** Where joints are turned to in the model at the moment of asking, when they are not as drawn. */
  pose?: readonly JointAt[];
}

/** Names can come from anywhere, and these words go to an agent. So hidden letters are seen, and no name makes a line of its own. */
const plain = (text: string) => visible(text).replace(/\s+/g, " ");

const listOf = {
  part: "parts",
  piece: "instances",
  joint: "joints",
  wire: "wires",
  requirement: "requirements",
} as const;
const recordOf = (project: Project, { record, id }: Subject) =>
  (project[listOf[record]] as { id: string }[]).find((r) => r.id === id);

function pinName(project: Project, at: PinAt) {
  const piece = project.instances.find((i) => i.id === at.instance_id);
  const pin = project.parts.find((p) => p.id === piece?.part_id)?.pins.find((p) => p.id === at.pin_id);
  return `${piece?.name ?? at.instance_id} ${pin?.label ?? at.pin_id}`;
}

/** Such as `the wire from Button A to Uno 2`. */
export function subjectName(project: Project, subject: Subject): string | undefined {
  const { id } = subject;
  if (subject.record === "wire") {
    const wire = project.wires.find((w) => w.id === id);
    return wire && `the wire from ${pinName(project, wire.from)} to ${pinName(project, wire.to)}`;
  }
  if (subject.record === "piece") {
    const piece = project.instances.find((i) => i.id === id);
    return piece && `the piece "${piece.name}"`;
  }
  if (subject.record === "joint") {
    const joint = project.joints.find((j) => j.id === id);
    return joint && `the joint "${joint.name}"`;
  }
  if (subject.record === "part") {
    const part = project.parts.find((p) => p.id === id);
    return part && `the part "${part.name}"`;
  }
  const requirement = project.requirements.find((r) => r.id === id);
  return requirement && `the requirement "${requirement.text}"`;
}

/** A record as a person reads it: what it says of each thing. */
function fields(project: Project, { record, id, pose }: Subject): Record<string, string> {
  const posed = Object.fromEntries(
    (pose ?? []).flatMap(({ joint_id, position }) => {
      const joint = project.joints.find((j) => j.id === joint_id);
      return joint && position ? [[`In the model, ${joint.name} is turned or slid to`, `${Math.round(position)}`]] : [];
    }),
  );
  if (record === "piece") {
    const piece = project.instances.find((i) => i.id === id);
    if (!piece) return {};
    const part = project.parts.find((p) => p.id === piece.part_id);
    return {
      Name: piece.name,
      "Made from the part": `${part?.name} (parts/${piece.part_id}.json)`,
      Place: piece.place.state === "known" ? `${piece.place.at_mm.join(", ")} mm` : "not known",
      ...(part &&
        filesOf(project, part.id).made && {
          Shape: `version ${filesOf(project, part.id).made?.artifact.latest.version}`,
        }),
      ...posed,
    };
  }
  if (record === "joint") {
    const joint = project.joints.find((j) => j.id === id);
    if (!joint) return {};
    const nameOf = (of: string) => project.instances.find((i) => i.id === of)?.name ?? of;
    const { moves } = joint;
    return {
      Name: joint.name,
      Holds: `${nameOf(joint.child)} on ${nameOf(joint.parent)}`,
      Moves: moves.motion,
      ...(moves.motion !== "fixed" && {
        "Goes from": known(moves.lowest) === undefined ? "not said" : String(known(moves.lowest)),
        "Goes to": known(moves.highest) === undefined ? "not said" : String(known(moves.highest)),
      }),
      ...posed,
    };
  }
  if (record === "wire") {
    const wire = project.wires.find((w) => w.id === id);
    return wire
      ? { From: pinName(project, wire.from), To: pinName(project, wire.to), Colour: wire.colour ?? "not said" }
      : {};
  }
  if (record === "requirement") {
    const requirement = project.requirements.find((r) => r.id === id);
    return requirement ? { Text: requirement.text, Priority: requirement.priority } : {};
  }
  const part = project.parts.find((p) => p.id === id);
  if (!part) return {};
  const { made } = filesOf(project, id);
  const pieces = project.instances.filter((i) => i.part_id === id);
  return {
    Name: part.name,
    "How many": String(part.count),
    ...(part.mass.from === "supplied" &&
      part.mass.mass.state === "known" && { Mass: `${part.mass.mass.number} ${part.mass.mass.unit}` }),
    Weight: massText(part.mass, (material) => project.materials.find((m) => m.id === material)?.name),
    Pins: part.pins.map((p) => p.label).join(", ") || "none",
    ...Object.fromEntries(
      Object.entries(part.settings).map(([name, s]) => [
        `Setting "${name}"`,
        "value" in s ? String(s.value) : JSON.stringify(s),
      ]),
    ),
    ...(made && { Shape: `version ${made.artifact.latest.version}` }),
    ...Object.fromEntries(
      pieces.map((i) => [
        `Place of ${i.name}`,
        i.place.state === "known" ? `${i.place.at_mm.join(", ")} mm` : "not known",
      ]),
    ),
  };
}

/** What was handed over, as it was then. */
export interface Before {
  subject: Subject;
  name: string;
  fields: Record<string, string>;
  json: string;
}

export function before(project: Project, subject: Subject): Before | undefined {
  const [name, record] = [subjectName(project, subject), recordOf(project, subject)];
  if (!name || !record) return undefined;
  return { subject, name, fields: fields(project, subject), json: JSON.stringify(record) };
}

export interface Difference {
  what: string;
  before: string;
  after: string;
}

/** What is another thing now. Empty while nothing is, and "gone" when it is no longer there. */
export function since(project: Project, { subject, fields: old, json }: Before): Difference[] | "gone" {
  const record = recordOf(project, subject);
  if (!record) return "gone";
  const now = fields(project, subject);
  const found = [...new Set([...Object.keys(old), ...Object.keys(now)])]
    .filter((what) => old[what] !== now[what])
    .map((what) => ({ what, before: old[what] ?? "not there", after: now[what] ?? "not there" }));
  if (found.length || JSON.stringify(record) === json) return found;
  return [{ what: "Other figures", before: "as they were", after: "changed, and not listed here" }];
}

/** What the user sends. It ends where they say what they want. */
export function pointedText(project: Project, subject: Subject): string | undefined {
  const [name, record] = [subjectName(project, subject), recordOf(project, subject)];
  if (!name || !record) return undefined;
  const file = `${listOf[subject.record]}/${subject.id}.json`;
  const pieces = subject.record === "part" ? project.instances.filter((i) => i.part_id === subject.id) : [];
  const { source } = subject.record === "part" ? filesOf(project, subject.id) : {};
  return [
    `This is about ${plain(name)}, and about nothing else in the project.`,
    `Its record is ${file}, and it says now:`,
    ...Object.entries(fields(project, subject)).map(([what, value]) => `- ${plain(what)}: ${plain(value)}`),
    ...(pieces.length
      ? [`Its pieces in the product: ${pieces.map((i) => `${plain(i.name)} (instances/${i.id}.json)`).join(", ")}.`]
      : []),
    ...(source
      ? [
          `Its shape comes from ${plain(source.cad.path)}. Do not change that file or what openform made from it. Tell me the sizes or the shape that you propose, and I change it in openform.`,
        ]
      : []),
    "Change only what I ask for, in the project itself, and tell me what you changed. If it needs a change of something else too, ask me first.",
    "What I want: ",
  ].join("\n");
}
