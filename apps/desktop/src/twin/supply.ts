// What the twin needs that is not in a record: built firmware and the solids of
// parts. The core reads both from the project folder. The browser tests stand in
// for the core, not for this file.
import type { CommandError, InstanceId, OpenedProject, PartId, Project, Simulation } from "@openform/contracts";
import type { Closeness, Shapes } from "@openform/twin";
import { lookUp, type Tested } from "../results/sources";
import { versionOf } from "../results/versions";
import type { Ask } from "../session";
import { made } from "./store";

export interface Read {
  /** The solids of each part that has any. */
  solids: Shapes;
  /** How far those solids are from the real part, where the file says. */
  closeness: Record<PartId, Closeness>;
  /** Why a part's shape could not be read, in the core's words. */
  failed: Record<PartId, string>;
}

export interface TwinSupply {
  /** The text of each board's `.hex` file, or the bytes of its `.bin`. Throws with words for the user. */
  firmware(project: Project, simulation: Simulation): Promise<Record<InstanceId, string | Uint8Array>>;
  shapes(project: Project): Promise<Read>;
  /** What a run is made from, as it is now. */
  sources(project: Project, simulation: Simulation): Promise<Tested>;
}

const strange = "openform gave an answer that this screen does not understand. Restart openform.";
const said = (error: CommandError) => new Error(`${error.message} ${error.next_step}`);

/** `atob` says nothing a user can act on when the text is damaged. */
function decoded(content: string, name: string) {
  try {
    return atob(content);
  } catch {
    throw new Error(`The firmware "${name}" is damaged. Build it again.`);
  }
}

export function coreSupply(ask: Ask, opened: () => OpenedProject | undefined = () => undefined): TwinSupply {
  return {
    async sources(project, simulation) {
      const now = opened();
      // The panels hand a project over only once they are drawn again.
      if (!now || made(now.project) !== made(project))
        return { unknown: "The project was read again meanwhile. Run it again." };
      return lookUp(ask, now, simulation);
    },
    async firmware(project, simulation) {
      const read = simulation.boards.map(async ({ instance_id, firmware }) => {
        const artifact = project.artifacts.find((a) => a.id === firmware.artifact_id);
        const version = await versionOf(ask, project, firmware);
        const file = version?.files.find((f) => /\.(hex|bin)$/.test(f.path));
        if (!file)
          throw new Error(
            `The firmware "${artifact?.name ?? firmware.artifact_id}" has no built file in version ${firmware.version}. Build it again.`,
          );
        const reply = await ask({
          command: "read_result",
          args: { project_id: project.manifest.id, result: firmware, path: file.path },
        });
        if (reply.result === "failed") throw said(reply.error);
        if (reply.answer.answer !== "file") throw new Error(strange);
        const { as, content } = reply.answer.value;
        const plain = as === "text" ? content : decoded(content, artifact?.name ?? firmware.artifact_id);
        const bytes = file.path.endsWith(".bin");
        return [instance_id, bytes ? Uint8Array.from(plain, (letter) => letter.charCodeAt(0)) : plain] as const;
      });
      return Object.fromEntries(await Promise.all(read));
    },
    async shapes(project) {
      const reply = await ask({ command: "read_shapes", args: { project_id: project.manifest.id } });
      if (reply.result === "failed") throw said(reply.error);
      if (reply.answer.answer !== "shapes") throw new Error(strange);
      const out: Read = { solids: {}, closeness: {}, failed: {} };
      for (const { part_id, shape } of reply.answer.value) {
        if (shape.read === "failed") {
          out.failed[part_id] = shape.why;
          continue;
        }
        out.solids[part_id] = shape.solids;
        const { past_mm, mesh_mm } = shape;
        if (past_mm !== undefined && mesh_mm !== undefined) out.closeness[part_id] = { past_mm, mesh_mm };
      }
      return out;
    },
  };
}
