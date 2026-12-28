// A project holds the newest version of each result. This asks the core for older ones,
// and is the one place that does.
import type { ArtifactRef, ArtifactVersion, CommandError, Project } from "@openform/contracts";
import type { Ask } from "../session";

const said = (error: CommandError) => new Error(`${error.message} ${error.next_step}`);

/** One version of a result. Absent when there is none. Throws with words for the user. */
export async function versionOf(
  ask: Ask,
  project: Project,
  { artifact_id, version }: ArtifactRef,
): Promise<ArtifactVersion | undefined> {
  const latest = project.artifacts.find((a) => a.id === artifact_id)?.latest;
  if (!latest || version > latest.version) return undefined;
  if (version === latest.version) return latest;
  const reply = await ask({
    command: "read_versions",
    args: { project_id: project.manifest.id, artifact_id, before: version + 1, most: 1 },
  });
  if (reply.result === "failed") throw said(reply.error);
  if (reply.answer.answer !== "versions")
    throw new Error("openform gave an answer that this screen does not understand. Restart openform.");
  return reply.answer.value.find((v) => v.version === version);
}
