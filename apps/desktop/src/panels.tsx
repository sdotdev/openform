// The panels of an open project. Each shows what the core read from the folder.

import type { Priority, TaskState } from "@openform/contracts";
import { Button, Input, Label, Status, Textarea, type Tone } from "@openform/ui";
import { lazy, type ReactNode, Suspense, useContext, useEffect } from "react";
import EmptyState from "@/components/kokonutui/empty-state";
import { Buying } from "./buying/Buying";
import { CopyText } from "./CopyText";
import { useProject } from "./context";
import { CrewContext } from "./crew";
import { ToBrief } from "./NextStep";
import { Problem } from "./Problem";
import { CLOSING } from "./session";
import { taskStateText } from "./words";

/** How long typing must stop before the brief is saved. */
const SAVE_AFTER_MS = 800;

function Panel({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section
      id={`panel-${id}`}
      tabIndex={-1}
      aria-label={title}
      className="relative h-full overflow-auto p-3 focus-visible:-outline-offset-2"
    >
      {children}
    </section>
  );
}

const Empty = ({ children }: { children: ReactNode }) => <p className="text-muted-foreground">{children}</p>;

function BriefPanel() {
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

  return (
    <Panel id="brief" title="Brief">
      {/* One column in the middle of the paper, as a page to read. */}
      <div className="mx-auto flex h-full w-full max-w-[640px] flex-col gap-3 py-3">
        <p className="text-center text-2xl font-semibold tracking-tight break-words">{opened.project.manifest.name}</p>
        <div className="flex min-h-7 items-center justify-between gap-2">
          <label htmlFor="brief" className="font-medium">
            What the product is, in your words
          </label>
          <p role="status" className="text-xs text-muted-foreground">
            {brief.saving
              ? "Saving…"
              : !unsaved
                ? readOnly
                  ? "Read only"
                  : "Saved"
                : stuck
                  ? "Not saved"
                  : "Not saved yet"}
          </p>
        </div>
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
        <Textarea
          id="brief"
          className="min-h-40 flex-1 resize-none rounded-2xl bg-card p-4 dark:bg-card"
          value={brief.text}
          readOnly={readOnly || state.busy === CLOSING}
          placeholder="A desk arm that lifts a flag when I press a button"
          onChange={(e) => session.type(e.target.value)}
          onBlur={() => void session.save()}
        />
        <Requirements />
      </div>
    </Panel>
  );
}

// Weights come from the materials package, so it loads when first shown.
const Parts = lazy(async () => ({ default: (await import("./cad/PartsPanel")).Parts }));

function PartsPanel() {
  return (
    <Panel id="parts" title="Parts">
      <Suspense fallback={<Empty>Loading the parts…</Empty>}>
        <Parts />
      </Suspense>
    </Panel>
  );
}

// The check brings the rules of the simulator, so it loads when first shown.
const Wiring = lazy(async () => ({ default: (await import("./wiring/WiringPanel")).Wiring }));

function WiringPanel() {
  return (
    <Panel id="wiring" title="Wiring">
      <Suspense fallback={<Empty>Loading the wiring…</Empty>}>
        <Wiring />
      </Suspense>
    </Panel>
  );
}

function FilesPanel() {
  const { opened } = useProject();
  return (
    <Panel id="files" title="Code and files">
      {/* openform cannot list or read a project's files yet, so none are drawn. */}
      <EmptyState
        className="mx-auto max-w-[560px]"
        label="Project files"
        title="Files are not shown here yet"
        description="openform cannot list or open the files of a project. They are all in the project folder."
        actions={
          <div className="grid justify-items-center gap-2">
            <p id="project-folder" className="font-mono text-xs break-all">
              {opened.folder}
            </p>
            <CopyText text={opened.folder} field="project-folder" words="Copy the path" />
          </div>
        }
      />
    </Panel>
  );
}

function BuyPanel() {
  return (
    <Panel id="buy" title="Buy">
      <Buying />
    </Panel>
  );
}

const priority = { must: "Must", should: "Should", could: "Could" } as const;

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
          className="h-8 rounded-lg border border-input bg-background px-2"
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

function Requirements() {
  const { opened, state } = useProject();
  const { requirements } = opened.project;
  const readOnly = opened.access.mode === "read_only";
  return (
    <section
      id="panel-requirements"
      tabIndex={-1}
      aria-label="Requirements"
      className="max-h-2/5 shrink-0 overflow-auto rounded-2xl border bg-card p-4"
    >
      <h2 className="font-medium">Requirements</h2>
      {requirements.length === 0 ? (
        <Empty>No requirements yet.{readOnly ? "" : " Add what the product must do below."}</Empty>
      ) : (
        <ul className="divide-y">
          {requirements.map((r) => (
            <li key={r.id} className="flex gap-3 py-2">
              <span className="w-14 shrink-0 text-muted-foreground">{priority[r.priority]}</span>
              <span>{r.text}</span>
            </li>
          ))}
        </ul>
      )}
      {(!readOnly || state.requirement.text !== "") && <AddRequirement />}
    </section>
  );
}

const tone: Record<TaskState, Tone> = {
  queued: "idle",
  running: "info",
  blocked: "warn",
  awaiting_approval: "warn",
  interrupted: "warn",
  submitted: "info",
  accepted: "ok",
  failed: "clash",
  cancelled: "idle",
};

function Tasks({ team }: { team: boolean }) {
  const { opened } = useProject();
  const { tasks } = opened.project;
  return (
    <section
      id="panel-tasks"
      tabIndex={-1}
      aria-label="Tasks"
      className={team ? "max-h-48 shrink-0 overflow-auto border-b pb-2" : undefined}
    >
      <h2 className="font-medium">Tasks</h2>
      {tasks.length === 0 ? (
        <>
          <Empty>
            No tasks yet. Agents add them when they plan the work.
            {team ? "" : " Until then, say what the product must be."}
          </Empty>
          {/* Beside the agents, their view already offers the way. */}
          {!team && <ToBrief />}
        </>
      ) : (
        <ul className="divide-y">
          {tasks.map((task) => (
            <li key={task.id} className="py-2">
              <p className="flex flex-wrap items-center gap-2">
                <span className="font-medium">{task.title}</span>
                <Status tone={tone[task.state] ?? "idle"}>{taskStateText[task.state] ?? task.state}</Status>
              </p>
              {task.detail && <p className="text-muted-foreground">{task.detail}</p>}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

// The library of figures is large, so it loads when first shown.
const Materials = lazy(async () => ({ default: (await import("./materials/MaterialsPanel")).Materials }));

function MaterialsPanel() {
  return (
    <Panel id="materials" title="Materials">
      <Suspense fallback={<Empty>Loading the materials…</Empty>}>
        <Materials />
      </Suspense>
    </Panel>
  );
}

// The map brings a graph library, so it loads when the panel is first shown.
const AgentsView = lazy(async () => ({ default: (await import("./AgentsPanel")).AgentsView }));

function TeamPanel() {
  const feed = useContext(CrewContext);
  return (
    <Panel id="agents" title="Team">
      <div className="flex h-full min-h-0 flex-col gap-3">
        <Tasks team={feed !== undefined} />
        {feed && (
          <div className="min-h-[28rem] flex-1">
            <Suspense fallback={<Empty>Loading the agents…</Empty>}>
              <AgentsView feed={feed} />
            </Suspense>
          </div>
        )}
      </div>
    </Panel>
  );
}

/** Takes a hidden panel off the page, so that it does no work. */
// Three.js and the simulator are large, so they load when first shown.
const View3d = lazy(async () => ({ default: (await import("./twin/View3d")).View3d }));
const Run = lazy(async () => ({ default: (await import("./twin/RunPanel")).Run }));

function ModelPanel() {
  return (
    <Panel id="view3d" title="Model">
      <div className="flex h-full min-h-0 flex-col gap-3">
        {/* In a short window the model fills the tab, and the run is under it. */}
        <Button
          variant="outline"
          size="sm"
          className="hidden shrink-0 self-start [@media(max-height:600px)]:inline-flex"
          onClick={() => {
            const run = document.getElementById("panel-run");
            run?.scrollIntoView({ block: "start" });
            run?.focus({ preventScroll: true });
          }}
        >
          Go to the run
        </Button>
        <div className="min-h-[28rem] flex-1 peer has-data-under:min-h-[42rem] has-data-empty:min-h-0 has-data-empty:flex-none">
          <Suspense fallback={<Empty>Loading the 3D view…</Empty>}>
            <View3d />
          </Suspense>
        </div>
        {/* A run is watched on the model, so it stands under it. */}
        <section
          id="panel-run"
          tabIndex={-1}
          aria-label="Run"
          className="max-h-56 shrink-0 overflow-auto rounded-2xl border bg-card p-3 peer-has-data-empty:max-h-none peer-has-data-empty:grow peer-has-data-under:min-h-40"
        >
          <Suspense fallback={<Empty>Loading the simulator…</Empty>}>
            <Run />
          </Suspense>
        </section>
      </div>
    </Panel>
  );
}

export const PANELS = [
  { id: "brief", title: "Brief", view: BriefPanel },
  { id: "view3d", title: "Model", view: ModelPanel },
  { id: "materials", title: "Materials", view: MaterialsPanel },
  { id: "wiring", title: "Circuit", view: WiringPanel },
  { id: "files", title: "Code and files", view: FilesPanel },
  { id: "parts", title: "Parts", view: PartsPanel },
  { id: "buy", title: "Buy", view: BuyPanel },
  { id: "agents", title: "Team", view: TeamPanel },
] as const;
