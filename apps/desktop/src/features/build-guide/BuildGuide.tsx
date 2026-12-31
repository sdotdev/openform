// The steps to put the product together, one at a time. An agent or the user
// writes them in `steps/`. What is ticked, noted and photographed is the user's.
import type { Guide, GuideStep, LineCost } from "@openform/contracts";
import { Button, Label, Textarea } from "@openform/ui";
import { Check, ChevronLeft, ChevronRight, TriangleAlert } from "lucide-react";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import EmptyState from "@/components/kokonutui/empty-state";
import { PartPicture } from "../../cad/PartPicture";
import { useProject } from "../../context";
import { Later } from "../../preloadable";
import { say } from "../../said";
import { Reply } from "../../sessions/Reply";
import { visible } from "../../sessions/visible";
import { send } from "../../transport";
import { smallJpeg } from "./photo";
import { StepPicture } from "./StepPicture";

const ASK =
  'Write the assembly instructions for this product, for somebody who has never built anything. Read the skill "guide" first.';
/** An agent may be writing steps while this is on screen. */
const AGAIN_MS = 5000;

function useGuide() {
  const { opened } = useProject();
  const id = opened.project.manifest.id;
  const [guide, setGuide] = useState<Guide>();
  const [problem, setProblem] = useState("");
  const last = useRef("");
  const take = useCallback((value: Guide) => {
    const text = JSON.stringify(value);
    if (text !== last.current) setGuide(value);
    last.current = text;
    setProblem("");
  }, []);
  const read = useCallback(async () => {
    const result = await send({ command: "read_guide", args: { project_id: id } });
    if (result.result === "failed") return setProblem(result.error.message);
    if (result.answer.answer === "guide") take(result.answer.value);
  }, [id, take]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: a changed product changes the gaps.
  useEffect(() => {
    void read();
    const look = () => document.visibilityState === "visible" && void read();
    const again = setInterval(look, AGAIN_MS);
    addEventListener("focus", look);
    return () => {
      clearInterval(again);
      removeEventListener("focus", look);
    };
  }, [read, opened.project]);
  const mark = useCallback(
    async (step: GuideStep, change: { done?: boolean; note?: string; photo?: string }) => {
      const result = await send({
        command: "mark_step",
        args: {
          project_id: id,
          step_id: step.id,
          revision: step.revision,
          // Only what changed, so that a note and a tick sent together both stay.
          ...change,
        },
      });
      if (result.result === "failed") return setProblem(result.error.message);
      if (result.answer.answer === "guide") take(result.answer.value);
    },
    [id, take],
  );
  return { guide, problem, mark };
}

export function BuildGuide() {
  const { guide, problem, mark } = useGuide();
  // Where nothing can be changed, such as a view's own window, the steps are only shown.
  const writable = useProject().opened.access.mode === "read_write";
  const [chosen, choose] = useState<string>();
  const failed = problem && (
    <p role="alert" className="text-destructive">
      {visible(problem)}
    </p>
  );
  if (!guide)
    return (
      failed || (
        <Later>
          <p className="text-muted-foreground">Loading the steps…</p>
        </Later>
      )
    );
  const { steps, gaps } = guide;
  // Where the user left off: the first step that is not done.
  const open = steps.findIndex((s) => !s.done || s.changed);
  const found = steps.findIndex((s) => s.id === chosen);
  const at = found >= 0 ? found : Math.max(0, open);
  const step = steps[at];
  const done = steps.filter((s) => s.done && !s.changed).length;
  return (
    <div className="mx-auto grid max-w-xl gap-3">
      {failed}
      {step ? (
        <>
          <p className="text-muted-foreground">
            Step {at + 1} of {steps.length} · {done} done
          </p>
          <StepPicture steps={steps} at={at} />
          <One key={step.id} step={step} mark={writable ? mark : undefined} />
          <div className="flex gap-2">
            <Button variant="secondary" disabled={at === 0} onClick={() => choose(steps[at - 1]?.id)}>
              <ChevronLeft aria-hidden />
              Back
            </Button>
            <Button
              variant="secondary"
              className="ml-auto"
              disabled={at === steps.length - 1}
              onClick={() => choose(steps[at + 1]?.id)}
            >
              Next
              <ChevronRight aria-hidden />
            </Button>
          </div>
          <p className="text-muted-foreground text-sm">Nobody has checked that these steps are right or safe.</p>
        </>
      ) : (
        <EmptyState
          label="Assembly instructions"
          title="No assembly steps yet"
          description="Step-by-step instructions for putting your product together. The AI writes them from your design."
          actions={writable && <Button onClick={() => say(ASK)}>Write the steps</Button>}
        />
      )}
      {gaps.length > 0 && (
        <details>
          <summary className="cursor-pointer">
            {gaps.length === 1 ? "1 gap in the steps" : `${gaps.length} gaps in the steps`}
          </summary>
          <ul className="mt-1 grid list-disc gap-1 pl-5 text-muted-foreground">
            {gaps.map((gap) => (
              <li key={gap} className="wrap-anywhere">
                {visible(gap)}
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}

type Mark = ReturnType<typeof useGuide>["mark"];

function One({ step: shown, mark }: { step: GuideStep; mark: Mark | undefined }) {
  const { step, cautions, done, changed } = shown;
  const ticked = done && !changed;
  return (
    <article aria-label={step.title} className="grid gap-2">
      <h2 className="font-medium text-base wrap-anywhere">{visible(step.title)}</h2>
      <p className="wrap-anywhere">{visible(step.instruction)}</p>
      {[...cautions, ...(step.caution ? [step.caution] : [])].map((caution) => (
        <p key={caution} className="flex gap-2 rounded-lg bg-muted px-3 py-2">
          <TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0 text-status-warn" />
          <span className="wrap-anywhere">{visible(caution)}</span>
        </p>
      ))}
      <Needs shown={shown} />
      {step.more && (
        <details>
          <summary className="cursor-pointer">More</summary>
          <div className="mt-1">
            <Reply text={step.more} />
          </div>
        </details>
      )}
      {step.check && (
        <p className="wrap-anywhere">
          <span className="text-muted-foreground">Before going on: </span>
          {visible(step.check)}
        </p>
      )}
      {changed && <p className="text-muted-foreground">This step changed after you ticked it.</p>}
      {mark ? (
        <Button
          variant={ticked ? "secondary" : "default"}
          aria-pressed={ticked}
          onClick={() => void mark(shown, { done: !ticked })}
        >
          <Check aria-hidden />
          {ticked ? "Done" : "Mark as done"}
        </Button>
      ) : (
        ticked && <p className="text-muted-foreground">Done</p>
      )}
      <Yours shown={shown} mark={mark} />
    </article>
  );
}

/** Parts and tools, folded, each part with where it stands in Buy. */
function Needs({ shown }: { shown: GuideStep }) {
  const { opened } = useProject();
  const project = opened.project;
  const id = project.manifest.id;
  const [costs, setCosts] = useState(new Map<string, LineCost>());
  useEffect(() => {
    void send({ command: "read_buying", args: { project_id: id } }).then((result) => {
      if (result.result !== "done" || result.answer.answer !== "buying") return;
      const lines = result.answer.value.tally.lines;
      setCosts(new Map(lines.flatMap((l) => (l.part ? [[l.part, l.cost] as const] : []))));
    });
  }, [id]);
  const counts = new Map<string, number>();
  for (const piece of shown.step.pieces ?? []) {
    const part = project.instances.find((i) => i.id === piece)?.part_id;
    if (part) counts.set(part, (counts.get(part) ?? 0) + 1);
  }
  for (const { part_id, count } of shown.step.parts ?? []) counts.set(part_id, (counts.get(part_id) ?? 0) + count);
  const tools = shown.step.tools ?? [];
  const wires = shown.step.wires?.length ?? 0;
  const things = counts.size + tools.length + (wires ? 1 : 0);
  if (!things) return null;
  const standing = (cost: LineCost | undefined) =>
    cost?.from === "have"
      ? "You have it"
      : cost?.from === "offer"
        ? "Offer picked"
        : cost?.from === "printed"
          ? "To print"
          : "No price";
  return (
    <details>
      <summary className="cursor-pointer">What you need ({things})</summary>
      <ul className="mt-1 grid gap-1">
        {[...counts].map(([part, count]) => {
          const found = project.parts.find((p) => p.id === part);
          return (
            <li key={part} className="flex items-center gap-2">
              <PartPicture part={found} />
              <span className="min-w-0 flex-1 wrap-anywhere">
                {count} × {visible(found?.name ?? part)}
              </span>
              <span className="text-muted-foreground">{standing(costs.get(part))}</span>
            </li>
          );
        })}
        {wires > 0 && (
          <li>
            {wires} {wires === 1 ? "wire" : "wires"}
          </li>
        )}
        {tools.map((tool) => (
          <li key={tool} className="wrap-anywhere">
            {visible(tool)}
          </li>
        ))}
      </ul>
    </details>
  );
}

/** The photo of the step on screen. The guide says only which one it is. */
function useStepPhoto({ id: step, photo }: GuideStep) {
  const { opened } = useProject();
  const id = opened.project.manifest.id;
  const [data, setData] = useState<string>();
  useEffect(() => {
    let current = true;
    setData(undefined);
    if (photo) {
      void send({ command: "read_step_photo", args: { project_id: id, step_id: step } }).then((result) => {
        if (current && result.result === "done" && result.answer.answer === "step_photo") {
          setData(result.answer.value ?? undefined);
        }
      });
    }
    return () => {
      current = false;
    };
  }, [id, step, photo]);
  return data;
}

/** The user's own note and photo of a step. */
function Yours({ shown, mark }: { shown: GuideStep; mark: Mark | undefined }) {
  const photo = useStepPhoto(shown);
  const [note, setNote] = useState(shown.note);
  const [problem, setProblem] = useState("");
  const noteId = useId();
  const picker = useRef<HTMLInputElement>(null);
  const picture = photo && (
    <img src={`data:image/jpeg;base64,${photo}`} alt="Your own, of this step" className="max-h-64 rounded-lg" />
  );
  if (!mark) {
    if (!shown.note && !shown.photo) return null;
    return (
      <details open>
        <summary className="cursor-pointer">Your note and photo</summary>
        <div className="mt-1 grid gap-2">
          {shown.note && <p className="whitespace-pre-wrap wrap-anywhere">{visible(shown.note)}</p>}
          {picture}
        </div>
      </details>
    );
  }
  return (
    <details open={Boolean(shown.note || shown.photo)}>
      <summary className="cursor-pointer">Your note and photo</summary>
      <div className="mt-1 grid gap-2">
        <Label htmlFor={noteId} className="sr-only">
          Note
        </Label>
        <Textarea
          id={noteId}
          value={note}
          maxLength={2000}
          onChange={(e) => setNote(e.target.value)}
          onBlur={() => note !== shown.note && void mark(shown, { note })}
        />
        {photo && (
          <>
            {picture}
            <Button
              variant="secondary"
              size="sm"
              className="justify-self-start"
              onClick={() => void mark(shown, { photo: "" })}
            >
              Remove photo
            </Button>
          </>
        )}
        <Button variant="secondary" size="sm" className="justify-self-start" onClick={() => picker.current?.click()}>
          {shown.photo ? "Another photo" : "Add a photo"}
        </Button>
        <input
          ref={picker}
          hidden
          aria-label="Photo of this step"
          type="file"
          accept="image/*"
          onChange={async (e) => {
            const file = e.target.files?.[0];
            e.target.value = "";
            if (!file) return;
            setProblem("");
            try {
              await mark(shown, { photo: await smallJpeg(file) });
            } catch {
              setProblem("This file could not be read as a picture.");
            }
          }}
        />
        {problem && <p role="alert">{problem}</p>}
      </div>
    </details>
  );
}
