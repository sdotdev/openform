// The panels of an open project. Each shows what the core read from the folder.

import type { Priority, TaskState } from "@openform/contracts";
import { Button, Input, Label, Status, Textarea, type Tone } from "@openform/ui";
import type { IDockviewPanelProps } from "dockview-react";
import { lazy, type ReactNode, Suspense, useContext, useEffect, useState } from "react";
import { CopyText } from "./CopyText";
import { useProject } from "./context";
import { CrewContext } from "./crew";
import { DockContext, ToBrief } from "./NextStep";
import { Problem } from "./Problem";
import { CLOSING } from "./session";
import { massText, taskStateText } from "./words";

/** How long typing must stop before the brief is saved. */
const SAVE_AFTER_MS = 800;

function Panel({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section
      id={`panel-${id}`}
      tabIndex={-1}
      aria-label={title}
      className="h-full overflow-auto p-3 focus-visible:-outline-offset-2"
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
      <div className="flex h-full flex-col gap-2">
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
          className="min-h-40 flex-1 resize-none"
          value={brief.text}
          readOnly={readOnly || state.busy === CLOSING}
          placeholder="A desk arm that lifts a flag when I press a button"
          onChange={(e) => session.type(e.target.value)}
          onBlur={() => void session.save()}
        />
      </div>
    </Panel>
  );
}

function PartsPanel() {
  const { opened } = useProject();
  const { parts, materials } = opened.project;
  const material = (id: string) => materials.find((m) => m.id === id)?.name;
  return (
    <Panel id="parts" title="Parts">
      {parts.length === 0 ? (
        <>
          <Empty>
            No parts yet. They appear once there is a design, and openform cannot make one yet. Until then, say what the
            product must be.
          </Empty>
          <ToBrief />
        </>
      ) : (
        <ul className="divide-y">
          {parts.map((part) => (
            <li key={part.id} className="py-2">
              <p className="font-medium">
                {part.name} <span className="text-muted-foreground">× {part.count}</span>
              </p>
              <p className="text-muted-foreground">{massText(part.mass, material)}</p>
            </li>
          ))}
        </ul>
      )}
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

function RequirementsPanel() {
  const { opened, state } = useProject();
  const { requirements } = opened.project;
  const readOnly = opened.access.mode === "read_only";
  return (
    <Panel id="requirements" title="Requirements">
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
    </Panel>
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

function TasksPanel() {
  const { opened } = useProject();
  const { tasks } = opened.project;
  return (
    <Panel id="tasks" title="Tasks">
      {tasks.length === 0 ? (
        <>
          <Empty>
            No tasks yet. Agents add them when they plan the work, and openform cannot run agents yet. Until then, say
            what the product must be.
          </Empty>
          <ToBrief />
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
    </Panel>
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

function AgentsPanel() {
  const feed = useContext(CrewContext);
  return (
    <Panel id="agents" title="Agents">
      <Suspense fallback={<Empty>Loading the agents…</Empty>}>{feed && <AgentsView feed={feed} />}</Suspense>
    </Panel>
  );
}

/** Takes a hidden panel off the page, so that it does no work. */
// Three.js and the simulator are large, so they load when first shown.
const View3d = lazy(async () => ({ default: (await import("./twin/View3d")).View3d }));
const Run = lazy(async () => ({ default: (await import("./twin/RunPanel")).Run }));

function View3dPanel() {
  return (
    <Panel id="view3d" title="Model">
      <Suspense fallback={<Empty>Loading the 3D view…</Empty>}>
        <View3d />
      </Suspense>
    </Panel>
  );
}

function RunPanel() {
  return (
    <Panel id="run" title="Run">
      {/* A run is watched on the model, so the two stand side by side, or one above the other. */}
      <div className="@container h-full">
        <div className="flex h-full flex-col gap-3 @2xl:flex-row">
          <div className="h-3/5 min-h-80 shrink-0 @2xl:h-full @2xl:w-1/2">
            <Suspense fallback={<Empty>Loading the 3D view…</Empty>}>
              <View3d />
            </Suspense>
          </div>
          <div className="min-w-0 flex-1 @2xl:overflow-auto">
            <Suspense fallback={<Empty>Loading the simulator…</Empty>}>
              <Run />
            </Suspense>
          </div>
        </div>
      </div>
    </Panel>
  );
}

export function WhenVisible({ api, children }: { api: IDockviewPanelProps["api"]; children: ReactNode }) {
  const [visible, setVisible] = useState(api.isVisible);
  useEffect(() => {
    setVisible(api.isVisible);
    const listener = api.onDidVisibilityChange((e) => setVisible(e.isVisible));
    return () => listener.dispose();
  }, [api]);
  return visible ? children : null;
}

const when = (View: () => ReactNode) => (props: IDockviewPanelProps) => (
  <WhenVisible api={props.api}>
    <DockContext.Provider value={props.containerApi}>
      <View />
    </DockContext.Provider>
  </WhenVisible>
);

export const PANELS = [
  { id: "brief", title: "Brief", view: when(BriefPanel) },
  { id: "tasks", title: "Tasks", view: when(TasksPanel) },
  { id: "parts", title: "Parts", view: when(PartsPanel) },
  { id: "materials", title: "Materials", view: when(MaterialsPanel) },
  { id: "requirements", title: "Requirements", view: when(RequirementsPanel) },
  { id: "agents", title: "Agents", view: when(AgentsPanel) },
  { id: "view3d", title: "Model", view: when(View3dPanel) },
  { id: "run", title: "Run", view: when(RunPanel) },
] as const;
