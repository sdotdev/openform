// Where the panels are. A preference of this computer, kept between runs.
import type { SerializedDockview } from "dockview-react";

const KEY = "openform.layout.v1";

export function readLayout(): SerializedDockview | undefined {
  try {
    const found = JSON.parse(localStorage.getItem(KEY) ?? "null");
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

export const writeLayout = (layout: SerializedDockview) =>
  quietly(() => localStorage.setItem(KEY, JSON.stringify(layout)));
export const forgetLayout = () => quietly(() => localStorage.removeItem(KEY));
