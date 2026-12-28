// What openform hands an AI with a clash: what the run found, the records it is
// about, and how to answer so that openform can try the change. The user reads
// it first, and can change it.
import type { InstanceId, Joint, Project, Quantity, Simulation } from "@openform/contracts";
import { type Clash, standsStill } from "@openform/twin";
import { FENCE, type Remedy } from "../guide/blocks";
import { visible } from "../sessions/visible";
import type { Offer, Sized } from "./sizes";

/** Names can come from anywhere, and these words go to an agent. So hidden letters are seen, and no name makes a line of its own. */
const plain = (text: string) => visible(text).replace(/\s+/g, " ");

const place = (at: readonly number[]) => `[${at.map((n) => Number(n.toFixed(3))).join(", ")}]`;

const end = (q: Quantity) => (q.state === "known" ? `${q.number}` : "not known");

/** What the user sends when a change of the AI was no use. */
export const failedText = (why: string) =>
  `openform tried your change, and it does not help yet. ${plain(why)}\nPlease propose another one in the same way.`;

export interface Handed {
  project: Project;
  simulation: Simulation;
  clash: Clash;
  /** By part. Nothing for a part that is not made by code. */
  sizes: Record<string, Pick<Sized, "sizes"> | undefined>;
  /** What openform tried itself. */
  tried: readonly Offer[];
}

export function clashText({ project, simulation, clash, sizes, tried }: Handed): string {
  const piece = (id: InstanceId) => project.instances.find((i) => i.id === id);
  const name = (id: InstanceId) => `${plain(piece(id)?.name ?? id)} ("${id}")`;
  const how = (joint: Joint) => {
    const { moves } = joint;
    if (moves.motion === "fixed") return "It is fixed there.";
    const unit = moves.motion === "turns" ? "degrees" : "mm";
    const motor = joint.driven_by ? `, driven by ${name(joint.driven_by.motor)}` : "";
    return `It ${moves.motion} there by the joint "${joint.id}" (${plain(joint.name)}), from ${end(moves.lowest)} to ${end(moves.highest)} ${unit}${motor}.`;
  };
  const about = (id: InstanceId): string[] => {
    const one = piece(id);
    if (!one) return [];
    const joint = project.joints.find((j) => j.child === id);
    const own = sizes[one.part_id]?.sizes;
    return [
      `${name(id)}`,
      one.place.state === "known"
        ? `- It stands at ${place(one.place.at_mm)} mm at the start.`
        : "- Where it stands is not known.",
      joint
        ? `- ${name(joint.parent)} holds it. ${how(joint)}`
        : one.held
          ? "- Something outside the product holds it, such as a desk."
          : "- Nothing holds it.",
      ...(own?.length
        ? [
            `- It is made by code, as the part "${one.part_id}", with these sizes:`,
            ...own.map(
              (s) =>
                `  - "${s.id}": ${plain(s.label)}, now ${s.value}, from ${s.min} to ${s.max}${s.unit === "count" ? "" : s.unit === "deg" ? " degrees" : " mm"}`,
            ),
          ]
        : ["- It has no sizes that openform can change."]),
    ];
  };
  const up = simulation.up ?? project.manifest.up;
  return [
    `Please fix this clash. openform found it in a simulated run of ${simulation.seconds} s ("${plain(simulation.name)}"):`,
    plain(`${clash.text} ${clash.more}`),
    ...(clash.unsure ? [plain(clash.unsure)] : []),
    "Keep the two apart, leave at least 1 mm between them, and change as little as you can.",
    "",
    "What openform knows of them, with the ids of the project in quotes:",
    ...clash.pieces.flatMap(about),
    ...(up ? [`Up is ${place(up)}.`] : []),
    ...(tried.length
      ? [
          "",
          "openform tried these itself:",
          ...tried.map(
            (fix) => `- ${plain(fix.text)} ${fix.works ? "This works." : `Not enough: ${plain(fix.why_not ?? "")}`}`,
          ),
        ]
      : []),
    "",
    "Answer with one block like this, and a sentence or two on why. The figures here only show the form:",
    `\`\`\`${FENCE}`,
    // With spaces, so that the chat's box can break the line.
    JSON.stringify(example({ project, clash, sizes }), undefined, 1).replace(/\n\s*/g, " "),
    "```",
    'Give "sizes" of one of these two parts, or else "moves" and "stops". "moves" says where a piece stands, as [x, y, z] in mm, for a piece that does not move in the run. What hangs on it comes along. "stops" gives a joint a new end, further in than the one it has: {"joint": "its id", "highest": 40}. Leave out what you do not use.',
    "Do not change files of the project for this. openform tries your change in a whole run, shows me what came of it, and writes it when I say yes.",
  ].join("\n");
}

/** With real ids, so that the answer needs no guess. */
function example({ project, clash, sizes }: Pick<Handed, "project" | "clash" | "sizes">): Partial<Remedy> {
  const base = { kind: "fix" as const, pieces: clash.pieces, summary: "What changes, and why, in plain words." };
  const pieces = clash.pieces.flatMap((id) => project.instances.filter((i) => i.id === id));
  for (const { part_id } of pieces) {
    const size = sizes[part_id]?.sizes[0];
    if (size) return { ...base, sizes: [{ part: part_id, size: size.id, to: size.value }] };
  }
  const stands = pieces.find((i) => i.place.state === "known" && !i.held && standsStill(project, i.id)) ?? pieces[0];
  const to = stands?.place.state === "known" ? stands.place.at_mm : ([0, 0, 0] as [number, number, number]);
  return { ...base, moves: [{ piece: stands?.id ?? clash.pieces[0], to }] };
}
