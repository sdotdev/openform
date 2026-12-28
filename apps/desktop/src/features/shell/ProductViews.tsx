// The views of the product, beside the chat: one row of tabs, and under it the
// view that is chosen. Only that one is on the page, so no other does any work.
import { Button, Sprite } from "@openform/ui";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@openform/ui/components/tabs";
import { type SyntheticEvent, useEffect, useRef, useSyncExternalStore } from "react";
import { Scene } from "@/usage/Scene";
import { PANELS } from "../../panels";
import { AgentCursor } from "./AgentCursor";
import { TeamFaces } from "./TeamFaces";
import { GROUPS, groupOf, type ViewId, type Views } from "./views";

const ICONS = { brief: "brief", model: "cube", circuit: "chip", code: "code", build: "box", brand: "tag" } as const;
/** The views with the grid behind them. The circuit puts it behind its drawing alone. */
const DRAWN = new Set<ViewId>(["view3d"]);
const PILL =
  "pixel-pill h-8 flex-none rounded-full border-transparent px-3 data-active:border-border data-active:bg-card data-active:shadow-none dark:data-active:border-border dark:data-active:bg-card";

export function ProductViews({ views }: { views: Views }) {
  const view = useSyncExternalStore(views.subscribe, views.current);
  const group = groupOf(view);
  const { held } = useSyncExternalStore(views.shown.subscribe, views.shown.state);
  // Coming back to a tab shows what was last looked at under it.
  const last = useRef<Partial<Record<string, ViewId>>>({});
  last.current[group.id] = view;
  const side = useRef<HTMLDivElement>(null);
  const down = useRef(false);
  useEffect(() => {
    views.shown.atWork = () => {
      const focused = document.activeElement;
      return (
        down.current ||
        document.querySelector('[role="dialog"], [role="alertdialog"], dialog[open]') !== null ||
        (side.current?.contains(focused) === true &&
          focused?.matches('input, textarea, select, [contenteditable="true"]') === true)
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
      className="h-full min-h-0 gap-0"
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
      <AgentCursor shown={views.shown} />
      <div className="pixel-rule flex shrink-0 items-center gap-2 overflow-x-auto border-b px-3 py-1.5 max-sm:px-1 max-sm:py-0.5">
        <TabsList aria-label="Views of the product" className="h-auto! gap-0.5 rounded-full bg-muted p-0.5">
          {GROUPS.filter((g) => g.id !== "team").map((g) => (
            <Trigger key={g.id} id={g.id} title={g.title} />
          ))}
        </TabsList>
        <span role="status" className="ml-auto">
          {held.length > 0 && (
            <Button size="sm" variant="outline" onClick={views.shown.showHeld}>
              Show me
            </Button>
          )}
        </span>
        {/* The agents stand apart, at the far end. */}
        <TabsList aria-label="The agents" className="h-auto! rounded-full bg-muted p-0.5">
          <Trigger id="team" title="Team" />
        </TabsList>
      </div>
      {GROUPS.map((g) => (
        <TabsContent
          key={g.id}
          value={g.id}
          // The grid stands behind what is drawn, not behind lists to read.
          className={`relative isolate flex min-h-0 flex-col ${DRAWN.has(g.views.length === 1 ? g.views[0] : view) ? "paper" : ""}`}
        >
          {/* The 3D view and the circuit are pictures of their own, and the team has its faces. */}
          {g.id in ICONS && g.id !== "model" && g.id !== "circuit" && (
            <Scene name={ICONS[g.id as keyof typeof ICONS]} />
          )}
          {g.views.length === 1 ? (
            <View id={g.views[0]} />
          ) : (
            <Tabs value={view} onValueChange={(v) => views.go(v as ViewId)} className="h-full min-h-0 gap-0">
              <TabsList variant="line" aria-label={`Parts of ${g.title}`} className="mx-3 mt-1">
                {g.views.map((id) => (
                  <TabsTrigger key={id} value={id} className="flex-none px-3">
                    {PANELS.find((p) => p.id === id)?.title}
                  </TabsTrigger>
                ))}
              </TabsList>
              {g.views.map((id) => (
                <TabsContent key={id} value={id} className="mt-1 min-h-0">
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

function Trigger({ id, title }: { id: keyof typeof ICONS | "team"; title: string }) {
  const Icon = id === "team" ? undefined : ICONS[id];
  return (
    <TabsTrigger value={id} className={PILL} data-show={`tab-${id}`}>
      {Icon ? <Sprite name={Icon} className="size-4 text-primary-ink max-sm:hidden" /> : <TeamFaces />}
      {title}
    </TabsTrigger>
  );
}

function View({ id }: { id: ViewId }) {
  const Panel = PANELS.find((p) => p.id === id)?.view;
  return Panel ? <Panel /> : null;
}
