import type { Part, Project } from "@openform/contracts";
import { massFigure } from "@openform/materials";
import { Button, Status } from "@openform/ui";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { Running } from "../buying/Running";
import { useProject } from "../context";
import { AskAbout, SinceAsked } from "../guide/Point";
import { useKept } from "../kept";
import { figureText, whereFrom } from "../materials/words";
import { preloadable } from "../preloadable";
import { massText } from "../words";
import { Ask } from "./Ask";
import { useCad, useCadState } from "./context";
import { Code, Sizes } from "./FromCode";
import { filesOf, folderOf, isCode, isNeeded, weighsThis } from "./files";
import { printable } from "./fit";
import { PartPicture } from "./PartPicture";
import type { Cad, CadState, Shape, Work } from "./store";
import { TestPrint } from "./TestPrint";
import { contactDoubt, sizeOf, sizeText, volumeText } from "./words";

// The library of materials is large, so it loads once there is a part to choose one for.
const MadeOf = preloadable(async () => (await import("./MadeOf")).MadeOf);

const KnownParts = preloadable(async () => (await import("./KnownParts")).KnownParts);

const ACCEPT = ".step,.stp,.stl";

const STEPS: Record<Work["step"], string> = {
  reading: "Reading",
  measuring: "Measuring",
  asking: "Waiting for your answer about",
  making: "Making the shape of",
  checking: "Checking",
  writing: "Writing",
  saving: "Saving",
};

/** A button that opens the system's own file chooser. */
function Choose({
  label,
  variant,
  multiple = false,
  onFiles,
}: {
  label: string;
  variant?: "outline" | "default";
  multiple?: boolean;
  onFiles: (files: File[]) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <Button size="sm" variant={variant ?? "outline"} onClick={() => input.current?.click()}>
        {label}
      </Button>
      <input
        ref={input}
        type="file"
        accept={ACCEPT}
        multiple={multiple}
        hidden
        aria-label={label}
        onChange={(e) => {
          const files = [...(e.target.files ?? [])];
          // The same file can be chosen again.
          e.target.value = "";
          if (files.length) onFiles(files);
        }}
      />
    </>
  );
}

/** How long it has taken, once that is long enough to wonder. */
function Elapsed({ since }: { since: number }) {
  const [now, setNow] = useState(() => performance.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(performance.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  const seconds = Math.floor((now - since) / 1000);
  return seconds < 3 ? null : <span className="font-mono text-xs text-muted-foreground">{seconds} s</span>;
}

/** What is being done and what came of it: to the part with this id, or to one that is still to come. */
export function Progress({ cad, state, partId }: { cad: Cad; state: CadState; partId?: string }) {
  const { waiting } = state;
  const work = state.work?.partId === partId ? state.work : undefined;
  const news = state.news?.about === partId ? state.news : undefined;
  return (
    <div className="grid gap-2 empty:hidden">
      {/* Always there, so that each step is read out as it comes. Above the parts it keeps its line, so that they stay in place. */}
      <p role="status" className={partId === undefined ? "min-h-lh" : "empty:hidden"}>
        {work
          ? `${STEPS[work.step]} ${work.file}${work.step === "asking" ? "" : "…"}${waiting ? ` (${waiting} more to come)` : ""}`
          : news?.good && news.text}
      </p>
      {work && (
        <div className="flex items-center gap-3">
          {work.step !== "saving" && (
            <Button size="sm" variant="outline" onClick={() => cad.stop()}>
              Stop
            </Button>
          )}
          {work.step !== "asking" && <Elapsed since={work.since} />}
        </div>
      )}
      {work?.question && work.step === "asking" && (
        <Ask key={work.since} question={work.question} answer={(a) => cad.answer(a)} />
      )}
      {news && !news.good && (
        <p role="alert" className="rounded-lg bg-status-clash-soft px-3 py-2 text-status-clash">
          {news.text}
        </p>
      )}
    </div>
  );
}

const Notes = ({ notes }: { notes: string[] }) => (
  <ul className="list-disc pl-5 text-muted-foreground">
    {notes.map((note) => (
      <li key={note}>{note}</li>
    ))}
  </ul>
);

/** `choose` says where the material can be chosen, for a part whose shape is known. */
export function Weight({ project, part, choose }: { project: Project; part: Part; choose?: string | undefined }) {
  const figure = massFigure(project, part);
  if (figure.state === "unknown") {
    return (
      <p>
        <span className="font-medium">Weight not known.</span>{" "}
        <span className="text-muted-foreground">
          {choose && part.mass.from === "supplied" ? choose : figure.reason}
        </span>
      </p>
    );
  }
  return (
    <div>
      <p>
        <span className="font-medium">{figureText(figure)}</span>
        {part.count > 1 && " each"}
      </p>
      <details>
        <summary className="cursor-pointer text-muted-foreground underline underline-offset-4">
          Where this weight comes from<span className="sr-only">: {part.name}</span>
        </summary>
        <ul className="mt-1 border-l-2 pl-3 text-muted-foreground">
          {whereFrom(figure).map(([name, text]) => (
            <li key={name}>
              {name}: {text}
            </li>
          ))}
        </ul>
      </details>
    </div>
  );
}

export function ShapeOf({ shape, busy }: { shape: Shape | undefined; busy: boolean }) {
  if (!shape) return <p className="text-muted-foreground">Reading its shape…</p>;
  if (shape.read === "failed") {
    return <p className="text-status-warn">Its shape cannot be shown. {shape.why}</p>;
  }
  const { box_mm, geometry, contact, notes } = shape.shape;
  const doubt = contactDoubt(contact);
  return (
    <div className="grid gap-1">
      <p className="font-mono text-xs">
        {sizeText(sizeOf(box_mm))}, {volumeText(geometry.volume)}
      </p>
      {shape.late && !busy && <Status tone="warn">Shape out of date</Status>}
      {doubt && (
        <div>
          <Status tone="warn">Contact not to be trusted</Status>
          <p className="text-muted-foreground">{doubt}</p>
        </div>
      )}
      {notes.length > 0 && (
        <details>
          <summary className="cursor-pointer text-muted-foreground underline underline-offset-4">
            Notes about its shape ({notes.length})
          </summary>
          <Notes notes={notes} />
        </details>
      )}
    </div>
  );
}

function Remove({ part, folder, cad }: { part: Part; folder: string | undefined; cad: Cad }) {
  const [sure, setSure] = useState(false);
  const [problem, setProblem] = useState<string>();
  const keep = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (sure) keep.current?.focus();
  }, [sure]);
  if (!sure) {
    return (
      <Button size="sm" variant="ghost" onClick={() => setSure(true)}>
        Remove<span className="sr-only"> {part.name}</span>
      </Button>
    );
  }
  return (
    <fieldset className="flex w-full flex-wrap items-center gap-2">
      <legend className="contents">{`Remove ${part.name} from the project?${folder ? ` Its files stay in the folder ${folder}.` : ""}`}</legend>
      <Button size="sm" variant="destructive" onClick={() => void cad.remove(part.id).then(setProblem)}>
        Remove it
      </Button>
      <Button ref={keep} size="sm" variant="outline" onClick={() => setSure(false)}>
        Keep it
      </Button>
      {problem && (
        <p role="alert" className="w-full text-status-clash">
          {problem}
        </p>
      )}
    </fieldset>
  );
}

export const OldWeight = () => (
  <div>
    <Status tone="warn">Weight out of date</Status>
    <p className="text-muted-foreground">It was worked out from an earlier shape.</p>
  </div>
);

/** Whether the weight in the part's record belongs to an earlier shape than this one. */
export const isOldWeight = (part: Part, shape: Shape | undefined) =>
  shape?.read === "done" && !weighsThis(part.mass, shape.shape);

function CadPart({ part, cad, state, readOnly }: { part: Part; cad: Cad; state: CadState; readOnly: boolean }) {
  const { opened } = useProject();
  const { project } = opened;
  const { source, made } = filesOf(project, part.id);
  const shape = state.shapes[part.id];
  const code = source && isCode(source.cad.path);
  const busy = state.work !== undefined;
  const mine = state.work?.partId === part.id;
  // While it is made again it is out of date for a moment, which says nothing new.
  const read = !mine && shape?.read === "done" ? shape : undefined;
  const oldWeight = isOldWeight(part, read);
  const again = source && !mine && (!made || shape?.read === "failed" || read?.late || oldWeight);
  return (
    <div className="grid gap-2">
      {made ? (
        <ShapeOf shape={shape} busy={mine} />
      ) : (
        <p className="text-status-warn">Its file is in the project, and its shape has not been made yet.</p>
      )}
      {code && shape?.read === "done" && (
        <Sizes part={part} sizes={shape.shape.sizes ?? []} cad={cad} state={state} readOnly={readOnly} />
      )}
      {code && !readOnly && shape?.read === "done" && printable(project, part.id) && (
        <TestPrint part={part} sizes={shape.shape.sizes ?? []} cad={cad} />
      )}
      <Progress cad={cad} state={state} partId={part.id} />
      <Weight project={project} part={part} choose="Choose what it is made of below." />
      {oldWeight && <OldWeight />}
      {made && !readOnly && (
        <MadeOf
          part={part}
          project={project}
          choose={(material) => cad.madeOf(part.id, material)}
          printAs={(settings) => cad.printAs(part.id, settings)}
          fallback={<p className="text-muted-foreground">Loading the materials…</p>}
        />
      )}
      {source && (
        <p className="break-all text-muted-foreground">
          From <span className="font-mono text-xs">{source.cad.path}</span>
        </p>
      )}
      {code && <Code part={part} version={source.cad.sha256} cad={cad} readOnly={readOnly} />}
      {!readOnly && !busy && (
        <div className="flex flex-wrap gap-2">
          {again && (
            <Button size="sm" onClick={() => cad.again(part.id)}>
              Make its shape again
            </Button>
          )}
          {!code && <Choose label="Open a newer file" onFiles={(files) => cad.open(files.slice(0, 1), part.id)} />}
          {!isNeeded(project, part.id) && <Remove part={part} folder={source && folderOf(source.cad.path)} cad={cad} />}
        </div>
      )}
    </div>
  );
}

/** The picture of a known part, its name and how many. */
function Name({ part }: { part: Part }) {
  return (
    <span className="flex min-h-10 items-center gap-3 font-medium">
      <PartPicture part={part} />
      <span className="min-w-0 break-words">
        {part.name} <span className="text-muted-foreground">× {part.count}</span>
      </span>
    </span>
  );
}

/** A part with a shape has much to show, so it shows it when asked, or while it is worked on. */
function Folded({ part, fresh, busy, children }: { part: Part; fresh: boolean; busy: boolean; children: ReactNode }) {
  // One that came while the list was on screen is what was just asked for, so it starts open.
  const [open, setOpen] = useKept(`parts.${part.id}`, fresh);
  return (
    <details open={open || busy} onToggle={(e) => !busy && setOpen(e.currentTarget.open)}>
      <summary className="cursor-pointer list-none rounded-md hover:bg-accent">
        <Name part={part} />
      </summary>
      <div className="pt-2">{children}</div>
    </details>
  );
}

export function Parts() {
  const { opened } = useProject();
  const cad = useCad();
  const state = useCadState(cad);
  const { project } = opened;
  const readOnly = opened.access.mode === "read_only";
  // Work on a part that is there shows in that part, and moves nothing up here.
  const free = !state?.work || state.work.partId !== undefined;
  const [choosing, setChoosing] = useKept("parts.choosing", false);
  const [before] = useState(() => new Set(project.parts.map((p) => p.id)));
  const material = (id: string) => project.materials.find((m) => m.id === id)?.name;
  return (
    <div className="mx-auto grid w-full max-w-5xl content-start gap-3">
      <Running />
      {!readOnly && cad && state && (
        <div className="flex flex-wrap items-center gap-2">
          {free && <Choose label="Open a CAD file" variant="outline" multiple onFiles={(files) => cad.open(files)} />}
          {free && (
            <Button
              id="add-known-part"
              size="sm"
              // With no parts yet, this is the one to start with: it needs no file and no code.
              variant={project.parts.length ? "outline" : "default"}
              aria-expanded={choosing}
              onClick={() => setChoosing(!choosing)}
            >
              Add a known part
            </Button>
          )}
          {free && (
            <Button size="sm" variant="outline" onClick={() => cad.begin("part code")}>
              Make a part from code
            </Button>
          )}
          {free && (
            <Button size="sm" variant="outline" onClick={() => cad.begin("build123d")}>
              Make a part from a Python script
            </Button>
          )}
        </div>
      )}
      {cad && state && (
        // The list of known parts is long, and what came of a press has to be seen beside it.
        <div className={choosing ? "sticky top-0 z-10 bg-background py-1" : undefined}>
          <Progress cad={cad} state={state} />
        </div>
      )}
      {!readOnly && cad && choosing && (
        <KnownParts
          busy={state?.work !== undefined}
          add={(...of) => cad.known(...of)}
          fallback={<p className="text-muted-foreground">Loading the known parts…</p>}
        />
      )}
      <SinceAsked record="part" gone />
      {project.parts.length === 0 ? (
        <p className="text-muted-foreground">No parts yet.</p>
      ) : (
        <ul aria-label="Parts" className="grid grid-cols-[repeat(auto-fill,minmax(260px,1fr))] items-start gap-3">
          {project.parts.map((part) => {
            const { source, made } = filesOf(project, part.id);
            return (
              <li
                key={part.id}
                className="grid content-start gap-1 rounded-2xl bg-card p-3 has-[details[open]]:col-span-full"
              >
                {(source || made) && cad && state ? (
                  <Folded
                    part={part}
                    fresh={!before.has(part.id) || project.parts.length === 1}
                    busy={state.work?.partId === part.id}
                  >
                    <CadPart part={part} cad={cad} state={state} readOnly={readOnly} />
                    <div className="pt-2 empty:hidden">
                      <AskAbout subject={{ record: "part", id: part.id }} />
                    </div>
                  </Folded>
                ) : (
                  <>
                    <Name part={part} />
                    <p className="-mt-2 pl-13 text-xs text-muted-foreground">{massText(part.mass, material)}</p>
                    <div className="empty:hidden">
                      <AskAbout subject={{ record: "part", id: part.id }} />
                    </div>
                    {!readOnly && cad && !state?.work && !isNeeded(project, part.id) && (
                      <div>
                        <Remove part={part} folder={undefined} cad={cad} />
                      </div>
                    )}
                  </>
                )}
                <SinceAsked record="part" id={part.id} />
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
