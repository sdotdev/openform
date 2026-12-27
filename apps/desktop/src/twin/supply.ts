// What the twin needs that is not in a record: built firmware and the solids of
// parts. The core cannot read either from a project folder yet (package 2.7), so
// the app has none. The browser tests put their own file in this one's place.
import type { InstanceId, Project, Simulation } from "@openform/contracts";
import type { Shapes } from "@openform/twin";

export interface TwinSupply {
  /** False while the core cannot supply firmware. Then there is no Run panel. */
  readonly runs: boolean;
  /** The text of each board's `.hex` file. Throws with words for the user. */
  firmware(project: Project, simulation: Simulation): Promise<Record<InstanceId, string>>;
  /** The solids of each part that has any. */
  shapes(project: Project): Promise<Shapes>;
}

export const supply: TwinSupply = {
  runs: false,
  firmware: async () => {
    throw new Error("openform cannot read firmware files yet, so nothing can run.");
  },
  shapes: async () => ({}),
};
