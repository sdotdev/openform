// The steps to put the product together, one at a time. An agent or the user
// writes them in `steps/`. What is ticked, noted and photographed is the user's.
import type { Guide, GuideStep } from "@openform/contracts";
import { jumperCm } from "@openform/twin";
import {
  Button,
  Dialog,
  DialogContent,
  DialogTitle,
  Label,
  Popover,
  PopoverContent,
  PopoverTrigger,
  Textarea,
} from "@openform/ui";
import {
  Check,
  ChevronLeft,
  ChevronRight,
  Maximize2,
  Minimize2,
  TriangleAlert,
  WrenchLayered,
} from "@openform/ui/icons";
import { cn } from "@openform/ui/lib/utils";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import EmptyState from "@/components/kokonutui/empty-state";
import { Remembered } from "@/components/openform/remembered";
import { GuideSkeleton } from "@/components/openform/skeletons";
import { PartPicture } from "../../cad/PartPicture";
import { useProject } from "../../context";
import { Later } from "../../preloadable";
import { say } from "../../said";
import { Reply } from "../../sessions/Reply";
import { visible } from "../../sessions/visible";
import { send } from "../../transport";
import { BreadboardPicture } from "./BreadboardPicture";
import { HandPicture } from "./HandPicture";
import { smallJpeg } from "./photo";
import { after, RISE } from "./rise";
import { ScreenPicture } from "./ScreenPicture";
import { printedAtStart, StepPicture } from "./StepPicture";
import { WirePicture } from "./WirePicture";

const ASK =
  'Write the assembly instructions for this product, for somebody who has never built anything. Read the skill "guide" first.';
/** An agent may be writing steps while this is on screen. */
const AGAIN_MS = 5000;

// Building for good comes first. The breadboard is for whoever wants to try the circuit before soldering.
const TUTORIALS = [
  { tried: false, name: "Build it for good" },
  { tried: true, name: "Practise on a breadboard" },
];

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
  const guide = useGuide();
  const [chosen, choose] = useState<string>();
  const [full, setFull] = useState(false);
  const screen = { ...guide, chosen, choose };
  return (
    <>
      {/* Not drawn twice: a picture behind the full screen one would move unseen. */}
      {!full && <Screen {...screen} toggle={() => setFull(true)} />}
      <Dialog open={full} onOpenChange={setFull}>
        <DialogContent
          showCloseButton={false}
          // The whole window, under the title bar.
          className="top-14 bottom-3 flex max-h-none max-w-[calc(100%-1.5rem)] translate-y-0 flex-col sm:max-w-[calc(100%-1.5rem)]"
        >
          <DialogTitle className="sr-only">Assembly</DialogTitle>
          {full && <Screen {...screen} full toggle={() => setFull(false)} />}
        </DialogContent>
      </Dialog>
    </>
  );
}

/** One step, the picture first: as large as there is room for, with as few words as will do. */
function Screen({
  guide,
  problem,
  mark,
  chosen,
  choose,
  full = false,
  toggle,
}: ReturnType<typeof useGuide> & {
  chosen: string | undefined;
  choose: (id: string | undefined) => void;
  full?: boolean;
  toggle: () => void;
}) {
  // Where nothing can be changed, such as a view's own window, the steps are only shown.
  const { opened } = useProject();
  const writable = opened.access.mode === "read_write";
  const failed = problem && (
    <p role="alert" className="text-destructive">
      {visible(problem)}
    </p>
  );
  if (!guide)
    return (
      failed || (
        <Later>
          <Remembered name="guide" or={<GuideSkeleton />} />
        </Later>
      )
    );
  const { steps, gaps } = guide;
  // Where the user left off: the first step that is not done. A breadboard is only opened by choice.
  const tried = steps.some((s) => s.step.breadboard && s.done);
  const open = steps.findIndex((s) => (!s.done || s.changed) && (tried || !s.step.breadboard));
  const found = steps.findIndex((s) => s.id === chosen);
  const at = found >= 0 ? found : Math.max(0, open);
  const shown = steps[at];
  const gapList = gaps.length > 0 && (
    <details>
      <summary className="cursor-pointer">
        {gaps.length === 1 ? "1 gap in the steps" : `${gaps.length} gaps in the steps`}
      </summary>
      <ul className="mt-1 grid max-h-40 list-disc gap-1 overflow-auto pl-5 text-muted-foreground">
        {gaps.map((gap) => (
          <li key={gap} className="wrap-anywhere">
            {visible(gap)}
          </li>
        ))}
      </ul>
    </details>
  );
  if (!shown) {
    return (
      <div className="mx-auto grid max-w-xl gap-3">
        {failed}
        <EmptyState
          label="Assembly instructions"
          title="No assembly steps yet"
          description="Step-by-step instructions for putting your product together. The AI writes them from your design."
          actions={writable && <Button onClick={() => say(ASK)}>Write the steps</Button>}
        />
        {gapList}
      </div>
    );
  }
  const { step, cautions } = shown;
  const ticked = shown.done && !shown.changed;
  // Each tutorial is gone through as its own.
  const list = steps.filter((s) => Boolean(s.step.breadboard) === Boolean(step.breadboard));
  const here = list.indexOf(shown);
  const done = list.filter((s) => s.done && !s.changed).length;
  const go = (to: number) => steps[to] && choose(steps[to].id);
  // The last step on the breadboard leads on to building for good, by name.
  const onward = here === list.length - 1 && at < steps.length - 1;
  // An L298N's ENA and ENB caps are written as wires from the driver to itself. Nothing is run for them.
  const wires = (step.wires ?? []).filter((id) => {
    const w = opened.project.wires.find((wire) => wire.id === id);
    return !(w && w.from.instance_id === w.to.instance_id && w.to.pin_id.startsWith("enable"));
  });
  const computer = step.computer ?? [];
  let longJoin = false;
  const jumpers = wires.flatMap((id) => {
    const wire = opened.project.wires.find((w) => w.id === id);
    const cm = wire && jumperCm(opened.project, wire);
    if (!wire || !cm) return [];
    longJoin ||= cm > 30;
    return [`${wire.colour ? `${wire.colour} ` : ""}${cm} cm`];
  });
  const pieces = step.pieces ?? [];
  const { action, breadboard = false } = step;
  // Taking the tried circuit apart again: the cable first, then what is on the breadboard.
  const apart = breadboard && action?.do === "unplug";
  // The breadboard shows both the parts and the jumpers. Otherwise, with nothing else to show, the product so far.
  const onBoard = !apart && breadboard && (pieces.length > 0 || wires.length > 0);
  // A product with no wheels is tried by using it, which no one drawing stands for: it is shown finished.
  const tried3d = action?.do === "test" && !opened.project.parts.some((p) => p.settings.wheel_radius);
  const model =
    !onBoard && ((!action && wires.length === 0 && (pieces.length > 0 || computer.length === 0)) || tried3d);
  const twoParts = steps.some((s) => s.step.breadboard) && steps.some((s) => !s.step.breadboard);
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: the arrow keys are a shortcut for Back and Next.
    <div
      className="flex h-full min-h-[32rem] flex-col gap-3"
      onKeyDown={(e) => {
        if ((e.target as HTMLElement).closest("input, textarea")) return;
        if (e.key === "ArrowLeft") go(at - 1);
        if (e.key === "ArrowRight") go(at + 1);
      }}
    >
      {failed}
      <div className="flex items-center gap-3">
        {twoParts && (
          <nav aria-label="Tutorials" className="flex gap-1 rounded-full bg-muted p-1">
            {TUTORIALS.map(({ tried, name }) => (
              <Button
                key={name}
                size="sm"
                variant={breadboard === tried ? "default" : "ghost"}
                aria-current={breadboard === tried ? "step" : undefined}
                onClick={() => {
                  const its = steps.filter((s) => Boolean(s.step.breadboard) === tried);
                  choose((its.find((s) => !s.done || s.changed) ?? its[0])?.id);
                }}
              >
                {name}
              </Button>
            ))}
          </nav>
        )}
        {/* How far through this tutorial, with no count, which only puts people off. */}
        <span aria-hidden="true" className="h-2 min-w-0 flex-1 overflow-hidden rounded-full bg-foreground/15">
          <span
            className="block h-full rounded-full bg-primary transition-[width] duration-500 motion-reduce:transition-none"
            style={{ width: `${((here + 1) / list.length) * 100}%` }}
          />
        </span>
        <span className="sr-only">
          Step {here + 1} of {list.length} · {done} done
        </span>
        <Button variant="ghost" size="icon" onClick={toggle} aria-label={full ? "Leave full screen" : "Full screen"}>
          {full ? <Minimize2 aria-hidden /> : <Maximize2 aria-hidden />}
        </Button>
      </div>
      <div key={shown.id} className="flex min-h-0 flex-1 flex-col gap-3">
        <Needs shown={shown} printed={printedAtStart(steps, at, opened.project)} />
        <div
          className={cn(RISE, "grid min-h-0 flex-1 auto-cols-fr grid-flow-col gap-3 max-md:grid-flow-row")}
          style={after(2)}
        >
          {onBoard && <BreadboardPicture key={shown.id} project={opened.project} steps={steps} at={at} />}
          {action && !tried3d && <HandPicture key={shown.id} project={opened.project} action={action} wires={wires} />}
          {apart && (
            <BreadboardPicture key={`apart-${shown.id}`} project={opened.project} steps={steps} at={at} apart />
          )}
          {model && <StepPicture steps={steps} at={at} />}
          {wires.length > 0 && !onBoard && !action && (
            <ul
              aria-label="Wires to connect"
              className="grid min-h-64 grid-cols-[repeat(auto-fit,minmax(18rem,1fr))] content-start gap-3 overflow-auto rounded-2xl bg-muted/50 p-3"
            >
              {wires.map((wire, n) => (
                <li key={wire} className={cn("flex min-h-44 flex-col", wires.length === 1 && "h-full")}>
                  {/* Counted, so that one below the edge is not missed. */}
                  {wires.length > 1 && (
                    <p className="text-muted-foreground text-sm">
                      Wire {n + 1} of {wires.length}
                    </p>
                  )}
                  <WirePicture project={opened.project} wire={wire} />
                </li>
              ))}
            </ul>
          )}
          {computer.length > 0 && <ScreenPicture key={shown.id} actions={computer} />}
        </div>
      </div>
      <article aria-label={step.title} className="grid gap-2">
        <h2 key={shown.id} className={cn(RISE, "text-center font-medium text-2xl wrap-anywhere")} style={after(3)}>
          {visible(step.title)}
        </h2>
        <p className="mx-auto max-w-2xl text-center wrap-anywhere">{visible(step.instruction)}</p>
        {!breadboard && action?.do !== "cut" && jumpers.length > 0 && (
          <p className="text-center text-muted-foreground">
            Wire lengths for this step: {jumpers.join(", ")}.
            {longJoin && " A jumper stops at 30 cm, so join two: push the pin of one into the socket of the other."}
          </p>
        )}
        {[...cautions, ...(step.caution ? [step.caution] : [])].map((caution) => (
          <p
            key={`${shown.id}${caution}`}
            className={cn(RISE, "flex justify-center gap-2 rounded-lg bg-muted px-3 py-2")}
            style={after(4)}
          >
            <TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0 text-status-warn" />
            <span className="wrap-anywhere">{visible(caution)}</span>
          </p>
        ))}
        {shown.changed && <p className="text-center text-muted-foreground">This step changed after you ticked it.</p>}
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="secondary" size="lg" disabled={at === 0} onClick={() => go(at - 1)}>
            <ChevronLeft aria-hidden />
            Back
          </Button>
          <Popover>
            <PopoverTrigger render={<Button variant="ghost" size="lg" />}>In words</PopoverTrigger>
            <PopoverContent className="max-h-96 w-96 overflow-auto">
              <Words key={shown.id} shown={shown} mark={writable ? mark : undefined} />
            </PopoverContent>
          </Popover>
          <span className="flex-1" />
          {writable ? (
            <Button
              size="lg"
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
          <Button variant="secondary" size="lg" disabled={at === steps.length - 1} onClick={() => go(at + 1)}>
            {onward ? "Now build it for good" : "Next"}
            <ChevronRight aria-hidden />
          </Button>
        </div>
      </article>
      <p className="text-center text-muted-foreground text-sm">
        Nobody has checked that these steps are right or safe.
      </p>
      {gapList}
    </div>
  );
}

type Mark = ReturnType<typeof useGuide>["mark"];

/** What the picture does not say, and what is the user's own. */
function Words({ shown, mark }: { shown: GuideStep; mark: Mark | undefined }) {
  const { step } = shown;
  return (
    <div className="grid gap-2">
      {step.more && <Reply text={step.more} />}
      {step.check && (
        <p className="wrap-anywhere">
          <span className="text-muted-foreground">Before going on: </span>
          {visible(step.check)}
        </p>
      )}
      <Yours shown={shown} mark={mark} />
    </div>
  );
}

/** What to have to hand, as pictures with how many, the way a box of bricks shows it. */
function Needs({ shown, printed }: { shown: GuideStep; printed?: Set<string> | undefined }) {
  const project = useProject().opened.project;
  const counts = new Map<string, number>();
  for (const piece of printed ?? shown.step.pieces ?? []) {
    const part = project.instances.find((i) => i.id === piece)?.part_id;
    if (part) counts.set(part, (counts.get(part) ?? 0) + 1);
  }
  for (const { part_id, count } of shown.step.parts ?? []) counts.set(part_id, (counts.get(part_id) ?? 0) + count);
  const tools = shown.step.tools ?? [];
  if (!counts.size && !tools.length) return null;
  return (
    <ul aria-label="What you need" className="flex max-h-32 flex-wrap justify-center gap-2 overflow-auto">
      {[...counts].map(([part, count], at) => {
        const found = project.parts.find((p) => p.id === part);
        return (
          <li
            key={part}
            className={cn(RISE, "flex items-center gap-2 rounded-2xl bg-muted px-3 py-2")}
            style={after(at)}
          >
            <PartPicture part={found} />
            <span className="font-semibold text-xl tabular-nums">{count}×</span>
            <span className="text-sm wrap-anywhere">{visible(found?.name ?? part)}</span>
          </li>
        );
      })}
      {tools.map((tool, at) => (
        <li
          key={tool}
          className={cn(RISE, "flex items-center gap-2 rounded-2xl border px-3 py-2 wrap-anywhere")}
          style={after(counts.size + at)}
        >
          <WrenchLayered aria-hidden className="size-6 shrink-0" />
          {visible(tool)}
        </li>
      ))}
    </ul>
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
