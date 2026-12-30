// What the user has in front of them in the 3D view, to go with what they write, so that
// "this piece" and "this joint" mean something to the AI.
import type { JointAt, Project } from "@openform/contracts";
import { expertWords } from "../roles";
import { visible } from "../sessions/visible";

const seen = new Map<string, string>();

/** A name, which may come from anywhere, on one line with its hidden letters seen. */
const plain = (text: string) => visible(text).replace(/\s+/g, " ");

export function lookingAt(project: Project, picked: string | undefined, pose: readonly JointAt[]) {
  const piece = project.instances.find((i) => i.id === picked);
  const moved = pose.flatMap(({ joint_id, position }) => {
    const joint = project.joints.find((j) => j.id === joint_id);
    if (!joint || !position) return [];
    return `joint "${plain(joint.name)}" is at ${Math.round(position)}${joint.moves.motion === "slides" ? " mm" : "°"}`;
  });
  const said = [...(piece ? [`the piece "${plain(piece.name)}" is picked`] : []), ...moved];
  seen.set(project.manifest.id, said.join(", "));
}

/** The request with what is on screen after it, in words the user reads too. */
export const withView = (project: string, words: string) => {
  const said = seen.get(project);
  return [words, said && `(In the 3D view: ${said}.)`, expertWords()].filter(Boolean).join("\n\n");
};
