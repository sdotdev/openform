// The brief is a page to read. It is changed by asking in the chat, or with Edit.

import type { CommandError, Priority } from "@openform/contracts";
import { Button, Input, Label, Textarea } from "@openform/ui";
import { Choose } from "@openform/ui/components/choose";
import { Check as CheckIcon, Pencil as PencilIcon, Sparkles as SparklesIcon } from "@openform/ui/icons";
import { lazy, type ReactNode, Suspense, useEffect, useRef, useState } from "react";
import { CopyText } from "../../CopyText";
import { useProject } from "../../context";
import { AskAbout, SinceAsked } from "../../guide/Point";
import { Problem } from "../../Problem";
import { Panel } from "../../panels";
import { CLOSING } from "../../session";
import { AddToChat, useToChat } from "./AddToChat";
import { Backing } from "./Backing";
import { Breakdown } from "./Breakdown";
import { Concepts } from "./Concepts";
import { Decisions } from "./Decisions";
import { LineLinks } from "./Links";
import { Out, Parts, Row, useTakeOut } from "./Made";

/** How long typing must stop before the brief is saved. */
const SAVE_AFTER_MS = 800;

const priority = { must: "Must", should: "Should", could: "Could" } as const;

// Markdown, the picture and the drawing load when the brief is first shown.
const Markdown = lazy(() => import("./Markdown"));
const Sketch = lazy(() => import("./Sketch"));
const Render = lazy(() => import("./Render"));

export function BriefPanel() {
  const { session, state, opened } = useProject();
  const { brief } = state;
  const readOnly = opened.access.mode === "read_only";
  const unsaved = brief.text !== brief.saved;
  const stuck = readOnly || brief.problem !== undefined || brief.theirs !== undefined;

  // biome-ignore lint/correctness/useExhaustiveDependencies: typing must start the wait again.
  useEffect(() => {
    if (!unsaved || readOnly || brief.theirs || brief.problem) return;
    const timer = setTimeout(() => void session.save(), SAVE_AFTER_MS);
    return () => clearTimeout(timer);
  }, [session, brief.text, brief.theirs, brief.problem, unsaved, readOnly]);

  const page = useRef<HTMLElement>(null);
  const toChat = useToChat();
  const [writing, setWriting] = useState(false);
  // The box stands where there is something to type or to settle; otherwise the page is read.
  const editing =
    writing ||
    unsaved ||
    brief.theirs !== undefined ||
    brief.problem !== undefined ||
    state.offered !== undefined ||
    (!brief.text.trim() && !readOnly && !opened.project.dossier) ||
    state.requirement.text !== "";
  const { name } = opened.project.manifest;
  const { requirements, dossier, artifacts } = opened.project;
  const required = useTakeOut();
  const [lineProblem, setLineProblem] = useState<CommandError>();
  const without = (field: "constraints" | "questions" | "assumptions") => async (line: string) => {
    const now = session.getState().opened?.project.dossier;
    if (!now) return;
    const value = { ...now, [field]: now[field].filter((one) => one !== line) };
    setLineProblem(await session.write([{ record: "dossier", value }]));
  };
  // The page already has the project's name, so a heading that repeats it is left out.
  const text = brief.text.replace(new RegExp(`^\\s*#\\s+${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*\n`), "");
  const drawn = artifacts.some((a) => a.kind === "shape");

  const words = editing ? (
    <Textarea
      id="brief"
      aria-label="What the product is, in your words"
      className="min-h-48 resize-y rounded-2xl border-transparent bg-card p-4 dark:bg-card"
      value={brief.text}
      readOnly={readOnly || state.busy === CLOSING}
      placeholder="A desk arm that lifts a flag when I press a button"
      onFocus={() => setWriting(true)}
      onChange={(e) => session.type(e.target.value)}
      onBlur={() => void session.save()}
    />
  ) : text.trim() ? (
    <Suspense fallback={<p className="whitespace-pre-wrap">{text}</p>}>
      <Markdown text={text} />
    </Suspense>
  ) : (
    <p className="text-muted-foreground">Nothing is written yet.</p>
  );
  const drawing = (
    <Suspense fallback={null}>
      <Sketch />
    </Suspense>
  );
  const picture = (
    <Suspense fallback={null}>
      <Render />
    </Suspense>
  );
  const musts = (requirements.length > 0 || editing) && (
    <section id="panel-requirements" tabIndex={-1} aria-label="Requirements" className="space-y-1">
      <Heading count={requirements.length}>What it must do</Heading>
      <SinceAsked record="requirement" />
      <Problem error={required.problem} />
      <ul>
        {requirements.map((r) => (
          <Row key={r.id} made={r.id}>
            <span className="min-w-0 flex-1 py-1.5">
              {r.text}
              {r.priority !== "must" && <span className="text-muted-foreground"> ({priority[r.priority]})</span>}
              <LineLinks line={r.text} />
              <Backing requirement={r} />
            </span>
            <AskAbout icon subject={{ record: "requirement", id: r.id }} />
            {!readOnly && (
              <Out what={r.text} onClick={() => void required.takeOut(() => [{ record: "requirement", id: r.id }])} />
            )}
          </Row>
        ))}
      </ul>
      {((editing && !readOnly) || state.requirement.text !== "") && <AddRequirement />}
    </section>
  );

  const made = (
    <>
      {dossier && dossier.areas.length > 0 && (
        <section aria-label="What it is made of" className="space-y-2">
          <Heading>What it is made of</Heading>
          <Breakdown areas={dossier.areas} />
        </section>
      )}
      <Parts />
    </>
  );

  return (
    <Panel id="brief" title="Brief">
      <article ref={page} className="@container relative mx-auto flex w-full max-w-[1120px] flex-col gap-5 py-6">
        <header className="flex items-start justify-between gap-3">
          <div className="min-w-0 space-y-1">
            <p className="flex flex-wrap items-center gap-2">
              <span className="font-medium break-words text-muted-foreground">{name}</span>
              <span className="rounded-full bg-card px-2 py-0.5 text-xs">{drawn ? "In design" : "Concept"}</span>
            </p>
            <h2 className="text-3xl font-semibold tracking-tight break-words">{dossier?.tagline ?? name}</h2>
            {dossier && <p className="max-w-[65ch] text-base break-words text-muted-foreground">{dossier.summary}</p>}
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <p role="status" className="text-xs text-muted-foreground">
              {brief.saving
                ? "Saving…"
                : !unsaved
                  ? readOnly
                    ? "Read only"
                    : editing
                      ? "Saved"
                      : ""
                  : stuck
                    ? "Not saved"
                    : "Not saved yet"}
            </p>
            {!readOnly && brief.text.trim() !== "" && (
              <Button variant="ghost" size="sm" onClick={() => setWriting(!editing)} disabled={editing && !writing}>
                {editing ? <CheckIcon aria-hidden /> : <PencilIcon aria-hidden />}
                {editing ? "Done" : "Edit"}
              </Button>
            )}
          </div>
        </header>
        <Problem error={brief.problem} />
        {state.offered && (
          <div role="alert" className="rounded-lg border-2 border-status-warn p-3">
            <p>Text typed here earlier was never saved. It has not been put in the brief.</p>
            <pre
              id="draft"
              className="my-2 max-h-32 overflow-auto rounded-md bg-muted p-2 font-mono text-xs whitespace-pre-wrap"
            >
              {state.offered.text || "(empty)"}
            </pre>
            <div className="flex flex-wrap gap-2">
              {!readOnly && <Button onClick={() => session.takeDraft()}>Use this text</Button>}
              <CopyText text={state.offered.text} field="draft" />
              <Button variant="outline" onClick={() => session.dropDraft()}>
                Throw this text away
              </Button>
            </div>
          </div>
        )}
        {unsaved && stuck && (
          <div className="flex flex-wrap gap-2">
            {brief.problem && !readOnly && <Button onClick={() => void session.save()}>Try saving again</Button>}
            <CopyText text={brief.text} field="brief" />
            {!brief.theirs && (
              <Button variant="outline" onClick={() => session.discard()}>
                Discard the unsaved text
              </Button>
            )}
          </div>
        )}
        {brief.theirs && (
          <div role="alert" className="rounded-lg border-2 border-status-warn p-3">
            <p>The brief changed in the folder while you were typing. Your text is below, and has not been saved.</p>
            <pre className="my-2 max-h-32 overflow-auto rounded-md bg-muted p-2 font-mono text-xs whitespace-pre-wrap">
              {brief.theirs.text || "(empty)"}
            </pre>
            <div className="flex gap-2">
              {!readOnly && <Button onClick={() => void session.keepMine()}>Keep my text</Button>}
              <Button variant="outline" onClick={() => session.keepTheirs()}>
                Use the folder's text
              </Button>
            </div>
          </div>
        )}
        {dossier ? (
          <div className="grid items-start gap-6 @4xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
            <div className="min-w-0 space-y-6">
              {picture}
              <Concepts concepts={dossier.concepts} by={dossier.by} />
              {drawing}
            </div>
            <div className="min-w-0 space-y-6">
              {musts}
              {made}
              <Problem error={lineProblem} />
              <Decisions />
              <Lines title="Limits" lines={dossier.constraints} out={readOnly ? undefined : without("constraints")} />
              <Lines
                title="Still to decide"
                lines={dossier.questions}
                out={readOnly ? undefined : without("questions")}
                count
              />
              {dossier.assumptions.length > 0 && (
                <details>
                  <summary className="cursor-pointer font-semibold">Assumed ({dossier.assumptions.length})</summary>
                  <LineList lines={dossier.assumptions} out={readOnly ? undefined : without("assumptions")} />
                </details>
              )}
              {/* Open while there is something to type or to settle. */}
              <details open={editing || undefined}>
                <summary className="cursor-pointer font-semibold">In your words</summary>
                <div className="mt-2">{words}</div>
              </details>
            </div>
          </div>
        ) : (
          <div className="flex w-full max-w-[880px] flex-col gap-4">
            <div className="max-w-[65ch]">{words}</div>
            {picture}
            {drawing}
            {musts}
            {made}
            <Decisions />
            {!readOnly && !editing && (
              <Button
                variant="secondary"
                className="self-start"
                onClick={() => toChat("Write up the brief for this product.")}
              >
                <SparklesIcon aria-hidden />
                Write it up with concept sketches
              </Button>
            )}
          </div>
        )}
        {!readOnly && !editing && (
          <p className="text-muted-foreground">To change something, mark it or ask in the chat.</p>
        )}
        <AddToChat within={page} />
      </article>
    </Panel>
  );
}

function Heading({ children, count }: { children: ReactNode; count?: number | undefined }) {
  return (
    <h3 className="flex items-baseline gap-2 text-base font-semibold">
      {children}
      {count ? <span className="text-xs font-normal text-muted-foreground">{count}</span> : null}
    </h3>
  );
}

type TakeLine = ((line: string) => Promise<void>) | undefined;

function LineList({ lines, out }: { lines: string[]; out: TakeLine }) {
  return (
    <ul>
      {lines.map((line) => (
        <Row key={line}>
          <span className="min-w-0 flex-1 py-1.5">
            {line}
            <LineLinks line={line} />
          </span>
          {out && <Out what={line} onClick={() => void out(line)} />}
        </Row>
      ))}
    </ul>
  );
}

function Lines({ title, lines, count, out }: { title: string; lines: string[]; count?: boolean; out: TakeLine }) {
  if (!lines.length) return null;
  return (
    <section aria-label={title} className="space-y-1">
      <Heading count={count ? lines.length : undefined}>{title}</Heading>
      <LineList lines={lines} out={out} />
    </section>
  );
}

function AddRequirement() {
  const { session, state, opened } = useProject();
  const { requirement } = state;
  const readOnly = opened.access.mode === "read_only";
  const locked = state.busy === CLOSING;
  return (
    <form
      aria-label="Add a requirement"
      className="mt-3 flex flex-wrap items-end gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        void session.addRequirement();
      }}
    >
      <Problem error={requirement.problem} />
      <div className="grid min-w-40 flex-1 gap-1.5">
        <Label htmlFor="requirement">New requirement</Label>
        <Input
          id="requirement"
          className="border-transparent bg-card dark:bg-card"
          value={requirement.text}
          readOnly={readOnly || locked}
          onChange={(e) => session.typeRequirement({ text: e.target.value })}
          autoComplete="off"
          required
        />
      </div>
      <div className="grid gap-1.5">
        <Label htmlFor="priority">Priority</Label>
        <Choose
          id="priority"
          className="h-8"
          value={requirement.priority}
          disabled={readOnly || locked}
          onChange={(e) => session.typeRequirement({ priority: e.target.value as Priority })}
        >
          {Object.entries(priority).map(([value, word]) => (
            <option key={value} value={value}>
              {word}
            </option>
          ))}
        </Choose>
      </div>
      {!readOnly && (
        <Button type="submit" disabled={state.busy !== undefined || requirement.adding}>
          Add
        </Button>
      )}
      {requirement.text && (
        <>
          {(readOnly || requirement.problem) && <CopyText text={requirement.text} field="requirement" />}
          <Button type="button" variant="ghost" onClick={() => session.discardRequirement()}>
            Discard
          </Button>
          <span className="w-full text-muted-foreground">Not added yet.</span>
        </>
      )}
    </form>
  );
}
