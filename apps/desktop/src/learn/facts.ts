// What openform can say of one piece: from the project, from the run on screen,
// and in general. Each kind stands apart, and so does what is not known.
import type { InstanceId, Joint, Location, Part, PinAt, Project, Quantity } from "@openform/contracts";
import type { Frame } from "@openform/twin";
import { readingText } from "../twin/words";
import { ABILITY, JOINT, PART, ROLE, type Text } from "./texts";

/** One wired pin of the piece. */
export interface Wired {
  pin: string;
  /** What the pin is for, in general. */
  role: Text;
  /** What else it can do, in general. */
  can: Text[];
  /** Such as "Uno ~9", with the colour of the wire when the project gives one. */
  to: { colour?: string; other: string }[];
}

export interface Facts {
  name: string;
  here: string[];
  wires: Wired[];
  /** Absent when nothing has run. */
  run?: string[];
  general: Text[];
  unknown: string[];
}

const nameOf = ({ instances }: Project, id: InstanceId) => instances.find((i) => i.id === id)?.name ?? id;
const partOf = ({ instances, parts }: Project, id: InstanceId) =>
  parts.find((p) => p.id === instances.find((i) => i.id === id)?.part_id);
const list = new Intl.ListFormat("en", { type: "conjunction" });
const inUnit = (n: number, joint: Joint) => `${Number(n.toFixed(1))}${joint.moves.motion === "turns" ? "°" : " mm"}`;
/** A reason from a record, to stand after a colon. */
const because = (reason: string) => {
  const text = reason.trim().replace(/\.$/, "");
  return `${text.charAt(0).toLowerCase()}${text.slice(1)}`;
};

/** How it is held and what it moves, by the joints. */
function joined(project: Project, id: InstanceId) {
  const name = (other: InstanceId) => nameOf(project, other);
  const said: string[] = [];
  const up = project.joints.find((j) => j.child === id);
  const down = project.joints.filter((j) => j.parent === id);
  if (project.instances.find((i) => i.id === id)?.held)
    said.push("It is held still from outside, and all else is held by it.");
  if (up) {
    const on = name(up.parent);
    if (up.moves.motion === "fixed") said.push(`It is fixed to ${on}.`);
    else {
      const how = up.moves.motion === "turns" ? "turns" : "slides";
      const by = up.driven_by ? `${name(up.driven_by.motor)} moves it.` : "No motor moves it.";
      said.push(`It ${how} on ${on}, at the joint ${up.name}. ${by}`);
    }
  }
  const fixed = down.filter((j) => j.moves.motion === "fixed").map((j) => name(j.child));
  const moving = down.filter((j) => j.moves.motion !== "fixed").map((j) => name(j.child));
  if (fixed.length) said.push(`Fixed to it: ${list.format(fixed)}.`);
  if (moving.length) said.push(`Moving on it: ${list.format(moving)}.`);
  const drives = project.joints.filter((j) => j.driven_by?.motor === id);
  for (const { name: joint, child } of drives) said.push(`It moves ${name(child)}, at the joint ${joint}.`);
  return said;
}

function wired(project: Project, id: InstanceId, part: Part): Wired[] {
  const label = ({ instance_id, pin_id }: PinAt) => {
    const pin = partOf(project, instance_id)?.pins.find((p) => p.id === pin_id);
    return `${nameOf(project, instance_id)} ${pin?.label ?? pin_id}`;
  };
  return part.pins.flatMap(({ id: pin_id, label: pin, role, can }) => {
    const mine = (at: PinAt) => at.instance_id === id && at.pin_id === pin_id;
    const to = project.wires
      .filter((w) => mine(w.from) || mine(w.to))
      .map((w) => ({ ...(w.colour && { colour: w.colour }), other: label(mine(w.from) ? w.to : w.from) }));
    return to.length ? [{ pin, role: ROLE[role], can: can.map((it) => ABILITY[it]), to }] : [];
  });
}

function inRun(project: Project, id: InstanceId, frame: Frame) {
  const said: string[] = [];
  const reading = frame.readings[id];
  if (reading) said.push(`${readingText(reading)}.`);
  for (const joint of project.joints) {
    const now = frame.joints[joint.id];
    if (now && (joint.child === id || joint.driven_by?.motor === id))
      said.push(`${joint.name} is at ${inUnit(now.position, joint)}.`);
  }
  for (const { pieces, now } of frame.touches) {
    const other = pieces.find((piece) => piece !== id);
    if (!pieces.includes(id) || other === undefined) continue;
    said.push(now ? `It touches ${nameOf(project, other)}.` : `It touched ${nameOf(project, other)} before.`);
  }
  for (const { pins, text, now } of frame.problems)
    if (now && pins.some((pin) => pin.instance_id === id)) said.push(text);
  return said;
}

/** What is not known of the piece, with the reason that the record gives. */
function notKnown(project: Project, id: InstanceId, part: Part, shaped: boolean, frame?: Frame) {
  const said: string[] = [];
  const guessed: string[] = [];
  const look = (what: string, figure: Quantity | Location | undefined) => {
    if (figure?.state === "unknown") said.push(`${what}: ${because(figure.reason)}.`);
    else if (figure?.evidence.obtained === "estimate") guessed.push(what);
  };
  const place = project.instances.find((i) => i.id === id)?.place;
  if (place?.state === "unknown") said.push(`Where it goes: ${because(place.reason)}.`);
  if (!shaped) said.push("Its 3D shape.");
  if (part.mass.from === "supplied") look("Its weight", part.mass.mass);
  for (const joint of project.joints) {
    const { moves, name, driven_by } = joint;
    if (moves.motion === "fixed" || (joint.child !== id && driven_by?.motor !== id)) continue;
    look(`The lowest position of ${name}`, moves.lowest);
    look(`The highest position of ${name}`, moves.highest);
    look(`The friction of ${name}`, moves.friction);
    look(`What it takes to start ${name}`, moves.to_start);
    look(`How much of the motor's strength reaches ${name}`, driven_by?.efficiency);
  }
  if (guessed.length) said.push(`Only estimated: ${list.format(guessed.map((what) => because(what)))}.`);
  if (shaped && frame?.contact_unsure.includes(id))
    said.push("Whether it touches anything: its shape is too rough to tell.");
  const wires = new Set(
    project.wires
      .flatMap((w) => [w.from, w.to])
      .filter((p) => p.instance_id === id)
      .map((p) => p.pin_id),
  );
  const nowhere = part.pins.filter((p) => wires.has(p.id) && p.place.state === "unknown").map((p) => p.label);
  if (nowhere.length)
    said.push(
      `Where ${list.format([...new Set(nowhere)])} ${nowhere.length > 1 ? "are" : "is"} on it. Look for the printed name.`,
    );
  return said;
}

export function factsOf(project: Project, id: InstanceId, shaped: boolean, frame?: Frame): Facts | undefined {
  const part = partOf(project, id);
  if (!part) return undefined;
  const up = project.joints.find((j) => j.child === id && j.moves.motion !== "fixed");
  const model = part.twin_model === undefined ? undefined : PART[part.twin_model];
  // A part of the user's own needs no words on what it is. One that is bought and unknown to openform does.
  const strange = !model && (part.pins.length > 0 || part.actuator !== undefined);
  return {
    name: nameOf(project, id),
    here: joined(project, id),
    wires: wired(project, id, part),
    ...(frame && { run: inRun(project, id, frame) }),
    general: [...(model ? [model] : []), ...(up ? [JOINT[up.moves.motion]] : [])],
    unknown: [
      ...(strange ? ["What this part is. openform has no explanation for it."] : []),
      ...notKnown(project, id, part, shaped, frame),
    ],
  };
}
