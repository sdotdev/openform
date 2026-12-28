// The window of one view: the project as it is, to look at beside the chat.
// Nothing here can be changed or allowed. The shell lets it read, and no more.
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { CadContext, useCadHolder } from "../../cad/context";
import { SessionContext } from "../../context";
import { CrewContext, useCrew } from "../../crew";
import type { DraftStore } from "../../drafts";
import { useFollow } from "../../follow";
import { KeptContext } from "../../kept";
import { Problem } from "../../Problem";
import { PANELS } from "../../panels";
import { Session } from "../../session";
import { onBatch, send } from "../../transport";
import { TwinContext, type TwinHolder } from "../../twin/context";
import { Views, ViewsContext } from "./views";

/** It types nothing, and must not touch what the main window keeps. */
const noDrafts: DraftStore = { read: () => ({ kept: [] }), write: () => {} };

export function ViewWindow({ view }: { view: string }) {
  const [session] = useState(() => new Session(send, noDrafts));
  const state = useSyncExternalStore(session.subscribe, session.getState);
  const { opened } = state;
  const id = opened?.project.manifest.id;
  // The shell answers with the project that this window was opened for, whatever is named.
  useEffect(() => void session.open(""), [session]);
  useFollow(session, id, onBatch, true);
  const crew = useCrew(id, send, onBatch);
  const [views] = useState(() => new Views());
  const twin = useRef<TwinHolder>({ ask: send }).current;
  const kept = useRef(new Map<string, unknown>()).current;
  useEffect(() => () => twin.dispose?.(), [twin]);
  const cad = useCadHolder(session);
  const panel = PANELS.find((p) => p.id === view);
  const View = panel?.view;

  if (!opened || !View || !crew.known) {
    return (
      <main className="p-3 text-muted-foreground">
        <Problem error={state.error} />
        {!state.error && <p>Opening the view…</p>}
      </main>
    );
  }
  return (
    <SessionContext.Provider value={{ session, state }}>
      {/* Without the place to drop files: nothing can be added from here. */}
      <KeptContext.Provider value={kept}>
        <CadContext.Provider value={cad}>
          <TwinContext.Provider value={twin}>
            <CrewContext.Provider value={crew.feed}>
              <ViewsContext.Provider value={views}>
                <main className="flex h-full min-h-0 flex-col">
                  <p className="shrink-0 border-b px-3 py-1.5 text-muted-foreground">
                    View only. Make changes in the main window.
                  </p>
                  <div className={`flex min-h-0 flex-1 flex-col ${view === "view3d" ? "paper" : ""}`}>
                    <View />
                  </div>
                </main>
              </ViewsContext.Provider>
            </CrewContext.Provider>
          </TwinContext.Provider>
        </CadContext.Provider>
      </KeptContext.Provider>
    </SessionContext.Provider>
  );
}
