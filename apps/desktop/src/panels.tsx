// The panels of an open project. Each shows what the core read from the folder.

import { Button, Status } from "@openform/ui";
import { lazy, type ReactNode, Suspense, useContext } from "react";
import EmptyState from "@/components/kokonutui/empty-state";
import { Buying } from "./buying/Buying";
import { CopyText } from "./CopyText";
import { useProject } from "./context";
import { CrewContext } from "./crew";
import { BriefPanel } from "./features/brief/Brief";
import { ToBrief } from "./NextStep";
import { taskStateText, taskTone } from "./words";

export function Panel({ id, title, children }: { id: string; title: string; children: ReactNode }) {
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

const Brand = lazy(async () => ({ default: (await import("./brand/Brand")).Brand }));

function BrandPanel() {
  return (
    <Panel id="brand" title="Brand">
      <Suspense fallback={<Empty>Loading the branding…</Empty>}>
        <Brand />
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

/** The list alone, for a core that keeps no history and so has no agents. */
function Tasks() {
  const { opened } = useProject();
  const { tasks } = opened.project;
  return (
    <section id="panel-tasks" tabIndex={-1} aria-label="Tasks">
      <h2 className="font-medium">Tasks</h2>
      {tasks.length === 0 ? (
        <>
          <Empty>No tasks yet. Say what the product must be.</Empty>
          <ToBrief />
        </>
      ) : (
        <ul className="divide-y">
          {tasks.map((task) => (
            <li key={task.id} className="py-2">
              <p className="flex flex-wrap items-center gap-2">
                <span className="font-medium">{task.title}</span>
                <Status tone={taskTone[task.state] ?? "idle"}>{taskStateText[task.state] ?? task.state}</Status>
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
const Team = lazy(async () => ({ default: (await import("./team/Team")).Team }));

function TeamPanel() {
  const feed = useContext(CrewContext);
  return (
    <Panel id="agents" title="Team">
      {feed ? (
        <Suspense fallback={<Empty>Loading the agents…</Empty>}>
          <Team feed={feed} />
        </Suspense>
      ) : (
        <Tasks />
      )}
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
      <div className="flex h-full min-h-0 flex-col gap-3 [container-type:size]">
        {/* The model fills the tab, and the run is under it. */}
        <Button
          variant="outline"
          size="sm"
          className="shrink-0 self-start"
          onClick={() => {
            const run = document.getElementById("panel-run");
            run?.scrollIntoView({ block: "start" });
            run?.focus({ preventScroll: true });
          }}
        >
          Go to the run
        </Button>
        <div className="peer shrink-0">
          <Suspense fallback={<Empty>Loading the 3D view…</Empty>}>
            <View3d />
          </Suspense>
        </div>
        {/* A run is watched on the model, so it stands under it. */}
        <section
          id="panel-run"
          data-show="run"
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
  { id: "brand", title: "Brand", view: BrandPanel },
  { id: "agents", title: "Team", view: TeamPanel },
] as const;
