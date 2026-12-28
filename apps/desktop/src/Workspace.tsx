import { Button, Status } from "@openform/ui";
import { type DockviewApi, DockviewDefaultTab, DockviewReact, type IDockviewPanelHeaderProps } from "dockview-react";
import { useEffect, useRef } from "react";
import { Aside, useSetAside } from "./aside/Aside";
import { Chat } from "./Chat";
import { WithCad } from "./cad/WithCad";
import { SessionContext } from "./context";
import { CrewContext, type OnBatch, useCrew } from "./crew";
import { remember, restore, show } from "./dock";
import { ShowTab } from "./guide/context";
import { Problem } from "./Problem";
import { PANELS } from "./panels";
import { PreviewButton, PreviewWarning, usePreview } from "./preview/Preview";
import { Split } from "./Split";
import type { Ask, Session, SessionState } from "./session";
import { SessionsContext, useSessionStore } from "./sessions/context";
import { link } from "./sessions/link";
import { Waiting } from "./sessions/Waiting";
import { providerName } from "./sessions/words";
import { TwinContext, type TwinHolder } from "./twin/context";
import { noticeText, readOnlyText } from "./words";

// Panels are not closed, so a tab has no button inside it.
const Tab = (props: IDockviewPanelHeaderProps) => <DockviewDefaultTab hideClose {...props} />;
const components = Object.fromEntries(PANELS.map((p) => [p.id, p.view]));

export function Workspace({
  session,
  state,
  ask,
  onBatch,
  onReady,
}: {
  session: Session;
  state: SessionState;
  ask: Ask;
  onBatch: OnBatch;
  onReady: (api: DockviewApi | undefined) => void;
}) {
  const title = useRef<HTMLHeadingElement>(null);
  const opened = state.opened;
  const crew = useCrew(opened?.project.manifest.id, ask, onBatch);
  const sessions = useSessionStore(opened?.project.manifest.id, ask, onBatch);
  useSetAside(session, opened?.project.manifest.id, onBatch);
  const preview = usePreview(opened?.project.manifest.id, ask);
  const agentsOf = (ids: string[]) => {
    const all = (sessions?.getState().sessions ?? []).filter((s) => ids.includes(s.id) && s.provider);
    return [...new Set(all.map((s) => providerName(s.provider)))];
  };
  // Tells screen-reader and keyboard users that the screen changed.
  useEffect(() => title.current?.focus(), []);
  useEffect(() => () => onReady(undefined), [onReady]);
  const dock = useRef<DockviewApi>(undefined);
  const twin = useRef<TwinHolder>({ ask }).current;
  const kept = useRef(new Map<string, unknown>()).current;
  // Closing the project takes this screen away, which ends its twin and the worker.
  useEffect(() => () => twin.dispose?.(), [twin]);
  // A refused close must show why, though the Brief may be behind another tab.
  const seen = useRef(state.refused);
  useEffect(() => {
    if (state.refused > seen.current && dock.current) {
      // Requirements stand inside the Brief's tab.
      show(dock.current, "brief", `panel-${state.refusedBy}`);
    }
    seen.current = state.refused;
  }, [state.refused, state.refusedBy]);
  if (!opened) return null;
  const { access } = opened;
  const copied = state.notices.some((n) => n.notice === "copied");

  return (
    <SessionContext.Provider value={{ session, state }}>
      <WithCad session={session} kept={kept} onFiles={() => dock.current && show(dock.current, "parts")}>
        <div className="flex h-full min-h-0 flex-col overflow-auto">
          <div className="flex min-h-11 flex-wrap items-center gap-x-3 gap-y-1 border-b px-3 py-1">
            <h1 ref={title} tabIndex={-1} className="truncate text-base font-semibold" title={opened.folder}>
              {opened.project.manifest.name}
            </h1>
            {access.mode === "read_only" && <Status tone="locked">Read only</Status>}
            <p role="status" className="text-muted-foreground">
              {state.busy}
            </p>
            <div className="ml-auto flex gap-2">
              <PreviewButton preview={preview} />
              {/* Quieter than closing: it is needed only after a change outside the app. */}
              <Button variant="ghost" size="sm" onClick={() => void session.reload()}>
                Reload
              </Button>
              <Button variant="outline" size="sm" onClick={() => void session.close()}>
                Close project
              </Button>
            </div>
          </div>
          <div aria-live="polite">
            {access.mode === "read_only" && (
              <p className="border-b bg-status-warn-soft px-3 py-2 text-status-warn">{readOnlyText(access.why)}</p>
            )}
          </div>
          {sessions && <Waiting store={sessions} onReview={() => document.getElementById("panel-session")?.focus()} />}
          {sessions && <PreviewWarning preview={preview} store={sessions} />}
          <div className="px-3 empty:hidden">
            <Problem error={state.error} />
            {/* Said here too, because the Brief may be behind another tab. */}
            {(state.brief.problem || state.brief.theirs) && (
              <p role="alert" className="flex flex-wrap items-center gap-2 py-2 text-status-warn">
                The brief is not saved.
                <Button variant="outline" size="sm" onClick={() => dock.current && show(dock.current, "brief")}>
                  Show the Brief
                </Button>
              </p>
            )}
          </div>
          <div aria-live="polite" className="shrink-0">
            {state.notices.length > 0 && (
              // biome-ignore lint/a11y/noNoninteractiveTabindex: a list that scrolls must be reachable by keyboard.
              <ul aria-label="Notices" className="max-h-[min(8rem,20dvh)] overflow-auto border-b" tabIndex={0}>
                {state.notices.map((notice, at) => (
                  <li
                    // biome-ignore lint/suspicious/noArrayIndexKey: notices have no id, and are only added at the end or removed.
                    key={`${notice.notice}-${at}`}
                    className="flex items-center justify-between gap-3 bg-status-info-soft px-3 py-1.5 text-status-info"
                  >
                    <span>{noticeText(notice)}</span>
                    <span className="flex shrink-0 gap-2">
                      {notice.notice === "copied" && copied && (
                        <Button size="sm" onClick={() => void session.makeIndependent()}>
                          Give it its own id
                        </Button>
                      )}
                      {notice.notice === "set_aside" &&
                        at === state.notices.findIndex((n) => n.notice === "set_aside") && (
                          <Aside session={session} state={state} namesOf={agentsOf} />
                        )}
                      <Button size="sm" variant="outline" onClick={() => session.dismiss(at)}>
                        Dismiss
                      </Button>
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
          {/* In a very small window the page scrolls, rather than the panels vanishing. */}
          <div className="isolate min-h-48 flex-1">
            {crew.known && (sessions || !link.runs) ? (
              <TwinContext.Provider value={twin}>
                <CrewContext.Provider value={crew.feed}>
                  <SessionsContext.Provider value={sessions}>
                    <Split
                      chat={
                        <ShowTab.Provider value={(panel) => dock.current && show(dock.current, panel)}>
                          <Chat />
                        </ShowTab.Provider>
                      }
                    >
                      <DockviewReact
                        theme={{ name: "openform", className: "dockview-theme-openform" }}
                        components={components}
                        defaultTabComponent={Tab}
                        disableFloatingGroups
                        onReady={({ api }) => {
                          restore(api);
                          remember(api);
                          dock.current = api;
                          onReady(api);
                        }}
                      />
                    </Split>
                  </SessionsContext.Provider>
                </CrewContext.Provider>
              </TwinContext.Provider>
            ) : (
              <p className="p-3 text-muted-foreground">Opening the panels…</p>
            )}
          </div>
        </div>
      </WithCad>
    </SessionContext.Provider>
  );
}
