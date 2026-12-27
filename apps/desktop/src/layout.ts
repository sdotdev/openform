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

export const writeLayout = (layout: SerializedDockview) => localStorage.setItem(KEY, JSON.stringify(layout));
export const forgetLayout = () => localStorage.removeItem(KEY);
