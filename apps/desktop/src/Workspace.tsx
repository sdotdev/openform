import { Button, Status } from "@openform/ui";
import { type DockviewApi, DockviewDefaultTab, DockviewReact, type IDockviewPanelHeaderProps } from "dockview-react";
import { useEffect, useRef } from "react";
import { SessionContext } from "./context";
import { CrewContext, useCrew } from "./crew";
import { remember, restore } from "./dock";
import { Problem } from "./Problem";
import { PANELS } from "./panels";
import type { Ask, Session, SessionState } from "./session";
import { noticeText, readOnlyText } from "./words";

// Panels are not closed, so a tab has no button inside it.
const Tab = (props: IDockviewPanelHeaderProps) => <DockviewDefaultTab hideClose {...props} />;
const components = Object.fromEntries(PANELS.map((p) => [p.id, p.view]));

export function Workspace({
  session,
  state,
  ask,
  onReady,
}: {
  session: Session;
  state: SessionState;
  ask: Ask;
  onReady: (api: DockviewApi | undefined) => void;
}) {
  const title = useRef<HTMLHeadingElement>(null);
  const opened = state.opened;
  const crew = useCrew(opened?.project.manifest.id, ask);
  // Tells screen-reader and keyboard users that the screen changed.
  useEffect(() => title.current?.focus(), []);
  useEffect(() => () => onReady(undefined), [onReady]);
  if (!opened) return null;
  const { access } = opened;
  const copied = state.notices.some((n) => n.notice === "copied");
  const unsaved = state.brief.text !== state.brief.saved && access.mode === "read_write";

  return (
    <SessionContext.Provider value={{ session, state }}>
      <div className="flex h-full min-h-0 flex-col">
        <div className="flex min-h-11 flex-wrap items-center gap-x-3 gap-y-1 border-b px-3 py-1">
          <h1 ref={title} tabIndex={-1} className="truncate text-base font-semibold" title={opened.folder}>
            {opened.project.manifest.name}
          </h1>
          {access.mode === "read_only" && <Status tone="warn">Read only</Status>}
          <p role="status" className="text-muted-foreground">
            {state.busy}
          </p>
          <div className="ml-auto flex gap-2">
            <Button variant="outline" size="sm" onClick={() => void session.reload()}>
              Reload
            </Button>
            <Button variant="outline" size="sm" onClick={() => void session.close()}>
              Close project
            </Button>
          </div>
        </div>
        {access.mode === "read_only" && (
          <p className="border-b bg-status-warn-soft px-3 py-2 text-status-warn">{readOnlyText(access.why)}</p>
        )}
        <div className="px-3 empty:hidden">
          <Problem error={state.error} />
          {unsaved && state.brief.problem && (
            <Button variant="outline" size="sm" className="my-2" onClick={() => session.discard()}>
              Discard the unsaved text
            </Button>
          )}
        </div>
        {state.notices.length > 0 && (
          // biome-ignore lint/a11y/noNoninteractiveTabindex: a list that scrolls must be reachable by keyboard.
          <ul aria-label="Notices" className="max-h-32 overflow-auto border-b" tabIndex={0}>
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
                  <Button size="sm" variant="outline" onClick={() => session.dismiss(at)}>
                    Dismiss
                  </Button>
                </span>
              </li>
            ))}
          </ul>
        )}
        <div className="min-h-0 flex-1">
          {crew.known ? (
            <CrewContext.Provider value={crew.feed}>
              <DockviewReact
                theme={{ name: "openform", className: "dockview-theme-openform" }}
                components={components}
                defaultTabComponent={Tab}
                disableFloatingGroups
                onReady={({ api }) => {
                  restore(api, crew.feed !== undefined);
                  remember(api);
                  onReady(api);
                }}
              />
            </CrewContext.Provider>
          ) : (
            <p className="p-3 text-muted-foreground">Opening the panels…</p>
          )}
        </div>
      </div>
    </SessionContext.Provider>
  );
}
