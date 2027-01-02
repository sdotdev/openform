// The panels of an open project. Each shows what the core read from the folder.

import { Status } from "@openform/ui";
import { type ReactNode, useContext } from "react";
import { Remembered, useRemember } from "@/components/openform/remembered";
import * as S from "@/components/openform/skeletons";
import { Buying } from "./buying/Buying";
import { useProject } from "./context";
import { CrewContext } from "./crew";
import { BriefPanel } from "./features/brief/Brief";
import { FilesPanel as Files } from "./files/FilesPanel";
import { ToBrief } from "./NextStep";
import { preloadable } from "./preloadable";
import { taskStateText, taskTone } from "./words";

type PanelProps = { id: string; title: string; children: ReactNode; pad?: string };

/** The panels whose skeleton is drawn from what they held last. */
const KEPT = new Set(["brand", "guide", "agents"]);

export function Panel({ id, title, children, pad = "p-3" }: PanelProps) {
  const remember = useRemember(KEPT.has(id) ? id : "");
  return (
    <section
      ref={remember}
      id={`panel-${id}`}
      tabIndex={-1}
      aria-label={title}
      // Room for a scrollbar either way, so what is loading is as wide as what lands.
      className={`relative h-full overflow-auto ${pad} ${pad && "[scrollbar-gutter:stable]"} focus-visible:-outline-offset-2`}
    >
      {children}
    </section>
  );
}

const Empty = ({ children }: { children: ReactNode }) => <p className="text-muted-foreground">{children}</p>;

// Weights come from the materials package, so it loads when first shown.
const Parts = preloadable(async () => (await import("./cad/PartsPanel")).Parts);

function PartsPanel() {
  return (
    <Panel id="parts" title="Parts">
      <Parts fallback={<S.PartsSkeleton />} />
    </Panel>
  );
}

// The check brings the rules of the simulator, so it loads when first shown.
const Wiring = preloadable(async () => (await import("./wiring/WiringPanel")).Wiring);

function WiringPanel() {
  return (
    <Panel id="wiring" title="Wiring">
      <Wiring fallback={<S.WiringSkeleton />} />
    </Panel>
  );
}

// The picture brings the 3D view, so it loads when first shown.
const Steps = preloadable(async () => (await import("./features/build-guide/BuildGuide")).BuildGuide);

function GuidePanel() {
  return (
    <Panel id="guide" title="Assembly">
      <Steps fallback={<Remembered name="guide" or={<S.GuideSkeleton />} />} />
    </Panel>
  );
}

const Brand = preloadable(async () => (await import("./brand/Brand")).Brand);

function BrandPanel() {
  return (
    <Panel id="brand" title="Brand">
      <Brand fallback={<Remembered name="brand" or={<S.BrandSkeleton />} />} />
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

const TestLab = preloadable(async () => (await import("./results/TestLab")).TestLab);

function TestsPanel() {
  return (
    <Panel id="tests" title="Tests">
      <TestLab fallback={<S.TestsSkeleton />} />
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
const Materials = preloadable(async () => (await import("./materials/MaterialsPanel")).Materials);

function MaterialsPanel() {
  return (
    <Panel id="materials" title="Materials">
      <Materials fallback={<S.MaterialsSkeleton />} />
    </Panel>
  );
}

// The map brings a graph library, so it loads when the panel is first shown.
const Team = preloadable(async () => (await import("./team/Team")).Team);

function TeamPanel() {
  const feed = useContext(CrewContext);
  return (
    <Panel id="agents" title="Team">
      {feed ? <Team feed={feed} fallback={<Remembered name="agents" or={<S.TeamSkeleton />} />} /> : <Tasks />}
    </Panel>
  );
}

// Three.js and the simulator are large, so they load when first shown.
const View3d = preloadable(async () => (await import("./twin/View3d")).View3d);
const Run = preloadable(async () => (await import("./twin/RunPanel")).Run);

function ModelPanel() {
  return (
    <Panel id="view3d" title="Model" pad="p-1">
      <View3d fallback={<S.ModelSkeleton />} run={(side) => <Run {...side} fallback={null} />} />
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
  { id: "guide", title: "Assembly", view: GuidePanel },
  { id: "brand", title: "Brand", view: BrandPanel },
  { id: "tests", title: "Tests", view: TestsPanel },
  { id: "agents", title: "Team", view: TeamPanel },
] as const;
