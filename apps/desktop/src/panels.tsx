// The panels of an open project. Each shows what the core read from the folder.

import { Status } from "@openform/ui";
import { lazy, type ReactNode, Suspense, useContext } from "react";
import { Buying } from "./buying/Buying";
import { useProject } from "./context";
import { CrewContext } from "./crew";
import { BriefPanel } from "./features/brief/Brief";
import { FilesPanel as Files } from "./files/FilesPanel";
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

// The picture brings the 3D view, so it loads when first shown.
const Steps = lazy(async () => ({ default: (await import("./features/build-guide/BuildGuide")).BuildGuide }));

function GuidePanel() {
  return (
    <Panel id="guide" title="Guide">
      <Suspense fallback={<Empty>Loading the steps…</Empty>}>
        <Steps />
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
  return (
    <Panel id="files" title="Code and files">
      <div className="h-full min-h-0 [container-type:inline-size]">
        <Files />
      </div>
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
      <Suspense fallback={<Empty>Loading the 3D view…</Empty>}>
        <View3d
          run={(side) => (
            <Suspense fallback={<Empty>Loading the simulator…</Empty>}>
              <Run {...side} />
            </Suspense>
          )}
        />
      </Suspense>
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
  { id: "guide", title: "Guide", view: GuidePanel },
  { id: "brand", title: "Brand", view: BrandPanel },
  { id: "agents", title: "Team", view: TeamPanel },
] as const;
