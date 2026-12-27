import { useContext, useEffect, useState } from "react";
import { CadContext } from "./context";

const holdsFiles = (e: DragEvent) => e.dataTransfer?.types.includes("Files") ?? false;

/** Takes CAD files that are dropped anywhere on the window. Dragged panels are not files, and go on to the dock. */
export function Drop({ onFiles }: { onFiles: () => void }) {
  const holder = useContext(CadContext);
  const [over, setOver] = useState(false);
  useEffect(() => {
    const drag = (e: DragEvent) => {
      if (!holdsFiles(e)) return;
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = "copy";
      setOver(true);
    };
    const leave = (e: DragEvent) => {
      // Between two elements there is a next one. Out of the window there is none.
      if (e.relatedTarget === null) setOver(false);
    };
    const drop = (e: DragEvent) => {
      setOver(false);
      if (!holdsFiles(e)) return;
      e.preventDefault();
      const files = [...(e.dataTransfer?.files ?? [])];
      if (!files.length) return;
      onFiles();
      void holder?.get().then((cad) => cad?.open(files));
    };
    // Before the dock and the text fields, which would take it as text.
    const early = { capture: true };
    addEventListener("dragover", drag, early);
    addEventListener("dragleave", leave, early);
    addEventListener("drop", drop, early);
    return () => {
      removeEventListener("dragover", drag, early);
      removeEventListener("dragleave", leave, early);
      removeEventListener("drop", drop, early);
    };
  }, [holder, onFiles]);
  if (!over) return null;
  return (
    <div className="pointer-events-none fixed inset-2 z-50 grid place-items-center rounded-lg border-2 border-dashed border-primary bg-background/80">
      <p className="text-base font-medium">Drop a STEP or STL file to add it as a part</p>
    </div>
  );
}
