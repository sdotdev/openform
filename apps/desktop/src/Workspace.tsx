import { Button } from "@openform/ui";
import { useCallback, useEffect, useRef, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { Aside, useSetAside } from "./aside/Aside";
import { Chat } from "./Chat";
import { useCadHolder } from "./cad/context";
import { WithCad } from "./cad/WithCad";
import { recheck } from "./checks/serve";
import { SessionContext } from "./context";
import { CrewContext, type OnBatch, useCrew } from "./crew";
import { hasParts, onDue, takeParts } from "./due";
import { Notify } from "./features/shell/Notifications";
import { ProductViews } from "./features/shell/ProductViews";
import { ProjectTab } from "./features/shell/ProjectTab";
import { type ViewId, Views, ViewsContext } from "./features/shell/views";
import { useFollow } from "./follow";
import { ShowTab } from "./guide/context";
import { useTurnChanges } from "./guide/TurnChanges";
import { takeAnswer } from "./guide/take";
import { Problem } from "./Problem";
import { preloadable, preloadWhenIdle } from "./preloadable";
import { useAppLink } from "./preview/link";
import { OpenApp, PreviewButton, PreviewWarning, useOpenApp, usePreview } from "./preview/Preview";
import { Split } from "./Split";
import type { Ask, Session, SessionState } from "./session";
import { SessionsContext, useAsks, useSessionStore } from "./sessions/context";
import { link } from "./sessions/link";
import { Waiting } from "./sessions/Waiting";
import { providerName } from "./sessions/words";
import { cameras } from "./twin/camera";
import { TwinContext, type TwinHolder } from "./twin/context";
import { twinStoreOf } from "./twin/use-twin";
import { asidesText, noticeText, readOnlyText } from "./words";

const CameraFeed = preloadable(async () => (await import("./twin/CameraFeed")).CameraFeed);

export function Workspace({
  session,
  state,
  ask,
  onBatch,
  onReady,
  onShow,
  shown,
  header,
  above,
}: {
  /** Whether it is on screen. If not, only its tab is, and its agents go on. */
  shown: boolean;
  onShow: () => void;
  /** Where in the header the project's tab goes. */
  header: HTMLElement | null;
  /** Where a warning goes while the project is not on screen. */
  above: HTMLElement | null;
  session: Session;
  state: SessionState;
  ask: Ask;
  onBatch: OnBatch;
  onReady: (views: Views | undefined) => void;
}) {
  const title = useRef<HTMLHeadingElement>(null);
  const opened = state.opened;
  const crew = useCrew(opened?.project.manifest.id, ask, onBatch);
  useFollow(session, opened?.project.manifest.id, onBatch);
  const sessions = useSessionStore(opened?.project.manifest.id, ask, onBatch);
  useEffect(() => {
    if (sessions) sessions.project = () => session.getState().opened?.project;
  }, [sessions, session]);
  const cad = useCadHolder(session);
  // What an answer made goes into the project as the answer ends.
  useTurnChanges(session, opened?.project.manifest.id, onBatch, async (turn) => {
    if (!sessions) return;
    const parts = () => session.getState().opened?.project.parts.length ?? 0;
    const empty = parts() === 0;
    await takeAnswer(
      session,
      sessions,
      () => cad.get(),
      turn,
      (project) => recheck(ask, project),
    );
    // The first parts are shown as they arrive.
    if (empty && parts() > 0) views.current?.show("view3d");
  });
  useSetAside(session, opened?.project.manifest.id, onBatch);
  const agentsOf = (ids: string[]) => {
    const all = (sessions?.getState().sessions ?? []).filter((s) => ids.includes(s.id) && s.provider);
    return [...new Set(all.map((s) => providerName(s.provider)))];
  };
  // Tells screen-reader and keyboard users that the screen changed.
  // The tab is put in the header a moment after this screen, so it takes the
  // keyboard when it arrives.
  const arrived = useCallback((heading: HTMLHeadingElement | null) => {
    // The chat's box may have the keyboard already: the project opens ready to type.
    if (heading && !title.current && document.activeElement?.id !== "prompt") heading.focus();
    title.current = heading;
  }, []);
  const views = useRef<Views>(undefined);
  views.current ??= new Views();
  const show = views.current.show;
  const showChat = useCallback(() => views.current?.fill(false), []);
  const preview = usePreview(opened?.project.manifest.id, ask, showChat, shown);
  const byAgent = views.current.shown;
  const full = useSyncExternalStore(views.current.subscribe, views.current.full);
  useEffect(() => {
    if (!sessions) return;
    // In a project behind it waits for the user, as when they are busy.
    sessions.onShow = shown ? byAgent.ask : byAgent.hold;
    sessions.onNewRequest = byAgent.end;
    return () => {
      sessions.onShow = undefined;
      sessions.onNewRequest = undefined;
    };
  }, [sessions, shown, byAgent]);
  useEffect(() => {
    if (!shown) return;
    onReady(views.current);
    return () => onReady(undefined);
  }, [shown, onReady]);
  // The other views are fetched ahead, so that opening one shows it at once.
  useEffect(() => {
    if (!shown) return;
    return preloadWhenIdle();
  }, [shown]);
  const twin = useRef<TwinHolder>({ ask }).current;
  const kept = useRef(new Map<string, unknown>()).current;
  const appLink = useAppLink(
    opened?.project.manifest.id,
    opened?.project,
    ask,
    () => twinStoreOf(twin, () => session.getState().opened),
    !preview.now || preview.now.state.state === "off" || preview.now.state.state === "stopping",
  );
  const openApp = useOpenApp(preview, appLink);
  const openedId = opened?.project.manifest.id;
  // They can be put there after this screen is, so it listens for them.
  const partsWait = useSyncExternalStore(onDue, () => openedId !== undefined && hasParts(openedId));
  useEffect(() => {
    const files = shown && partsWait && openedId ? takeParts(openedId) : undefined;
    if (files) void cad.get().then((made) => made?.open(files));
  }, [shown, partsWait, openedId, cad]);
  // Closing the project takes this screen away, which ends its twin and the worker.
  useEffect(() => () => twin.dispose?.(), [twin]);
  // A refused close must show why, though the Brief may be behind another tab.
  const seen = useRef(state.refused);
  useEffect(() => {
    if (state.refused > seen.current) {
      // Requirements stand inside the Brief's tab.
      show("brief", `panel-${state.refusedBy}`);
    }
    seen.current = state.refused;
  }, [state.refused, state.refusedBy, show]);
  const asks = useAsks(sessions);
  if (!opened) return null;
  const { access } = opened;
  const copied = state.notices.some((n) => n.notice === "copied");
  const asides = state.notices.filter((n) => n.notice === "set_aside");
  const firstAside = state.notices.findIndex((n) => n.notice === "set_aside");

  return (
    <SessionContext.Provider value={{ session, state }}>
      <OpenApp value={openApp}>
        {header &&
          createPortal(
            <ProjectTab
              name={opened.project.manifest.name}
              folder={opened.folder}
              readOnly={access.mode === "read_only"}
              busy={state.busy}
              shown={shown}
              asks={asks}
              titleRef={arrived}
              onShow={onShow}
              onClose={async () => {
                // What keeps it open is said on its own screen.
                if (!(await session.close())) onShow();
              }}
            >
              <PreviewButton preview={preview} link={appLink} />
            </ProjectTab>,
            header,
          )}
        {!shown &&
          above &&
          sessions &&
          createPortal(<PreviewWarning preview={preview} store={sessions} of={opened.project.manifest.name} />, above)}
        <WithCad cad={cad} kept={kept} shown={shown} onFiles={() => show("parts")}>
          <div className="flex h-full min-h-0 flex-col overflow-auto">
            {shown && (
              <Notify>
                {access.mode === "read_only" && (
                  <p data-notice="warn" className="border-b bg-status-warn-soft px-3 py-2 text-status-warn">
                    {readOnlyText(access.why)}
                  </p>
                )}
              </Notify>
            )}
            {shown && sessions && (
              <Waiting store={sessions} folder={opened.folder} onReview={() => views.current?.chat()} />
            )}
            {shown && sessions && <PreviewWarning preview={preview} store={sessions} />}
            <div className="px-3 empty:hidden">
              <Problem error={state.error} />
              {/* Said here too, because the Brief may be behind another tab. */}
              {(state.brief.problem || state.brief.theirs) && (
                <p role="alert" className="flex flex-wrap items-center gap-2 py-2 text-status-warn">
                  The brief is not saved.
                  <Button variant="outline" size="sm" onClick={() => show("brief")}>
                    Show the Brief
                  </Button>
                </p>
              )}
            </div>
            {shown && (
              <Notify>
                {state.notices.length > 0 && (
                  <ul aria-label="Notices" className="flex flex-col gap-1">
                    {state.notices.map((notice, at) =>
                      // Each save tells its own, and a column of them pushes the project off the screen.
                      notice.notice === "set_aside" && at !== firstAside ? null : (
                        <li
                          // biome-ignore lint/suspicious/noArrayIndexKey: notices have no id, and are only added at the end or removed.
                          key={`${notice.notice}-${at}`}
                          data-notice
                          className="flex flex-wrap items-center justify-between gap-2 rounded-md bg-status-info-soft px-3 py-1.5 text-status-info"
                        >
                          <span>
                            {notice.notice === "set_aside" && asides.length > 1
                              ? asidesText(asides)
                              : noticeText(notice)}
                          </span>
                          <span className="flex shrink-0 gap-2">
                            {notice.notice === "copied" && copied && (
                              <Button size="sm" onClick={() => void session.makeIndependent()}>
                                Give it its own id
                              </Button>
                            )}
                            {notice.notice === "set_aside" && (
                              <Aside session={session} state={state} namesOf={agentsOf} />
                            )}
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() =>
                                notice.notice === "set_aside" ? session.forget("set_aside") : session.dismiss(at)
                              }
                            >
                              Dismiss
                            </Button>
                          </span>
                        </li>
                      ),
                    )}
                  </ul>
                )}
              </Notify>
            )}
            {/* In a very small window the page scrolls, rather than the panels vanishing. */}
            <div className="isolate min-h-48 flex-1">
              {crew.known && (sessions || !link.runs) ? (
                <TwinContext.Provider value={twin}>
                  {/* Out of the panels, so that the app has its pictures while the model is not on screen. */}
                  {opened && cameras(opened.project).length > 0 && <CameraFeed />}
                  <CrewContext.Provider value={crew.feed}>
                    <SessionsContext.Provider value={sessions}>
                      <Split
                        full={full}
                        chat={
                          <ViewsContext.Provider value={views.current}>
                            <ShowTab.Provider value={(panel, part) => views.current?.show(panel as ViewId, part)}>
                              <Chat />
                            </ShowTab.Provider>
                          </ViewsContext.Provider>
                        }
                      >
                        <ViewsContext.Provider value={views.current}>
                          <ProductViews views={views.current} />
                        </ViewsContext.Provider>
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
      </OpenApp>
    </SessionContext.Provider>
  );
}
