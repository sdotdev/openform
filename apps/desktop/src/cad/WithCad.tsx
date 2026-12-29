import type { ReactNode } from "react";
import { KeptContext } from "../kept";
import { CadContext, type CadHolder } from "./context";
import { Drop } from "./Drop";

/** What the panels keep while the project is open: what is typed in their forms, and the CAD work. */
export function WithCad({
  cad,
  kept,
  shown,
  onFiles,
  children,
}: {
  cad: CadHolder;
  kept: Map<string, unknown>;
  /** Whether the project is on screen. If not, its panels are not there and files go elsewhere. */
  shown: boolean;
  /** Files were dropped, so show where they go. */
  onFiles: () => void;
  children: ReactNode;
}) {
  return (
    <KeptContext.Provider value={kept}>
      <CadContext.Provider value={cad}>
        {shown && <Drop onFiles={onFiles} />}
        {shown && children}
      </CadContext.Provider>
    </KeptContext.Provider>
  );
}
