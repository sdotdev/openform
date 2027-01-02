// What stands in a view's place while it is on its way: the same boxes, with the same classes, as
// the view itself, so that nothing moves when it lands. Change a view's layout and change it here.
// tests/e2e/skeletons.spec.ts holds the two to each other.

import type { Part, Project } from "@openform/contracts";
import { massFigure, massOf, weigh } from "@openform/materials";
import { checkWires } from "@openform/twin";
import { Status } from "@openform/ui";
import { buttonVariants } from "@openform/ui/components/button";
import { Skeleton } from "@openform/ui/components/skeleton";
import { cn } from "@openform/ui/lib/utils";
import { type ComponentProps, type ReactNode, useContext } from "react";
import { SafetyCheck } from "../../brand/BeforeSelling";
import { filesOf } from "../../cad/files";
import { useMeshes } from "../../cad/use-meshes";
import { useProject } from "../../context";
import { PartImage } from "../../materials/PartImage";
import { figureText } from "../../materials/words";
import { allTests } from "../../results/tests";
import { SessionsContext } from "../../sessions/context";
import { lookOf } from "../../wiring/looks";
import { Remembered } from "./remembered";

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

/** The real words, unseen, so that the grey is as wide and wraps as they will. They are not text
 * of the page: nothing can read, find or select them. `guess` says that the words, or where they
 * fall, depend on what is still being read. */
function Bone({ t, guess, className }: { t: string; guess?: boolean | undefined; className?: string }) {
  return (
    <span
      data-slot="skeleton"
      data-t={t}
      data-guess={guess || undefined}
      aria-hidden
      className={cn("animate-pulse rounded-md bg-muted box-decoration-clone before:content-[attr(data-t)]", className)}
    />
  );
}

/** A button that is on its way. */
function Press({
  t,
  guess,
  className,
  ...look
}: { t: string; guess?: boolean | undefined; className?: string } & Parameters<typeof buttonVariants>[0]) {
  return (
    <Bone
      t={t}
      guess={guess}
      className={cn(
        buttonVariants(look),
        "pointer-events-none animate-pulse border-transparent bg-muted text-transparent shadow-none dark:border-transparent dark:bg-muted",
        className,
      )}
    />
  );
}

function Loading({ className, ...props }: ComponentProps<"div">) {
  return (
    <div
      role="status"
      aria-label="Loading"
      aria-busy
      className={cn("text-transparent select-none", className)}
      {...props}
    />
  );
}

/** The empty state of components/kokonutui/empty-state.tsx. */
function EmptyBones({
  label,
  title,
  about,
  actions,
}: {
  label: string;
  title: string;
  about: string;
  actions: ReactNode;
}) {
  return (
    <div className="flex w-full flex-col">
      <div className="flex h-14 items-center gap-1.5 border-border border-b px-4 font-medium text-[14px]">
        <span>
          <Bone t={label} />
        </span>
      </div>
      <div className="flex flex-col items-center justify-center px-8 py-8 text-center">
        <Skeleton className="h-[108px] w-[150px]" />
        <div>
          <p className="mt-6 font-semibold text-[17px] tracking-tight">
            <Bone t={title} />
          </p>
          <p className="mx-auto mt-1 max-w-[260px] text-[13.5px] leading-snug">
            <Bone t={about} />
          </p>
          <div className="mt-5 flex flex-wrap items-center justify-center gap-2">{actions}</div>
        </div>
      </div>
    </div>
  );
}

export function PartsSkeleton() {
  const { opened } = useProject();
  const { parts } = opened.project;
  const writable = opened.access.mode === "read_write";
  return (
    <Loading className="mx-auto grid w-full max-w-5xl content-start gap-3">
      <div className="flex items-center gap-3 rounded-2xl bg-muted/50 px-4 py-3">
        <p className="min-w-0 flex-1">
          <Bone t="No prices yet" />
        </p>
        <Press t="Prices" size="sm" variant="secondary" />
      </div>
      {writable && (
        <div className="flex flex-wrap items-center gap-2">
          {["Open a CAD file", "Add a known part", "Make a part from code", "Make a part from a Python script"].map(
            (t) => (
              <Press key={t} t={t} size="sm" variant="outline" />
            ),
          )}
        </div>
      )}
      {/* The place kept for what came of a press. */}
      <div>
        <p className="min-h-lh" />
      </div>
      <ul className="grid grid-cols-[repeat(auto-fill,minmax(260px,1fr))] items-start gap-3">
        {parts.map((part) => (
          <li key={part.id} data-fit="card" className="grid content-start gap-1 rounded-2xl bg-card p-3">
            <span className="flex min-h-10 items-center gap-3 font-medium">
              <Skeleton className="size-10 shrink-0" />
              <span className="min-w-0 break-words">
                <Bone t={`${part.name} × ${part.count}`} />
              </span>
            </span>
          </li>
        ))}
      </ul>
    </Loading>
  );
}

export function WiringSkeleton() {
  const { opened } = useProject();
  const { project } = opened;
  const check = checkWires(project);
  // The button that asks for a fix is only there with a chat to put it in.
  const chat = useContext(SessionsContext)?.current();
  const found = check.problems.length;
  const writable = opened.access.mode === "read_write";
  return (
    <Loading className="flex flex-col gap-4">
      <div>
        <h2 className="font-medium">
          <Bone t="Check" />
        </h2>
        <p className="mt-1">
          {project.wires.length === 0 ? (
            <Bone t="No wires yet, so there is nothing to check." />
          ) : (
            <Status
              tone={found ? "clash" : "info"}
              className="animate-pulse bg-muted text-transparent [&>svg]:invisible"
            >
              {found ? `${plural(found, "problem")} found` : "No mistakes found in what was checked"}
            </Status>
          )}
        </p>
        {found > 0 && (
          <ul className="mt-2 grid gap-2">
            {check.problems.map((p) => (
              <li key={p.text} className="border-muted border-l-2 pl-3">
                <Bone t={p.text} />
                {/* Which of the two buttons a problem gets is only known once it is drawn. */}
                {p.pins.length > 0 && (
                  <span className="block">
                    <Press t="Show in the drawing" guess size="sm" variant="outline" className="mt-1" />
                  </span>
                )}
                {writable && (
                  <span className="mt-1 block">
                    {chat && <Press t="Ask Claude to fix it" guess size="sm" variant="ghost" />}
                  </span>
                )}
              </li>
            ))}
          </ul>
        )}
        <p className="mt-2 list-inside list-item [list-style-type:disclosure-closed]">
          <Bone t="What was not checked" />
        </p>
      </div>
      <div>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-medium">
            <Bone t="Drawing" />
          </h2>
          <div className="flex gap-2">
            <Press t="Use a script" size="sm" variant="outline" />
            <Press t="Add from a list" size="sm" variant="outline" />
          </div>
        </div>
        <p className="mt-1">
          <Bone t="Drag from one pin to another, or click one and then the other. Click a wire to change or remove it." />
        </p>
        <Skeleton className="mt-2 h-96 rounded-lg" />
      </div>
    </Loading>
  );
}

// Which steps there are is only known once they are read, so this is the view with none yet.
export function GuideSkeleton() {
  return (
    <Loading className="mx-auto grid max-w-xl gap-3">
      <EmptyBones
        label="Assembly instructions"
        title="No assembly steps yet"
        about="Step-by-step instructions for putting your product together. The AI writes them from your design."
        actions={<Press t="Write the steps" />}
      />
    </Loading>
  );
}

export function BrandSkeleton() {
  const { opened } = useProject();
  return (
    <Loading className="mx-auto flex w-full max-w-[720px] flex-col gap-3">
      <EmptyBones
        label="Brand"
        title="No branding yet"
        about="Talk it through in the chat. Agents then draw you three looks to choose from."
        actions={
          <div className="flex flex-wrap justify-center gap-2">
            <Press t="Start branding" />
            <Press t="Make a plain one" variant="ghost" />
          </div>
        }
      />
      {/* Made from the project alone, so it is there at once. */}
      <div className="text-foreground">
        <SafetyCheck project={opened.project} />
      </div>
    </Loading>
  );
}

export function TestsSkeleton() {
  const { opened } = useProject();
  const { requirements } = opened.project;
  // The runs that the project keeps. Those heard of since it was opened are still being read.
  const runs = allTests(opened.project, [], new Set());
  return (
    <Loading className="h-full min-h-0 overflow-y-auto">
      {requirements.length > 0 && (
        <ul className="mb-2 flex flex-col gap-1 rounded-2xl border bg-card p-3">
          {requirements.map((r) => (
            <li key={r.id} className="flex items-start gap-2">
              <span className="min-w-0 flex-1 wrap-break-word">
                <Bone t={r.text} />
              </span>
              <Skeleton className="h-5 w-16 rounded-full" />
            </li>
          ))}
        </ul>
      )}
      {runs.length === 0 ? (
        <p>
          <Bone t="No test has run yet. A simulated run, a fit check and each command that checks the team's work show here." />
        </p>
      ) : (
        <ul className="flex flex-col gap-2">
          {runs.map((run) => (
            <li key={run.id} className="rounded-2xl border bg-card p-3">
              <div className="flex items-center gap-2">
                <span className="min-w-0 flex-1 truncate font-medium">
                  <Bone t={run.name} />
                </span>
                <Skeleton className="h-5 w-16 rounded-full" />
              </div>
              <p className="mt-1 list-inside list-item text-xs [list-style-type:disclosure-closed]">
                <Bone t="Details" />
              </p>
            </li>
          ))}
        </ul>
      )}
    </Loading>
  );
}

/** What stands for the picker of a part's material (materials/Parts.tsx and cad/MadeOf.tsx). */
function MaterialBones({ project, part, writable }: { project: Project; part: Part; writable: boolean }) {
  const calculated = part.mass.from === "calculated" ? part.mass : undefined;
  if (!calculated && part.mass.from === "supplied" && part.mass.mass.state === "known")
    return (
      <p>
        <Bone t="No material needed, its weight is given." />
      </p>
    );
  const name = calculated
    ? (project.materials.find((m) => m.id === calculated.material_id)?.name ?? "A missing material")
    : "Not chosen yet";
  if (!writable)
    return (
      <p>
        <Bone t={name} />
      </p>
    );
  if (filesOf(project, part.id).made) {
    const label = (t: string) => (
      <span className="flex items-center gap-2 font-medium text-sm leading-none">
        <span>
          <Bone t={t} />
        </span>
      </span>
    );
    return (
      <div className="grid gap-1.5">
        {label("Made of")}
        <Skeleton className="h-7 w-full max-w-72" />
        {calculated?.process?.process === "printed" && (
          <div className="flex flex-wrap items-end gap-3">
            {["Infill %", "Walls", "Layer mm"].map((t) => (
              <div key={t} className="grid gap-1">
                {label(t)}
                <Skeleton className="h-8 w-24" />
              </div>
            ))}
            {massOf(project, part).state !== "known" && (
              <p className="pb-1.5">
                <Bone t="Weighing…" />
              </p>
            )}
          </div>
        )}
      </div>
    );
  }
  if (calculated) return <Skeleton className="h-7" />;
  return (
    <>
      <p>
        <Bone t={name} />
      </p>
      <Press t="Add its shape first" size="sm" variant="secondary" className="justify-self-start" />
    </>
  );
}

export function MaterialsSkeleton() {
  const { opened } = useProject();
  const { project } = opened;
  const meshes = useMeshes();
  const { parts } = project;
  const writable = opened.access.mode === "read_write";
  const report = weigh(project);
  const unweighed = report.unknown_parts.length;
  const more = unweighed + report.notes.length > 0;
  return (
    <Loading className="grid max-w-6xl content-start gap-4">
      {parts.length > 0 && (
        <div className="grid gap-1">
          <h2 className="font-medium">
            <Bone t="Weight of the product" />
          </h2>
          <p>
            <Bone
              t={`Not known. The parts that are known come to ${Number((report.known_kg * 1000).toPrecision(3))} g.`}
            />
          </p>
          {more && (
            <p className="list-inside list-item [list-style-type:disclosure-closed]">
              <Bone
                t={
                  unweighed
                    ? `${unweighed === 1 ? "1 part" : `${unweighed} parts`} without a weight`
                    : "About this figure"
                }
              />
            </p>
          )}
        </div>
      )}
      <div className="grid gap-2">
        <h2 className="font-medium">
          <Bone t="What the parts are made of" />
        </h2>
        <ul className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,26rem),1fr))] gap-2">
          {parts.map((part) => {
            const weight = massFigure(project, part);
            return (
              <li key={part.id} className="flex flex-wrap items-center gap-3 rounded-2xl bg-muted/50 p-3">
                {/* A made part's own shape is drawn a moment later, a little wider than a known one. */}
                {meshes[part.id] && lookOf(part) === undefined ? (
                  <Skeleton className="h-9 w-12 shrink-0 rounded-md" />
                ) : (
                  <PartImage project={project} part={part} />
                )}
                <p className="min-w-32 flex-1">
                  <span className="block break-words font-medium">
                    <Bone t={part.count > 1 ? `${part.name} × ${part.count}` : part.name} />
                  </span>
                  {weight.state === "known" && (
                    <span className="block text-xs">
                      <Bone t={`${figureText(weight)}${part.count > 1 ? " each" : ""}`} />
                    </span>
                  )}
                </p>
                <div className="grid w-full gap-1 sm:w-48">
                  <MaterialBones project={project} part={part} writable={writable} />
                </div>
              </li>
            );
          })}
        </ul>
      </div>
    </Loading>
  );
}

/** The 3D view: its drawing, the bars that float over it and the run controls below. */
export function ModelSkeleton() {
  const pill = (size: string) => <Skeleton data-fit={size} className={cn("h-8 rounded-full", size)} />;
  return (
    <Loading className="@container h-full min-h-0">
      <div className="grid h-full min-h-0 content-start gap-2 overflow-hidden @2xl:grid-cols-[minmax(0,1fr)_auto] @2xl:grid-rows-[minmax(0,1fr)_auto]">
        <div className="flex flex-col gap-2 @2xl:col-start-1 @2xl:row-start-1 @2xl:min-h-0">
          <div
            data-fit="viewport"
            className="relative h-[24rem] shrink-0 overflow-hidden rounded-2xl bg-background @2xl:h-auto @2xl:min-h-0 @2xl:flex-1 @2xl:shrink"
          >
            <div className="absolute top-2 right-2 left-2 flex flex-wrap items-start justify-between gap-2">
              <div className="flex flex-wrap gap-1">
                {pill("w-[123px]")}
                {pill("w-[116px]")}
              </div>
              {pill("w-[362px]")}
            </div>
            <Skeleton data-fit="views" className="absolute right-2 bottom-14 h-[156px] w-9 rounded-full" />
            <Skeleton data-fit="joints" className="absolute bottom-2 left-2 h-24 w-60 rounded-xl" />
          </div>
        </div>
        <Skeleton className="h-9 rounded-full @2xl:col-start-1 @2xl:row-start-2" />
      </div>
    </Loading>
  );
}

export function TeamSkeleton() {
  return (
    <Loading className="flex h-full min-h-0 flex-col gap-3">
      <Skeleton className="h-10 rounded-2xl" />
      <Skeleton className="min-h-[28rem] flex-1 rounded-2xl" />
    </Loading>
  );
}

const AIS = ["Codex", "Claude Code", "OpenCode", "Gemini (Antigravity)", "Grok Build"];

/** The connected programs and the card under them, as they were last, or a guess. */
export function ConnectionRowsSkeleton() {
  return <Remembered name="app:connections" or={<ConnectionRowsGuess />} />;
}

function ConnectionRowsGuess() {
  return (
    <Loading>
      <ul className="pixel-card divide-y divide-border rounded-2xl bg-card px-5">
        {AIS.map((name) => (
          <li key={name} className="flex min-h-19 items-center gap-3 py-4 pr-28">
            <Skeleton className="size-9 shrink-0" />
            <span className="min-w-0 flex-1">
              <span className="block font-semibold">
                <Bone t={name} guess />
              </span>
              <span className="block">
                <Bone t="Looking on this computer" guess />
              </span>
            </span>
            <Skeleton className="h-5 w-16 rounded-full" />
            <Skeleton className="size-4 shrink-0" />
          </li>
        ))}
      </ul>
      <div className="mt-3 rounded-2xl bg-card px-5 py-4">
        <p className="list-inside list-item font-medium [list-style-type:disclosure-closed]">
          <Bone t="Add another AI: Cursor, Copilot, Qwen and more" guess />
        </p>
      </div>
    </Loading>
  );
}

function SettingsHead({ title, about }: { title: string; about: string }) {
  return (
    <>
      <h2 className="font-semibold text-base">
        <Bone t={title} />
      </h2>
      <p className="mt-1 mb-5">
        <Bone t={about} />
      </p>
    </>
  );
}

export function ConnectionsSkeleton() {
  return (
    <Loading>
      <SettingsHead
        title="AI connections"
        about="openform uses AI programs you already have. It never sees your password."
      />
      <div className="mb-4 grid gap-1.5">
        <div className="flex flex-wrap items-center gap-3">
          <span className="font-semibold">
            <Bone t="Approvals" />
          </span>
          <div className="flex flex-wrap gap-0.5 rounded-full bg-muted p-0.5">
            <Press t="Auto" size="sm" variant="ghost" />
            <Press t="Manual" size="sm" variant="ghost" />
          </div>
        </div>
        <p>
          <Bone t="Claude Code and Codex use their own auto mode, so you will rarely be asked. For other AIs, openform asks when a step could delete your work, leave the project, install or publish." />
        </p>
      </div>
      <ConnectionRowsSkeleton />
    </Loading>
  );
}

/** Rows of a settings list: a name over a line about it. */
export function SettingsRowsSkeleton({ rows = 2 }: { rows?: number }) {
  return (
    <Loading>
      <ul className="divide-y divide-border rounded-2xl bg-card px-5">
        {["a", "b", "c"].slice(0, rows).map((key) => (
          <li key={key} className="grid gap-1 py-4">
            <span className="font-semibold">
              <Bone t="Name of the thing" />
            </span>
            <span>
              <Bone t="A line that says what it is for and when it is used" />
            </span>
          </li>
        ))}
      </ul>
    </Loading>
  );
}

export function StorageSkeleton() {
  return (
    <Loading className="grid gap-2">
      <div className="mb-3">
        <h2 className="font-semibold text-base">
          <Bone t="Engines and storage" />
        </h2>
        <p className="mt-1">
          <Bone t="Programs openform downloads when a project first needs them." />
        </p>
      </div>
      <SettingsRowsSkeleton />
    </Loading>
  );
}

export function InGitSkeleton() {
  return (
    <Loading>
      <SettingsHead
        title="This project’s history in Git"
        about="For the open project only, not for openform as a whole."
      />
      <GitCardSkeleton />
    </Loading>
  );
}

function GitCardSkeleton() {
  return (
    <Loading className="grid gap-2 rounded-2xl bg-card p-5">
      <Skeleton className="h-5 w-1/3" />
      <Skeleton className="h-5 w-3/4" />
    </Loading>
  );
}

/** The whole window while a project is made or opened: chat on the left, the views on the right. */
export function FrameSkeleton() {
  return (
    <div aria-hidden className="flex min-h-0 flex-1">
      <div className="flex w-96 flex-col gap-3 p-4 max-md:hidden">
        <Skeleton className="ml-auto h-9 w-3/5 rounded-2xl" />
        <Skeleton className="mt-auto h-24 rounded-2xl" />
      </div>
      <div className="w-1 max-md:hidden" />
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="flex h-[49px] shrink-0 items-center gap-2 border-b px-3 py-1.5">
          {["Brief", "3D model", "Circuit", "Build", "Brand", "Team"].map((t) => (
            <Press key={t} t={t} size="sm" variant="ghost" />
          ))}
        </div>
        <div className="flex-1 p-3">
          <Skeleton className="h-full rounded-2xl" />
        </div>
      </div>
    </div>
  );
}

/** A panel under a button of the 3D view: its title and Close, then what it says. */
export function UnderSkeleton({ title, about }: { title: string; about: string }) {
  return (
    <Loading className="grid content-start gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="font-medium">
          <Bone t={title} />
        </h2>
        <Press t="Close" size="sm" variant="ghost" className="ml-auto" />
      </div>
      <p>
        <Bone t={about} />
      </p>
    </Loading>
  );
}

/** The chat column: the talk above and the box that is written in at the foot. */
export function ChatSkeleton() {
  return (
    <Loading className="flex h-full min-h-0 flex-col gap-2 p-3">
      <Skeleton className="ml-auto h-9 w-3/5 rounded-2xl" />
      <Skeleton className="mt-auto h-24 shrink-0 rounded-2xl" />
    </Loading>
  );
}
