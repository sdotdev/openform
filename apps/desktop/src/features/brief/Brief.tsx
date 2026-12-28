// The brief is a page to read. It is changed by asking in the chat, or with Edit.
import type { Priority } from "@openform/contracts";
import { Button, Input, Label, Textarea } from "@openform/ui";
import { CheckIcon, PencilIcon } from "lucide-react";
import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { CopyText } from "../../CopyText";
import { useProject } from "../../context";
import { Problem } from "../../Problem";
import { Panel } from "../../panels";
import { CLOSING } from "../../session";
import { AddToChat } from "./AddToChat";

/** How long typing must stop before the brief is saved. */
const SAVE_AFTER_MS = 800;

const priority = { must: "Must", should: "Should", could: "Could" } as const;

// Markdown and the drawing load when the brief is first shown.
const Markdown = lazy(() => import("./Markdown"));
const Sketch = lazy(() => import("./Sketch"));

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
  const [writing, setWriting] = useState(false);
  // The box stands where there is something to type or to settle; otherwise the page is read.
  const editing =
    writing ||
    unsaved ||
    brief.theirs !== undefined ||
    brief.problem !== undefined ||
    state.offered !== undefined ||
    (!brief.text.trim() && !readOnly) ||
    state.requirement.text !== "";
  const { name } = opened.project.manifest;
  const { requirements } = opened.project;
  // The page already has the project's name, so a heading that repeats it is left out.
  const text = brief.text.replace(new RegExp(`^\\s*#\\s+${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*\n`), "");

  return (
    <Panel id="brief" title="Brief">
      {/* One column in the middle of the paper, as a page to read. */}
      <article ref={page} className="relative mx-auto flex w-full max-w-[680px] flex-col gap-4 py-6">
        <header className="flex items-start justify-between gap-3">
          <h2 className="text-2xl font-semibold tracking-tight break-words">{name}</h2>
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
        {editing ? (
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
        )}
        <Suspense fallback={null}>
          <Sketch />
        </Suspense>
        {(requirements.length > 0 || editing) && (
          <section id="panel-requirements" tabIndex={-1} aria-label="Requirements" className="space-y-1">
            <h3 className="pt-2 font-semibold text-base">What it must do</h3>
            <ul>
              {requirements.map((r) => (
                <li key={r.id} className="flex gap-4 py-1.5">
                  <span className="w-14 shrink-0 text-muted-foreground">{priority[r.priority]}</span>
                  <span className="min-w-0 flex-1 break-words">{r.text}</span>
                </li>
              ))}
            </ul>
            {((editing && !readOnly) || state.requirement.text !== "") && <AddRequirement />}
          </section>
        )}
        {!readOnly && !editing && (
          <p className="text-muted-foreground">To change something, mark it or ask in the chat.</p>
        )}
        <AddToChat within={page} />
      </article>
    </Panel>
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
        <select
          id="priority"
          className="h-8 rounded-lg border-transparent bg-card px-2"
          value={requirement.priority}
          disabled={readOnly || locked}
          onChange={(e) => session.typeRequirement({ priority: e.target.value as Priority })}
        >
          {Object.entries(priority).map(([value, word]) => (
            <option key={value} value={value}>
              {word}
            </option>
          ))}
        </select>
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
