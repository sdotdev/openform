import { Button } from "@openform/ui";
import { AppWindow as AppWindowIcon } from "@openform/ui/icons";
import type React from "react";
import { useContext, useEffect, useEffectEvent, useRef, useState, useSyncExternalStore } from "react";
import { useProject } from "../context";
import { OpenApp } from "../preview/Preview";
import { visible } from "../sessions/visible";
import type { TwinStore } from "./store";

/** release: sent on letting go, which makes it a button that is held. keys: that work it too, in lower case. */
export type Control = { label: string; send: string; release?: string; keys?: string[] };

/** The buttons of a project's own page that send text to its board, which is how the examples' apps steer. */
export function controlsOf(page: string): Control[] {
  return [...page.matchAll(/<button\b([^>]*\bdata-send="[^"<>&]+"[^>]*)>([^<>&]+)<\/button>/g)].map(
    ([, tag, label]) => {
      const of = (name: string) => tag?.match(new RegExp(`\\bdata-${name}="([^"<>&]+)"`))?.[1];
      const [release, keys] = [of("release"), of("keys")?.toLowerCase().split(" ")];
      return {
        send: of("send") as string,
        label: (label as string).trim(),
        ...(release && { release }),
        ...(keys && { keys }),
      };
    },
  );
}

/** A key pressed while someone writes is theirs. */
const writing = (target: EventTarget | null) =>
  target instanceof HTMLElement && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName));

/** A product's app inside the simulation: its buttons, sent to the simulated board. The run starts by itself. */
export function AppControls({ store }: { store: TwinStore }) {
  const { session, opened } = useProject();
  const app = useContext(OpenApp);
  const [controls, setControls] = useState<Control[]>([]);
  const id = opened.project.manifest.id;
  // The run that is chosen, which is the one that starts.
  const { simulation, opening, frame } = useSyncExternalStore(store.subscribe, store.getState);
  const [sent, setSent] = useState<string>();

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

  const send = async (text: string) => {
    if (board === undefined) return;
    store.setLive(true);
    if (!store.getState().pace?.running) await store.start({ unsaved: true });
    store.say(board, text);
    setSent(text);
  };
  const held = useRef(new Set<Control>());
  const press = (c: Control) => {
    if (c.release !== undefined) held.current.add(c);
    void send(c.send);
  };
  const letGo = (c: Control) => {
    if (c.release !== undefined && held.current.delete(c)) void send(c.release);
  };
  const key = useEffectEvent((e: KeyboardEvent) => {
    const down = e.type === "keydown";
    if (down && (writing(e.target) || e.ctrlKey || e.metaKey || e.altKey)) return;
    const name = e.key.toLowerCase();
    const control = ready && controls.find((c) => c.keys?.includes(name));
    if (!control) return;
    e.preventDefault();
    if (!down) letGo(control);
    else if (!e.repeat) press(control);
  });
  const letAllGo = useEffectEvent(() => {
    for (const c of held.current) letGo(c);
  });
  useEffect(() => {
    const on = (e: KeyboardEvent) => key(e);
    const away = () => letAllGo();
    window.addEventListener("keydown", on);
    window.addEventListener("keyup", on);
    window.addEventListener("blur", away);
    return () => {
      window.removeEventListener("keydown", on);
      window.removeEventListener("keyup", on);
      window.removeEventListener("blur", away);
    };
  }, []);

  if (!ready) return null;
  // The last whole line that the board wrote, which is how a press is seen to have arrived.
  const heard = frame?.serial.text.split("\n").slice(0, -1).pop()?.trim();
  return (
    <div
      role="toolbar"
      aria-label="The product's app"
      className="absolute bottom-full left-1/2 mb-2 grid w-max min-w-72 max-w-full -translate-x-1/2 gap-2 rounded-2xl bg-card p-3 shadow-lg"
    >
      <div className="flex items-center gap-2">
        <AppWindowIcon aria-hidden className="size-4 text-primary" />
        <span className="font-medium">{visible(opened.project.manifest.name)} app</span>
        <span className="ml-auto max-w-40 truncate text-xs text-muted-foreground">
          {heard ? `Board: ${visible(heard)}` : "Controls the simulation"}
        </span>
      </div>
      <div className="flex flex-wrap justify-center gap-1">
        {controls.map((c) => (
          <Button
            key={c.send}
            variant={sent === c.send ? "default" : "secondary"}
            className="flex-1 rounded-full"
            // A press while the run is opening would be lost.
            disabled={opening}
            title={c.keys && `Keys: ${c.keys.join(", ")}`}
            // A held button is worked by the pointer, or by Space and Enter.
            {...(c.release === undefined
              ? { onClick: () => press(c) }
              : {
                  onPointerDown: (e: React.PointerEvent<HTMLButtonElement>) => {
                    e.currentTarget.setPointerCapture(e.pointerId);
                    press(c);
                  },
                  onLostPointerCapture: () => letGo(c),
                  onKeyDown: (e: React.KeyboardEvent) => !e.repeat && (e.key === " " || e.key === "Enter") && press(c),
                  onKeyUp: () => letGo(c),
                })}
          >
            {c.label}
          </Button>
        ))}
      </div>
      {app && (
        <Button variant="ghost" size="sm" className="justify-self-center rounded-full" onClick={app.open}>
          Open the full app in a window
        </Button>
      )}
    </div>
  );
}
