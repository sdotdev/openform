import { Button } from "@openform/ui";
import { AppWindow as AppWindowIcon } from "@openform/ui/icons";
import { useContext, useEffect, useEffectEvent, useState, useSyncExternalStore } from "react";
import { useProject } from "../context";
import { OpenApp } from "../preview/Preview";
import type { TwinStore } from "./store";

export type Control = { label: string; send: string };

/** The buttons of a project's own page that send text to its board, which is how the examples' apps steer. */
export function controlsOf(page: string): Control[] {
  return [...page.matchAll(/<button\b[^>]*\bdata-send="([^"<>&]+)"[^>]*>([^<>&]+)<\/button>/g)].map(
    ([, send, label]) => ({ send: send as string, label: (label as string).trim() }),
  );
}

/** A product's app inside the simulation: its buttons, sent to the simulated board. The run starts by itself. */
export function AppControls({ store }: { store: TwinStore }) {
  const { session, opened } = useProject();
  const app = useContext(OpenApp);
  const [controls, setControls] = useState<Control[]>([]);
  const id = opened.project.manifest.id;
  // The run that is chosen, which is the one that starts.
  const { simulation, opening } = useSyncExternalStore(store.subscribe, store.getState);

  useEffect(() => {
    let gone = false;
    const read = () =>
      void session
        .ask({ command: "read_file", args: { project_id: id, path: "app/index.html" } })
        .then((reply) => {
          if (gone) return;
          // A project with no app has no controls.
          const page = reply.result === "done" && reply.answer.answer === "project_file" ? reply.answer.value.text : "";
          const next = controlsOf(page ?? "");
          setControls((before) => (JSON.stringify(before) === JSON.stringify(next) ? before : next));
        })
        .catch(() => {});
    read();
    // An agent or the user may change the page at any time, and no event says so.
    const timer = setInterval(() => document.visibilityState === "visible" && read(), 3000);
    return () => {
      gone = true;
      clearInterval(timer);
    };
  }, [session, id]);

  // Once, and only when nothing has run: a run that the user paused stays paused.
  const begin = useEffectEvent(() => {
    const { frame, opening, pace } = store.getState();
    if (frame || opening || pace?.running) return;
    store.setLive(true);
    void store.start({ unsaved: true });
  });
  const board = simulation?.boards[0]?.instance_id;
  const ready = controls.length > 0 && board !== undefined;
  useEffect(() => {
    if (ready) begin();
  }, [ready]);

  if (!ready) return null;
  const send = async (text: string) => {
    store.setLive(true);
    if (!store.getState().pace?.running) await store.start({ unsaved: true });
    store.say(board, text);
  };
  return (
    <div
      role="toolbar"
      aria-label="The product's app"
      className="absolute bottom-full left-1/2 mb-2 flex w-max max-w-full -translate-x-1/2 flex-wrap items-center justify-center gap-1 rounded-2xl bg-card px-2 py-1"
    >
      <span className="px-1 text-xs text-muted-foreground">App</span>
      {controls.map((c) => (
        <Button
          key={c.send}
          variant="secondary"
          size="sm"
          className="rounded-full"
          // A press while the run is opening would be lost.
          disabled={opening}
          onClick={() => void send(c.send)}
        >
          {c.label}
        </Button>
      ))}
      {app && (
        <Button
          variant="ghost"
          size="icon-sm"
          className="rounded-full"
          aria-label="Open the app in its own window"
          title="Open the app in its own window"
          onClick={app.open}
        >
          <AppWindowIcon aria-hidden />
        </Button>
      )}
    </div>
  );
}
