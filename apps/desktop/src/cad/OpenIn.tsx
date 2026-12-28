// Buttons that open the design in a program of the user's own. Only programs that
// are on this computer are offered, and the core asks before it starts one.
import type { Format } from "@openform/cad";
import { Button } from "@openform/ui";
import { BoxIcon, CpuIcon, PrinterIcon } from "lucide-react";
import { useEffect, useState } from "react";
import { useProject } from "../context";
import { openIn, programsHere } from "../transport";
import { useCad, useCadState } from "./context";
import { exactOf, printable } from "./fit";

type Found = Awaited<ReturnType<typeof programsHere>>[number];
type Program = Found[0];

const NAMES: Record<Program, string> = { bambu: "Bambu Studio", fusion: "Fusion", arduino: "Arduino IDE" };
// Where the system gives no icon of the program itself.
const PLAIN = { bambu: PrinterIcon, fusion: BoxIcon, arduino: CpuIcon };
const FILES: Partial<Record<Program, Format>> = { bambu: "3mf", fusion: "step" };

/** Small keys for a bar of controls, and the news of what came of a press under them.
 * `only` leaves the one program that the place is about. */
export function OpenIn({ only }: { only?: Program }) {
  const { opened } = useProject();
  const { project, access } = opened;
  const cad = useCad();
  const state = useCadState(cad);
  const [here, setHere] = useState<Found[]>([]);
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
  const offered =
    access.mode === "read_write"
      ? here.filter(([p]) => (!only || p === only) && (p === "arduino" ? sketch : toPrint && cad))
      : [];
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
    <>
      <fieldset className="flex gap-0.5" aria-label="Open in another program">
        {offered.map(([program, icon]) => {
          const Plain = PLAIN[program];
          return (
            <Button
              key={program}
              variant="ghost"
              size="icon-sm"
              className="rounded-full aria-disabled:opacity-50"
              aria-label={`Open in ${NAMES[program]}`}
              title={`Open in ${NAMES[program]}`}
              aria-disabled={busy}
              onClick={() => void open(program)}
            >
              {icon ? <img src={icon} alt="" className="size-4" /> : <Plain aria-hidden />}
            </Button>
          );
        })}
      </fieldset>
      <p role="status" className="basis-full px-2 py-1 text-right text-muted-foreground text-xs empty:hidden">
        {said}
      </p>
    </>
  );
}
