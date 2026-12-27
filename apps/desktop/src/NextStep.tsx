// What an empty panel offers: the one thing that can be done about it today.
import { Button } from "@openform/ui";
import type { DockviewApi } from "dockview-react";
import { createContext, useContext } from "react";
import { focusWhenDrawn, show } from "./dock";

export const DockContext = createContext<DockviewApi | undefined>(undefined);

/** Goes to where the product is described, which is where all work starts from. */
export function ToBrief() {
  const dock = useContext(DockContext);
  if (!dock) return null;
  return (
    <Button
      variant="outline"
      size="sm"
      className="mt-2"
      onClick={() => {
        show(dock, "brief");
        focusWhenDrawn("panel-brief");
      }}
    >
      Go to the Brief
    </Button>
  );
}
