import type { About } from "@openform/contracts";
import { Button, useTheme } from "@openform/ui";
import type { DockviewApi } from "dockview-react";
import { MoonIcon, SettingsIcon, SunIcon } from "lucide-react";
import { lazy, Suspense, useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { OpenConnections } from "./connections/open";
import { Waiting } from "./connections/Waiting";
import type { OnBatch } from "./crew";
import { link as engines } from "./engines/manager";
import { Palette } from "./Palette";
import { noteRecent } from "./recent";
import { Settings } from "./Settings";
import type { Ask, Session } from "./session";
import { statusOf } from "./status";
import { type PickFolder, Welcome } from "./Welcome";

const MAC = navigator.platform.startsWith("Mac");

// The panel system is large, so it loads when a project is first opened.
const Workspace = lazy(async () => ({ default: (await import("./Workspace")).Workspace }));

const Downloads = lazy(() => import("./engines/Downloads"));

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
  const [dock, setDock] = useState<DockviewApi>();
  const [palette, setPalette] = useState(false);
  const [settings, setSettings] = useState(false);
  const { theme, setTheme } = useTheme();
  const dark = theme === "dark" || (theme === "system" && matchMedia("(prefers-color-scheme: dark)").matches);
  const { opened } = state;
  // After a project closes, focus goes to the first screen's heading, not nowhere.
  const wasOpen = useRef(false);
  if (opened) wasOpen.current = true;
  const openSettings = useCallback(() => setSettings(true), []);
  const onReady = useCallback((api: DockviewApi | undefined) => setDock(api), []);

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
      <header className="flex h-11 shrink-0 items-center gap-2 border-b bg-card px-3">
        <span className="text-[15px] font-semibold tracking-tight">openform</span>
        <div className="ml-auto flex items-center gap-2">
          <Button variant="outline" size="sm" onClick={() => setPalette(true)} aria-keyshortcuts="Control+K Meta+K">
            Commands
            <kbd className="font-mono text-xs text-muted-foreground">{MAC ? "⌘ K" : "Ctrl K"}</kbd>
          </Button>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={dark ? "Switch to light theme" : "Switch to dark theme"}
            onClick={() => setTheme(dark ? "light" : "dark")}
          >
            {dark ? <SunIcon aria-hidden /> : <MoonIcon aria-hidden />}
          </Button>
          <Button variant="ghost" size="icon-sm" aria-label="Settings" onClick={() => setSettings(true)}>
            <SettingsIcon aria-hidden />
          </Button>
        </div>
      </header>
      <Waiting ask={ask} onBatch={onBatch} hidden={settings} open={openSettings} />
      {engines.runs && (
        <Suspense fallback={null}>
          <Downloads />
        </Suspense>
      )}
      <main className="min-h-0 flex-1 overflow-auto">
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
              />
            </Suspense>
          </OpenConnections>
        ) : (
          <Welcome
            returning={wasOpen.current}
            session={session}
            state={state}
            status={status}
            onRetry={hello}
            pickFolder={pickFolder}
            projectsFolder={projectsFolder}
          />
        )}
      </main>
      <Palette
        open={palette}
        onOpenChange={setPalette}
        session={session}
        dock={dock}
        onSettings={() => setSettings(true)}
      />
      <Settings
        open={settings}
        onOpenChange={setSettings}
        about={about}
        dock={dock}
        ask={ask}
        onBatch={onBatch}
        project={opened && { id: opened.project.manifest.id, save: () => session.saved() }}
      />
    </div>
  );
}
