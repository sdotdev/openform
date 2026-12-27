// Where the panels are. A preference of this computer, kept between runs.
import type { SerializedDockview } from "dockview-react";

const KEY = "openform.layout.v2";
const STAGE = "openform.stage";

export function readLayout(stage: string): SerializedDockview | undefined {
  try {
    const found = JSON.parse(localStorage.getItem(`${KEY}.${stage}`) ?? "null");
    return found?.grid && found.panels ? found : undefined;
  } catch {
    return undefined;
  }
}

/** Storage can be full or refused. A preference not kept is not worth failing for. */
function quietly(work: () => void) {
  try {
    work();
  } catch {
    // The layout stays as it is on screen.
  }
}

export const writeLayout = (stage: string, layout: SerializedDockview) =>
  quietly(() => localStorage.setItem(`${KEY}.${stage}`, JSON.stringify(layout)));
/** Forgets one stage's panels, or those of every stage. */
export const forgetLayout = (stage?: string) =>
  quietly(() => {
    for (const each of stage ? [stage] : ["plan", "build", "test", "agents"]) localStorage.removeItem(`${KEY}.${each}`);
    if (!stage) localStorage.removeItem(STAGE);
  });

export function readStage(): string | undefined {
  try {
    return localStorage.getItem(STAGE) ?? undefined;
  } catch {
    return undefined;
  }
}
export const writeStage = (stage: string) => quietly(() => localStorage.setItem(STAGE, stage));
