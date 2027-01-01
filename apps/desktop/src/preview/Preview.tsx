// The preview of a project's own pages: a button where there is something to
// preview, what it is doing, and a warning while an agent works beside it. The
// pages themselves open in a window of their own, which is given nothing.

import type { CommandError, PreviewNow, ProjectId } from "@openform/contracts";
import { Button, Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@openform/ui";
import { createContext, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Problem } from "../Problem";
import { say } from "../said";
import type { Ask } from "../session";
import { useSessions } from "../sessions/context";
import type { SessionStore } from "../sessions/store";
import { visible } from "../sessions/visible";
import { openPreview } from "../transport";
import type { useAppLink } from "./link";

const failed = (message: string): CommandError => ({ code: "internal", message, next_step: "", conflicts: [] });

export type Preview = ReturnType<typeof usePreview>;

/**
 * What the core says of the preview, asked again and again, because it sends no event of it.
 * `showChat` brings the chat back when a view fills the window. `inFront` is whether the
 * project is the one on screen.
 */
export function usePreview(projectId: ProjectId | undefined, ask: Ask, showChat: () => void, inFront: boolean) {
  const [now, setNow] = useState<PreviewNow>();
  const [problem, setProblem] = useState<CommandError>();
  const [shown, setShown] = useState(false);
  const [unknown, setUnknown] = useState(false);

  const send = useCallback(
    async (command: "read_preview" | "start_preview" | "stop_preview" | "pick_in_preview", on = false) => {
      if (!projectId) return;
      let error: CommandError;
      try {
        const reply = await ask(
          command === "pick_in_preview"
            ? { command, args: { project_id: projectId, on } }
            : { command, args: { project_id: projectId } },
        );
        if (reply.result === "done" && reply.answer.answer === "preview") {
          setNow(reply.answer.value);
          return reply.answer.value;
        }
        error = reply.result === "failed" ? reply.error : failed("openform answered with something else.");
      } catch (why) {
        error = failed(String(why));
      }
      // A question nobody asked must not put an error on the screen.
      if (command !== "read_preview") setProblem(error);
    },
    [projectId, ask],
  );

  // Often while something goes on or is looked at, and now and then otherwise,
  // to see when a project comes to have something to preview.
  // A click in the preview is waited for more often still.
  const every = now?.picking ? 300 : shown || (now && now.state.state !== "off") ? 1000 : 5000;
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    let gone = false;
    // The next is asked only after an answer, so questions never pile up behind a
    // folder that is slow.
    const look = async () => {
      await send("read_preview");
      if (!gone) timer = setTimeout(look, every);
    };
    void look();
    return () => {
      gone = true;
      clearTimeout(timer);
    };
  }, [send, every]);

  // What was clicked goes into the chat's box, once, for the user to finish and send.
  // The box is that of the project on screen, so a click in the preview of another
  // stays with the core until the user is back in its project.
  const picked = now && now.project_id === projectId ? now.picked : undefined;
  const taken = useRef(false);
  useEffect(() => {
    if (!picked) {
      taken.current = false;
      return;
    }
    if (!inFront || taken.current) return;
    taken.current = true;
    if (picked.found === "unknown") {
      setShown(true);
      setUnknown(true);
    } else {
      showChat();
      say(`In \`${visible(picked.file)}\`, line ${picked.line}: `);
    }
    void send("pick_in_preview");
  }, [picked, send, showChat, inFront]);

  return {
    now: now && now.project_id === projectId ? now : undefined,
    problem,
    shown,
    unknown,
    showChat,
    show(open: boolean) {
      setProblem(undefined);
      setUnknown(false);
      setShown(open);
    },
    async start() {
      setProblem(undefined);
      return send("start_preview");
    },
    async stop() {
      setProblem(undefined);
      await send("stop_preview");
    },
    async pick(on: boolean) {
      setProblem(undefined);
      setUnknown(false);
      return send("pick_in_preview", on);
    },
    async openWindow() {
      if (!projectId) return;
      setProblem(undefined);
      try {
        await openPreview(projectId);
      } catch (why) {
        setProblem(failed(String(why)));
      }
    },
  };
}

/** Opens the project's own app on the simulated board. Undefined when it has none. */
export const OpenApp = createContext<{ open: () => void } | undefined>(undefined);

/** Starts the preview, and brings the chat forward when openform has to ask about it first. */
async function startAsking(preview: Preview) {
  const then = await preview.start();
  if (then?.state.state !== "asking") return then;
  // The question is in the chat, and its Deny takes the focus.
  preview.show(false);
  preview.showChat();
  setTimeout(() => document.getElementById("panel-session")?.focus());
  return then;
}

export function useOpenApp(preview: Preview, link: ReturnType<typeof useAppLink>) {
  const [wanted, setWanted] = useState(false);
  const state = preview.now?.state.state;
  const latest = useRef({ preview, link });
  latest.current = { preview, link };
  useEffect(() => {
    // A no to the question, or a preview that failed, ends the wish.
    if (!wanted || state === "asking" || state === "starting") return;
    setWanted(false);
    if (state !== "on") return;
    latest.current.link.connect({ kind: "simulation" });
    void latest.current.preview.openWindow();
  }, [wanted, state]);
  const available = preview.now?.available === true;
  return useMemo(() => {
    if (!available) return undefined;
    const open = async () => {
      if (latest.current.preview.now?.state.state !== "on") await startAsking(latest.current.preview);
      setWanted(true);
    };
    return { open: () => void open() };
  }, [available]);
}

const says = {
  off: "Not running.",
  asking: "openform is asking you first. Answer the question in the chat.",
  starting: "Starting…",
  on: "Running, on this computer only.",
  stopping: "Stopping…",
};

export function PreviewButton({ preview, link }: { preview: Preview; link: ReturnType<typeof useAppLink> }) {
  const { now, shown, problem, unknown } = preview;
  // One that runs can always be stopped, also when Vite has gone from the project since.
  if (!now || (!now.available && now.state.state === "off")) return null;
  const { state } = now;
  const start = () => startAsking(preview);
  const point = async () => {
    const then = await preview.pick(true);
    if (!then?.picking) return;
    preview.show(false);
    await preview.openWindow();
  };
  return (
    <>
      <Button variant="outline" size="sm" onClick={() => preview.show(true)}>
        Preview
      </Button>
      <Dialog open={shown} onOpenChange={preview.show}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Preview</DialogTitle>
            <DialogDescription>
              The project's own pages, on this computer only. A project that uses Vite has its code run on your
              computer.
            </DialogDescription>
          </DialogHeader>
          <p role="status">{says[state.state]}</p>
          {state.state === "off" && state.why && <p className="break-words">{visible(state.why)}</p>}
          {state.state === "off" && state.project_said && (
            <figure>
              <figcaption className="text-muted-foreground">The project's own code said:</figcaption>
              <blockquote className="rounded-md bg-muted p-2 font-mono text-xs break-all">
                {visible(state.project_said)}
              </blockquote>
            </figure>
          )}
          <Problem error={problem} />
          {state.state === "on" && now.picking && (
            <p>Click what you want to change in the preview's window. Escape there cancels.</p>
          )}
          {state.state === "on" && unknown && (
            <p role="alert">
              openform cannot tell which file that comes from. It can for elements that the project's React code draws.
            </p>
          )}
          {state.state === "on" && <AppLink link={link} />}
          <div className="flex flex-wrap gap-2">
            {state.state === "off" || state.state === "stopping" ? (
              <Button disabled={state.state === "stopping"} onClick={() => void start()}>
                Start the preview
              </Button>
            ) : (
              <>
                {state.state === "on" &&
                  (now.picking ? (
                    <Button variant="outline" onClick={() => void preview.pick(false)}>
                      Cancel pointing
                    </Button>
                  ) : (
                    <Button onClick={() => void point()}>Point at what to change</Button>
                  ))}
                {state.state === "on" && (
                  <Button variant="outline" onClick={() => void preview.openWindow()}>
                    Open its window
                  </Button>
                )}
                <Button variant="outline" onClick={() => void preview.stop()}>
                  Stop the preview
                </Button>
              </>
            )}
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}

/** Joins the page's serial port to a board, and shows what the two said. */
function AppLink({ link }: { link: ReturnType<typeof useAppLink> }) {
  const { to, lines, problem, ports, baud } = link;
  return (
    <section aria-label="Connect the app to the board" className="grid gap-2 border-t pt-2">
      <h3 className="font-medium">Connect the app to the board</h3>
      <p className="text-xs text-muted-foreground">
        For a page that uses the browser's Web Serial: openform stands in for it, as text only, in the preview's window.
        {to?.kind === "simulation" && " The simulation does not check the speed."}
      </p>
      <div className="flex flex-wrap gap-2">
        {to ? (
          <Button size="sm" variant="outline" onClick={() => link.connect(undefined)}>
            Disconnect
          </Button>
        ) : (
          <>
            <Button size="sm" variant="outline" onClick={() => link.connect({ kind: "simulation" })}>
              Simulated board
            </Button>
            <Button size="sm" variant="outline" onClick={() => void link.findBoards()}>
              Find a real board
            </Button>
            {ports?.map((port) => (
              <Button
                key={port.name}
                size="sm"
                variant="outline"
                onClick={() => link.connect({ kind: "board", port: port.name })}
              >
                Connect {visible(port.name)}
              </Button>
            ))}
          </>
        )}
      </div>
      {!to && ports?.length === 0 && <p className="text-muted-foreground">No board found. Connect it by USB.</p>}
      {to && (
        <p role="status">
          Connected to {to.kind === "simulation" ? "the simulated board" : `${visible(to.port)} at ${baud ?? "…"}`}.
        </p>
      )}
      <Problem error={problem ? failed(problem) : undefined} />
      {(to || lines.length > 0) && (
        <section
          aria-label="What was said"
          className="max-h-40 overflow-auto rounded-md bg-muted p-2"
          // biome-ignore lint/a11y/noNoninteractiveTabindex: text that scrolls must be reachable by keyboard.
          tabIndex={0}
        >
          {lines.length === 0 && <p className="text-xs text-muted-foreground">Nothing yet.</p>}
          {lines.map((line, at) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: the lines have no names of their own.
            <pre key={at} className="whitespace-pre-wrap break-all font-mono text-xs">
              {line.from === "app" ? "app → " : "board → "}
              {visible(line.text.replaceAll("\r", "").replace(/\n$/, ""))}
            </pre>
          ))}
        </section>
      )}
    </section>
  );
}

/** Said for as long as an agent works while the preview runs what it changes. */
export function PreviewWarning({
  preview,
  store,
  of,
}: {
  preview: Preview;
  store: SessionStore;
  /** The project's name, when it is not the one on screen. */
  of?: string;
}) {
  const working = useSessions(store).sessions.some((s) => {
    const turn = s.turns.at(-1);
    return turn !== undefined && turn.ended === undefined;
  });
  const state = preview.now?.state.state;
  const runs = state === "starting" || state === "on";
  return (
    <div aria-live="polite">
      {runs && working && (
        <p className="flex flex-wrap items-center gap-2 border-b bg-status-warn-soft px-3 py-1.5 text-status-warn">
          {of && `In ${visible(of)}: `}An agent is working while the preview runs. What it changes can run on your
          computer with your rights.
          <Button size="sm" variant="outline" onClick={() => void preview.stop()}>
            Stop the preview
          </Button>
        </p>
      )}
    </div>
  );
}
