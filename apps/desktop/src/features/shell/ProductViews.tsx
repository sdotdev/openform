// The views of the product, beside the chat: one row of tabs, and under it the
// view that is chosen. Only that one is on the page, so no other does any work.

import { AgentCharacter } from "@openform/crew";
import { Button } from "@openform/ui";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@openform/ui/components/tabs";
import {
  AppWindow,
  Box,
  CircuitBoard,
  CodeXml,
  FileText,
  FlaskConical,
  Maximize2,
  Minimize2,
  Package,
  Tag,
} from "@openform/ui/icons";
import { type ReactNode, type SyntheticEvent, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useProject } from "../../context";
import { focused } from "../../focused";
import { PANELS } from "../../panels";
import { openView } from "../../transport";
import { AgentCursor, useActivity, useCrewAt } from "./AgentCursor";
import { AsciiGlow } from "./AsciiGlow";
import { AGENTS } from "./activity";
import { Laying } from "./Laying";
import { TeamFaces } from "./TeamFaces";
import { GROUPS, groupOf, shows, type ViewId, type Views } from "./views";

const APART = "Open in a new window";

const ICONS = {
  brief: FileText,
  model: Box,
  circuit: CircuitBoard,
  code: CodeXml,
  build: Package,
  brand: Tag,
  tests: FlaskConical,
};
/** The views with the grid behind them. The circuit puts it behind its drawing alone. */
const DRAWN = new Set<ViewId>(["view3d"]);
const PILL =
  "h-8 flex-none rounded-full border-transparent px-2.5 data-active:border-border data-active:bg-card data-active:shadow-none dark:data-active:border-border dark:data-active:bg-card";

export function ProductViews({ views }: { views: Views }) {
  const chosen = useSyncExternalStore(views.subscribe, views.current);
  const full = useSyncExternalStore(views.subscribe, views.full);
  const size = full ? "Show the chat" : "Fill the window";
  const { project } = useProject().opened;
  const projectId = project.manifest.id;
  const view = shows(project, chosen) ? chosen : "brief";
  const groups = GROUPS.filter((g) => shows(project, g.views[0]));
  // Whatever asks which view is up, such as a new window, hears the one that is drawn.
  useEffect(() => {
    if (view !== chosen) views.go(view, true);
  }, [views, view, chosen]);
  const [failed, setFailed] = useState("");
  const apart = () => {
    setFailed("");
    openView(projectId, view).catch((why) => setFailed(String(why)));
  };
  const group = groupOf(view);
  const { held } = useSyncExternalStore(views.shown.subscribe, views.shown.state);
  // Coming back to a tab shows what was last looked at under it.
  const last = useRef<Partial<Record<string, ViewId>>>({});
  last.current[group.id] = view;
  const side = useRef<HTMLDivElement>(null);
  const working = useActivity() !== undefined;
  const crew = useCrewAt();
  /** The faces of the agents that are in one of a tab's views. */
  const facesAt = (ids: readonly ViewId[]) =>
    [...(crew?.where ?? [])]
      .filter(([, at]) => ids.includes(at.view))
      .map(([role, at]) => (
        // The tab's own press shows the view; on the face it also follows the agent again.
        // biome-ignore lint/a11y/noStaticElementInteractions lint/a11y/useKeyWithClickEvents: the keyboard follows from the chat
        <span
          key={role}
          data-testid={`tab-face-${role}`}
          title={`${AGENTS[role]}: ${at.words}`}
          onClick={role === crew?.now ? views.shown.followAgain : undefined}
          className={role === crew?.now ? "" : "opacity-60"}
        >
          <AgentCharacter discipline={role} status={role === crew?.now ? "working" : "ready"} size={20} />
        </span>
      ));
  const down = useRef(false);
  useEffect(() => {
    views.shown.atWork = () => {
      // The page holds only the host of a shadow root; what is typed into is inside it.
      const at = focused();
      return (
        down.current ||
        document.querySelector('[role="dialog"], [role="alertdialog"], dialog[open]') !== null ||
        (side.current?.contains(document.activeElement) === true &&
          at?.matches('input, textarea, select, [role="combobox"], [role="listbox"], [contenteditable="true"]') ===
            true)
      );
    };
    const up = () => {
      down.current = false;
    };
    addEventListener("pointerup", up);
    addEventListener("pointercancel", up);
    return () => {
      removeEventListener("pointerup", up);
      removeEventListener("pointercancel", up);
    };
  }, [views]);
  /** The press under way is one that is not to be acted on. */
  const lost = useRef(false);
  const swallow = (e: SyntheticEvent) => {
    e.preventDefault();
    e.stopPropagation();
  };
  return (
    <Tabs
      value={group.id}
      onValueChange={(id) => {
        const next = GROUPS.find((g) => g.id === id);
        if (next) views.go(last.current[next.id] ?? next.views[0]);
      }}
      className="relative h-full min-h-0 gap-0"
      ref={side}
      // While the user is busy here, the agent does not move the screen.
      onPointerDownCapture={(e) => {
        down.current = true;
        lost.current = views.shown.takePress();
        views.shown.touched();
        if (lost.current) swallow(e);
      }}
      onClickCapture={(e) => {
        if (lost.current) swallow(e);
        lost.current = false;
      }}
      onPointerMoveCapture={views.shown.moved}
      onKeyDownCapture={views.shown.touched}
      onWheelCapture={views.shown.touched}
    >
      <AgentCursor views={views} side={side} />
      <Laying project={project} side={side} working={working} />
      {working && <AsciiGlow />}
      {/* By the pane's width, not the window's: beside the chat the pane can be narrow in a wide window. */}
      <div className="@container shrink-0 border-b">
        <div className="flex flex-wrap items-center gap-2 px-3 py-1.5 @max-xl:flex-nowrap @max-xl:overflow-x-auto @max-xl:px-1">
          <TabsList
            aria-label="Views of the product"
            className="h-auto! flex-wrap gap-0.5 @max-xl:flex-nowrap rounded-3xl bg-muted p-0.5"
          >
            {groups
              .filter((g) => g.id !== "team")
              .map((g) => (
                <Trigger key={g.id} id={g.id} title={g.title} faces={facesAt(g.views)} />
              ))}
          </TabsList>
          <span role="status" className="ml-auto flex gap-2">
            {held.length > 0 && (
              <Button size="sm" variant="outline" onClick={views.shown.showHeld}>
                Show me
              </Button>
            )}
          </span>
          <Button variant="ghost" size="icon-sm" aria-label={APART} title={APART} onClick={apart}>
            <AppWindow aria-hidden />
          </Button>
          <Button variant="ghost" size="icon-sm" aria-label={size} title={size} onClick={() => views.fill(!full)}>
            {full ? <Minimize2 aria-hidden /> : <Maximize2 aria-hidden />}
          </Button>
          {/* The agents stand apart, at the far end. */}
          <TabsList aria-label="The agents" className="ml-auto h-auto! rounded-full bg-muted p-0.5">
            <Trigger id="team" title="Team" />
          </TabsList>
        </div>
      </div>
      {failed && (
        <p role="alert" className="border-b px-3 py-1.5 text-status-warn">
          {failed}
        </p>
      )}
      {groups.map((g) => (
        <TabsContent
          key={g.id}
          value={g.id}
          data-show="view"
          // The grid stands behind what is drawn, not behind lists to read.
          className={`flex min-h-0 flex-col ${DRAWN.has(g.views.length === 1 ? g.views[0] : view) ? "paper" : ""}`}
        >
          {g.views.length === 1 ? (
            <View id={g.views[0]} />
          ) : (
            <Tabs value={view} onValueChange={(v) => views.go(v as ViewId)} className="h-full min-h-0 gap-0">
              <TabsList variant="line" aria-label={`Parts of ${g.title}`} className="mx-3">
                {g.views.map((id) => (
                  <TabsTrigger key={id} value={id} className="flex-none px-3">
                    {PANELS.find((p) => p.id === id)?.title}
                  </TabsTrigger>
                ))}
              </TabsList>
              {g.views.map((id) => (
                <TabsContent key={id} value={id} className="min-h-0">
                  <View id={id} />
                </TabsContent>
              ))}
            </Tabs>
          )}
        </TabsContent>
      ))}
    </Tabs>
  );
}

function Trigger({ id, title, faces }: { id: keyof typeof ICONS | "team"; title: string; faces?: ReactNode }) {
  const Icon = id === "team" ? undefined : ICONS[id];
  return (
    <TabsTrigger value={id} className={`relative ${PILL}`} data-show={`tab-${id}`}>
      {Icon ? <Icon aria-hidden className="@max-4xl:hidden" /> : <TeamFaces />}
      {title}
      {/* Stuck on the tab's top corner, half outside it. */}
      <span className="absolute top-0 right-0 z-10 flex -translate-y-1/2 translate-x-1/3 rotate-12 -space-x-1.5 empty:hidden">
        {faces}
      </span>
    </TabsTrigger>
  );
}

function View({ id }: { id: ViewId }) {
  const Panel = PANELS.find((p) => p.id === id)?.view;
  return Panel ? <Panel /> : null;
}
