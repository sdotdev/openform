// The preview of a project's own pages: a button where there is something to
// preview, what it is doing, and a warning while an agent works beside it. The
// pages themselves open in a window of their own, which is given nothing.

import type { CommandError, PreviewNow, ProjectId } from "@openform/contracts";
import { Button, Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@openform/ui";
import { createContext, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { encode } from "uqr";
import { Notify } from "../features/shell/Notifications";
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
  /** Projects whose sharing the user ended. It is not turned on for them again by itself. */
  const unshared = useRef(new Set<ProjectId>());

  const send = useCallback(
    async (
      command: "read_preview" | "start_preview" | "stop_preview" | "pick_in_preview" | "share_preview",
      on = false,
    ) => {
      if (!projectId) return;
      let error: CommandError;
      try {
        const reply = await ask(
          command === "pick_in_preview" || command === "share_preview"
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
    /** The dialog, with what it was that failed still in it. */
    explain: () => setShown(true),
    show(open: boolean) {
      setProblem(undefined);
      setUnknown(false);
      setShown(open);
    },
    async start() {
      setProblem(undefined);
      return send("start_preview");
    },
    unshared: unshared.current,
    async stop() {
      setProblem(undefined);
      if (projectId) unshared.current.add(projectId);
      await send("stop_preview");
    },
    async pick(on: boolean) {
      setProblem(undefined);
      setUnknown(false);
      return send("pick_in_preview", on);
    },
    async share(on: boolean) {
      setProblem(undefined);
      if (projectId) unshared.current[on ? "delete" : "add"](projectId);
      return send("share_preview", on);
    },
    async openWindow() {
      if (!projectId) return false;
      setProblem(undefined);
      try {
        await openPreview(projectId);
        return true;
      } catch (why) {
        setProblem(failed(String(why)));
        return false;
      }
    },
  };
}

/** Opens the project's own app on the simulated board. Undefined when it has none. */
export const OpenApp = createContext<
  | {
      open: () => void;
      opening: boolean;
      /** Undefined where the pages cannot be shared with another device. */
      share?: { url: string | undefined; show: () => void; starting: boolean } | undefined;
    }
  | undefined
>(undefined);

export function useOpenApp(preview: Preview, link: ReturnType<typeof useAppLink>) {
  const [wanted, setWanted] = useState<"window" | "share">();
  // From the press until it is there, or it is said why it is not.
  const [busy, setBusy] = useState<"window" | "share">();
  const state = preview.now?.state.state;
  const latest = useRef({ preview, link });
  latest.current = { preview, link };
  /** Sharing that nobody asked for says nothing when it cannot be done. */
  const quiet = useRef(false);
  // Asked to share, and the server has yet to say whether it does.
  const [asked, setAsked] = useState(false);
  const shared = preview.now?.share?.share;
  useEffect(() => {
    // A preview that failed ends the wish.
    if (!wanted || state === "starting") return;
    setWanted(undefined);
    const { preview, link } = latest.current;
    const done = async () => {
      let ok = false;
      if (state === "on" && wanted === "window") {
        link.fresh();
        ok = await preview.openWindow();
        setBusy(undefined);
      } else if (state === "on") {
        // The other device's buttons need a board to press.
        if (!link.to) link.connect({ kind: "simulation" });
        ok = (await preview.share(true)) !== undefined;
        if (ok) setAsked(true);
        else setBusy(undefined);
      } else setBusy(undefined);
      // The preview's dialog is where the reason is written.
      if (!ok && !(wanted === "share" && quiet.current)) preview.explain();
    };
    void done();
  }, [wanted, state]);
  useEffect(() => {
    if (!asked || (!shared && state === "on")) return;
    setAsked(false);
    setBusy(undefined);
    if (shared !== "on" && !quiet.current) latest.current.preview.explain();
  }, [asked, shared, state]);
  const available = preview.now?.available === true;
  const canShare = preview.now?.can_share === true;
  const url = preview.now?.share?.share === "on" ? preview.now.share.url : undefined;
  const go = useCallback(async (what: "window" | "share") => {
    setBusy(what);
    if (latest.current.preview.now?.state.state !== "on") await latest.current.preview.start();
    setWanted(what);
  }, []);
  // The code for a phone is there without being asked for, once each time a project comes to the front.
  const id = preview.now?.project_id;
  const front = useRef<ProjectId>(undefined);
  useEffect(() => {
    if (!id || !available || !canShare || front.current === id) return;
    front.current = id;
    const { preview } = latest.current;
    if (preview.now?.share?.share === "on" || preview.unshared.has(id)) return;
    quiet.current = true;
    void go("share");
  }, [id, available, canShare, go]);
  return useMemo(() => {
    if (!available) return undefined;
    return {
      open: () => void go("window"),
      opening: busy === "window",
      share: canShare
        ? {
            url,
            show: () => latest.current.preview.show(true),
            starting: busy === "share",
          }
        : undefined,
    };
  }, [available, busy, canShare, url, go]);
}

const says = {
  off: "Not running.",
  starting: "Starting…",
  on: "Running.",
  stopping: "Stopping…",
};

export function PreviewButton({ preview, link }: { preview: Preview; link: ReturnType<typeof useAppLink> }) {
  const { now, shown, problem, unknown } = preview;
  // One that runs can always be stopped, also when Vite has gone from the project since.
  if (!now || (!now.available && now.state.state === "off")) return null;
  const { state } = now;
  const start = () => preview.start();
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
        <DialogContent
          className={`max-h-[90dvh] overflow-y-auto ${state.state === "on" ? "sm:max-w-2xl" : "sm:max-w-md"}`}
        >
          <DialogHeader>
            <DialogTitle>Preview</DialogTitle>
            <DialogDescription>
              The project's own pages.{now.can_share ? "" : " With Vite, their code runs on your computer."}
            </DialogDescription>
          </DialogHeader>
          <div className={state.state === "on" ? "grid items-start gap-4 sm:grid-cols-2" : "grid gap-4"}>
            <div className="grid min-w-0 gap-3">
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
                  openform cannot tell which file that comes from. It can for elements that the project's React code
                  draws.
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
            </div>
            {state.state === "on" && <Share preview={preview} link={link} url={state.url} />}
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}

/** The pages on another device of the network, and in a browser of this computer. */
function Share({ preview, link, url }: { preview: Preview; link: ReturnType<typeof useAppLink>; url: string }) {
  const share = preview.now?.share;
  const on = () => {
    // The other device's buttons need a board to press.
    if (!link.to) link.connect({ kind: "simulation" });
    void preview.share(true);
  };
  return (
    <section aria-label="Use on another device" className="grid min-w-0 gap-2 rounded-2xl bg-muted/50 p-3">
      <h3 className="font-medium">Use on another device</h3>
      {!preview.now?.can_share ? (
        <p className="text-xs text-muted-foreground">
          Other devices can use plain app pages only, not a project that uses Vite.
        </p>
      ) : share?.share === "on" ? (
        <>
          <QrCode text={share.url} className="size-44 justify-self-center" />
          <p className="select-all break-all text-center text-xs">{share.url}</p>
          <p className="text-xs text-muted-foreground">
            Anyone with this link can press the app's buttons, also on a real board. It is not encrypted, so use a
            network you trust.
          </p>
          <Button size="sm" variant="outline" className="justify-self-start" onClick={() => void preview.share(false)}>
            Stop sharing
          </Button>
        </>
      ) : (
        <>
          {share?.share === "no_network" && (
            <p role="alert">This computer is not on a local network. Join one, then try again.</p>
          )}
          <Button size="sm" variant="outline" className="justify-self-start" onClick={on}>
            Show a QR code
          </Button>
        </>
      )}
      <p className="text-xs text-muted-foreground">
        This computer: <span className="select-all break-all">{url}</span>
      </p>
    </section>
  );
}

export function QrCode({ text, className }: { text: string; className: string }) {
  const { data, size } = encode(text, { border: 2 });
  const dark = data.flatMap((row, y) => row.map((on, x) => (on ? `M${x} ${y}h1v1h-1z` : ""))).join("");
  return (
    // Black on white in both themes, as cameras read it.
    <svg
      role="img"
      aria-label="QR code of the link below"
      viewBox={`0 0 ${size} ${size}`}
      shapeRendering="crispEdges"
      className={`rounded-md bg-white text-black ${className}`}
    >
      <path d={dark} fill="currentColor" />
    </svg>
  );
}

/** Joins the page's serial port to a board, and shows what the two said. */
function AppLink({ link }: { link: ReturnType<typeof useAppLink> }) {
  const { to, lines, problem, ports, baud } = link;
  return (
    <section aria-label="Connect the app to the board" className="grid gap-2 border-t pt-2">
      <h3 className="font-medium">Connect the app to the board</h3>
      <p className="text-xs text-muted-foreground">
        For pages that use Web Serial. Text only.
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
          className="max-h-24 overflow-auto rounded-md bg-muted p-2"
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
    <Notify>
      {runs && working && (
        <p
          data-notice="warn"
          className="flex flex-wrap items-center gap-2 border-b bg-status-warn-soft px-3 py-1.5 text-status-warn"
        >
          {of && `In ${visible(of)}: `}An agent is working while the preview runs. What it changes can run on your
          computer with your rights.
          <Button size="sm" variant="outline" onClick={() => void preview.stop()}>
            Stop the preview
          </Button>
        </p>
      )}
    </Notify>
  );
}
