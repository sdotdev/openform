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
const SHORT: Record<Program, string> = { bambu: "Bambu", fusion: "Fusion", arduino: "Arduino" };
// Where the system gives no icon of the program itself.
const PLAIN = { bambu: PrinterIcon, fusion: BoxIcon, arduino: CpuIcon };
const FILES: Partial<Record<Program, Format>> = { bambu: "3mf", fusion: "step" };

/** `over` puts it in the top right corner of the picture. */
export function OpenIn({ over }: { over: boolean }) {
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
  const offered = access.mode === "read_write" ? here.filter(([p]) => (p === "arduino" ? sketch : toPrint && cad)) : [];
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
    <div
      className={
        over ? "pointer-events-none absolute top-2 right-2 z-10 grid max-w-[60%] justify-items-end gap-1" : "grid gap-1"
      }
    >
      <fieldset
        className="pointer-events-auto flex gap-1 rounded-2xl border bg-card p-1"
        aria-label="Open in another program"
      >
        {offered.map(([program, icon]) => {
          const Plain = PLAIN[program];
          return (
            <Button
              key={program}
              variant="ghost"
              className="h-auto min-w-16 flex-col gap-1 px-2 py-1.5 aria-disabled:opacity-50"
              aria-label={`Open in ${NAMES[program]}`}
              title={`Open in ${NAMES[program]}`}
              aria-disabled={busy}
              onClick={() => void open(program)}
            >
              {icon ? <img src={icon} alt="" className="size-7" /> : <Plain aria-hidden className="size-7" />}
              <span className="text-xs">{SHORT[program]}</span>
            </Button>
          );
        })}
      </fieldset>
      <p
        role="status"
        className="pointer-events-auto rounded-lg bg-card px-2 py-1 text-muted-foreground text-xs empty:hidden"
      >
        {said}
      </p>
    </div>
  );
}
