// Buttons that open the design in a program of the user's own. Only programs that
// are on this computer are offered, and the core asks before it starts one.
import type { Format } from "@openform/cad";
import { Button } from "@openform/ui";
import { useEffect, useState } from "react";
import { useProject } from "../context";
import { openIn, programsHere } from "../transport";
import { useCad, useCadState } from "./context";
import { exactOf, printable } from "./fit";

type Program = Awaited<ReturnType<typeof programsHere>>[number];

const NAMES: Record<Program, string> = { bambu: "Bambu Studio", fusion: "Fusion", arduino: "Arduino IDE" };
const FILES: Partial<Record<Program, Format>> = { bambu: "3mf", fusion: "step" };

export function OpenIn() {
  const { opened } = useProject();
  const { project, access } = opened;
  const cad = useCad();
  const state = useCadState(cad);
  const [here, setHere] = useState<Program[]>([]);
  const [waiting, setWaiting] = useState(false);
  const [said, say] = useState("");

  useEffect(() => {
    let gone = false;
    // In a browser alone there is nothing that could look.
    programsHere().then(
      (found) => !gone && setHere(found),
      () => {},
    );
    return () => {
      gone = true;
    };
  }, []);

  const sketch = project.artifacts.find(
    (a) => a.kind === "sketch" && a.latest.files.some((f) => f.path.endsWith(".ino")),
  );
  const toPrint = project.parts.some((p) => printable(project, p.id) && exactOf(project, p.id));
  // Writing a file changes the project, which a reader may not.
  const offered = access.mode === "read_write" ? here.filter((p) => (p === "arduino" ? sketch : toPrint && cad)) : [];
  if (offered.length === 0) return null;
  const busy = waiting || state?.work !== undefined;

  const open = async (program: Program) => {
    if (busy) return;
    setWaiting(true);
    say("");
    try {
      const format = FILES[program];
      // Why a file was not written is said with the other news about files.
      const artifact = format ? await cad?.printableFile(format) : sketch?.id;
      if (artifact) say(await openIn(project.manifest.id, program, artifact));
    } catch (error) {
      say(String(error));
    } finally {
      setWaiting(false);
    }
  };

  return (
    <fieldset className="flex flex-wrap items-center gap-2" aria-label="Open in another program">
      {offered.map((program) => (
        <Button
          key={program}
          variant="outline"
          size="sm"
          className="aria-disabled:opacity-50"
          aria-disabled={busy}
          onClick={() => void open(program)}
        >
          Open in {NAMES[program]}
        </Button>
      ))}
      <span role="status" className="text-muted-foreground">
        {said}
      </span>
    </fieldset>
  );
}
