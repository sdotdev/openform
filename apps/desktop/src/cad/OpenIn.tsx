// Buttons that open the design in a program of the user's own. Only programs that
// are on this computer are offered, and the core asks before it starts one.
import type { Format } from "@openform/cad";
import { Button } from "@openform/ui";
import { Popover, PopoverContent, PopoverTrigger } from "@openform/ui/components/popover";
import { ExternalLink as ExternalLinkIcon } from "@openform/ui/icons";
import { useEffect, useState } from "react";
import { useProject } from "../context";
import { getProgram, openIn, programsHere } from "../transport";
import { useCad, useCadState } from "./context";
import { exactOf, printable } from "./fit";
import arduino from "./logos/arduino.svg?url";
import bambu from "./logos/bambu.svg?url";
import fusion from "./logos/fusion.svg?url";

type Found = Awaited<ReturnType<typeof programsHere>>[number];
type Program = Found[0];

const NAMES: Record<Program, string> = { bambu: "Bambu Studio", fusion: "Fusion", arduino: "Arduino IDE" };
const LOGOS = { bambu, fusion, arduino };
const SHORT: Record<Program, string> = { bambu: "Bambu", fusion: "Fusion", arduino: "Arduino" };
const ALL: Program[] = ["bambu", "fusion", "arduino"];
const FILES: Partial<Record<Program, Format>> = { bambu: "3mf", fusion: "step" };

/** Small keys for a bar of controls, and the news of what came of a press under them.
 * A program that is not here opens its download page instead. `only` leaves the one program that the place is about. */
export function OpenIn({ only, menu }: { only?: Program; menu?: boolean }) {
  const { opened } = useProject();
  const { project, access } = opened;
  const cad = useCad();
  const state = useCadState(cad);
  const [here, setHere] = useState<Found[]>();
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
  // In a browser alone nothing can look, so nothing is offered.
  if (!here) return null;
  const found = new Map(here);
  const busy = waiting || state?.work !== undefined;
  /** Why there is nothing to give it yet. Writing a file changes the project, which a reader may not. */
  const missing = (program: Program) => {
    if (access.mode !== "read_write") return "This project is read only.";
    if (program === "arduino") return sketch ? "" : "There is no sketch for a board yet.";
    return toPrint && cad ? "" : "There is no printable shape yet.";
  };

  const open = async (program: Program) => {
    if (busy) return;
    setWaiting(true);
    say("");
    try {
      if (!found.has(program)) {
        await getProgram(program);
        return;
      }
      const why = missing(program);
      if (why) return say(why);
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

  const keys = (
    <>
      <fieldset
        className={menu ? "grid justify-items-start gap-0.5" : "flex gap-0.5"}
        aria-label="Open in another program"
      >
        {ALL.filter((program) => !only || program === only).map((program) => {
          const label = found.has(program) ? `Open in ${NAMES[program]}` : `Get ${NAMES[program]}`;
          return (
            <Button
              key={program}
              variant="ghost"
              size="sm"
              className="rounded-full aria-disabled:opacity-50"
              aria-label={label}
              title={label}
              aria-disabled={busy}
              onClick={() => void open(program)}
            >
              <img src={LOGOS[program]} alt="" className="size-4" />
              {menu ? <span>{label}</span> : <span className="@max-2xl:sr-only">{SHORT[program]}</span>}
            </Button>
          );
        })}
      </fieldset>
      <p role="status" className="basis-full px-2 py-1 text-muted-foreground text-xs empty:hidden">
        {said}
      </p>
    </>
  );
  if (!menu) return keys;
  return (
    <Popover>
      <PopoverTrigger render={<Button variant="ghost" size="sm" className="rounded-full aria-expanded:bg-muted" />}>
        <ExternalLinkIcon aria-hidden />
        <span className="@max-2xl:sr-only">Open in</span>
      </PopoverTrigger>
      <PopoverContent align="end" aria-label="Open in" className="w-56 gap-0 p-1">
        {keys}
      </PopoverContent>
    </Popover>
  );
}
