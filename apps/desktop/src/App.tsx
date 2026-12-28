import type { About } from "@openform/contracts";
import { lazy, Suspense, useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { OpenConnections } from "./connections/open";
import { Waiting } from "./connections/Waiting";
import type { OnBatch } from "./crew";
import { link as engines } from "./engines/manager";
import { FirstRun } from "./features/connect/FirstRun";
import { type Part, SettingsPage } from "./features/settings/SettingsPage";
import { Header } from "./features/shell/Header";
import { focusWhenDrawn, type Views } from "./features/shell/views";
import { Palette } from "./Palette";
import { noteRecent } from "./recent";
import type { Ask, Session } from "./session";
import { statusOf } from "./status";
import { type PickFolder, Welcome } from "./Welcome";

// The panel system is large, so it loads when a project is first opened.
const Workspace = lazy(async () => ({ default: (await import("./Workspace")).Workspace }));

const Downloads = lazy(() => import("./engines/Downloads"));

/** On the start screens, Home and New project lead to where a project is started. */
function toStartBox() {
  const box = document.getElementById("idea");
  if (box) box.focus();
  // On the first screen the box is one press further on.
  else document.getElementById("look-around")?.click();
}

export function App({
  session,
  ask,
  onBatch,
  pickFolder,
  projectsFolder,
}: {
  session: Session;
  ask: Ask;
  onBatch: OnBatch;
  pickFolder: PickFolder;
  projectsFolder: () => Promise<string>;
}) {
  const state = useSyncExternalStore(session.subscribe, session.getState);
  const [status, setStatus] = useState({ text: "Starting…", failed: false });
  const [about, setAbout] = useState<About>();
  const [views, setViews] = useState<Views>();
  const [palette, setPalette] = useState(false);
  /** The part of the settings on screen, or nothing when they are closed. */
  const [settings, setSettings] = useState<Part>();
  const [slot, setSlot] = useState<HTMLDivElement | null>(null);
  const { opened } = state;
  // After a project closes, focus goes to the first screen's heading, not nowhere.
  const wasOpen = useRef(false);
  if (opened) wasOpen.current = true;
  const openSettings = useCallback(() => setSettings("ai"), []);
  /** Another project from any screen. It stays where it is if this one will not close. */
  const leaveProject = async () => {
    setSettings(undefined);
    if (session.getState().opened) await session.close();
    return session.getState().opened === undefined;
  };
  const newProject = async () => {
    if (!session.getState().opened) {
      setSettings(undefined);
      toStartBox();
    } else if (await leaveProject()) focusWhenDrawn("idea");
  };
  const openFolder = async () => {
    // Asked first, so that closing the chooser changes nothing.
    const chosen = await pickFolder().catch(() => undefined);
    if (chosen && (await leaveProject())) await session.open(chosen);
  };
  const closeSettings = useCallback(() => setSettings(undefined), []);
  // Going somewhere else leaves the settings: a place that is shown, or a project tab.
  useEffect(() => views?.onShow(closeSettings), [views, closeSettings]);
  useEffect(() => {
    slot?.addEventListener("click", closeSettings);
    return () => slot?.removeEventListener("click", closeSettings);
  }, [slot, closeSettings]);
  const onReady = useCallback((next: Views | undefined) => setViews(next), []);

  const hello = useCallback(async () => {
    setStatus({ text: "Starting…", failed: false });
    const reply = await ask({ command: "about" });
    setStatus(statusOf(reply));
    if (reply.result === "done" && reply.answer.answer === "about") setAbout(reply.answer.value);
  }, [ask]);

  useEffect(() => void hello(), [hello]);

  const folder = opened?.folder;
  const name = opened?.project.manifest.name;
  useEffect(() => {
    if (folder && name) noteRecent(folder, name);
    document.title = name ? `${name} · openform` : "openform";
  }, [folder, name]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey) return;
      const key = e.key.toLowerCase();
      if (key === "k") {
        e.preventDefault();
        setPalette((v) => !v);
      } else if (key === "s") {
        e.preventDefault();
        void session.save();
      }
    };
    // Text not saved yet is sent off when the window is hidden or closed.
    const flush = () => void session.save();
    addEventListener("keydown", onKey);
    addEventListener("pagehide", flush);
    document.addEventListener("visibilitychange", flush);
    return () => {
      removeEventListener("keydown", onKey);
      removeEventListener("pagehide", flush);
      document.removeEventListener("visibilitychange", flush);
    };
  }, [session]);

  // A file that is dropped where nothing takes it would replace the whole app.
  useEffect(() => {
    const refuse = (e: DragEvent) => {
      if (!e.dataTransfer?.types.includes("Files") || e.defaultPrevented) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = "none";
    };
    addEventListener("dragover", refuse);
    addEventListener("drop", refuse);
    return () => {
      removeEventListener("dragover", refuse);
      removeEventListener("drop", refuse);
    };
  }, []);

  return (
    <div className="flex h-full flex-col">
      <Header
        opened={opened !== undefined}
        views={views}
        slot={setSlot}
        onHome={() => {
          closeSettings();
          if (opened) void session.close();
          else toStartBox();
        }}
        onNew={() => void newProject()}
        onOpenFolder={() => void openFolder()}
        onSave={() => void session.save()}
        onReload={() => void session.reload()}
        onClose={() => void session.close()}
        onAbout={() => setSettings("about")}
        onCommands={() => setPalette(true)}
        onSettings={() => setSettings((part) => (part ? undefined : "ai"))}
      />
      <Waiting ask={ask} onBatch={onBatch} hidden={settings === "ai"} open={openSettings} />
      {engines.runs && (
        <Suspense fallback={null}>
          <Downloads />
        </Suspense>
      )}
      <div className="relative flex min-h-0 flex-1 flex-col">
        {/* What is under the settings stays as it was, and takes no presses. */}
        <main className="min-h-0 flex-1 overflow-auto" inert={settings !== undefined}>
          {opened ? (
            <OpenConnections value={openSettings}>
              <Suspense fallback={<p className="p-4 text-muted-foreground">Loading the project…</p>}>
                <Workspace
                  key={opened.project.manifest.id}
                  session={session}
                  state={state}
                  ask={ask}
                  onBatch={onBatch}
                  onReady={onReady}
                  header={slot}
                />
              </Suspense>
            </OpenConnections>
          ) : (
            <FirstRun ask={ask} onBatch={onBatch} onSetUp={openSettings} status={status.text}>
              <Welcome
                returning={wasOpen.current}
                session={session}
                state={state}
                status={status}
                onRetry={hello}
                pickFolder={pickFolder}
                projectsFolder={projectsFolder}
              />
            </FirstRun>
          )}
        </main>
        {settings && (
          <SettingsPage
            part={settings}
            onPart={setSettings}
            onClose={closeSettings}
            about={about}
            views={views}
            ask={ask}
            onBatch={onBatch}
            project={opened && { id: opened.project.manifest.id, save: () => session.saved() }}
          />
        )}
      </div>
      <Palette
        open={palette}
        onOpenChange={setPalette}
        session={session}
        views={views}
        onSettings={openSettings}
        onChat={closeSettings}
        onNew={() => void newProject()}
        onOpenFolder={() => void openFolder()}
        onOpenRecent={(folder) => void leaveProject().then((left) => (left ? session.open(folder) : undefined))}
      />
    </div>
  );
}
