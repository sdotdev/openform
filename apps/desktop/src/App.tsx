import type { About } from "@openform/contracts";
import { useTheme } from "@openform/ui";
import {
  type ComponentProps,
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { OpenConnections } from "./connections/open";
import { Waiting } from "./connections/Waiting";
import type { OnBatch } from "./crew";
import { link as engines } from "./engines/manager";
import { FirstRun } from "./features/connect/FirstRun";
import { Header } from "./features/shell/Header";
import type { Views } from "./features/shell/views";
import { Palette } from "./Palette";
import type { Projects } from "./projects";
import { noteRecent } from "./recent";
import { Settings } from "./Settings";
import type { Ask } from "./session";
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
  projects,
  ask,
  onBatch,
  pickFolder,
  projectsFolder,
}: {
  projects: Projects;
  ask: Ask;
  onBatch: OnBatch;
  pickFolder: PickFolder;
  projectsFolder: () => Promise<string>;
}) {
  const { open, shown: session } = useSyncExternalStore(projects.subscribe, projects.getState);
  const state = useSyncExternalStore(session.subscribe, session.getState);
  const [status, setStatus] = useState({ text: "Starting…", failed: false });
  const [about, setAbout] = useState<About>();
  const [views, setViews] = useState<Views>();
  const [palette, setPalette] = useState(false);
  const [settings, setSettings] = useState(false);
  const [slot, setSlot] = useState<HTMLUListElement | null>(null);
  const [above, setAbove] = useState<HTMLElement | null>(null);
  const { theme, setTheme } = useTheme();
  const dark = theme === "dark" || (theme === "system" && matchMedia("(prefers-color-scheme: dark)").matches);
  const { opened } = state;
  // After a project closes or is left, focus goes to the first screen's heading, not nowhere.
  const wasOpen = useRef(false);
  if (opened) wasOpen.current = true;
  const openSettings = useCallback(() => setSettings(true), []);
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
    const flush = () => void projects.save();
    addEventListener("keydown", onKey);
    addEventListener("pagehide", flush);
    document.addEventListener("visibilitychange", flush);
    return () => {
      removeEventListener("keydown", onKey);
      removeEventListener("pagehide", flush);
      document.removeEventListener("visibilitychange", flush);
    };
  }, [projects, session]);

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
        dark={dark}
        slot={setSlot}
        onHome={() => (opened ? projects.home() : toStartBox())}
        onCommands={() => setPalette(true)}
        onTheme={() => setTheme(dark ? "light" : "dark")}
        onSettings={openSettings}
      />
      <Waiting ask={ask} onBatch={onBatch} hidden={settings} open={openSettings} />
      {engines.runs && (
        <Suspense fallback={null}>
          <Downloads />
        </Suspense>
      )}
      {/* What a project behind has to warn of. */}
      <div ref={setAbove} className="shrink-0" />
      <main className="min-h-0 flex-1 overflow-auto">
        <OpenConnections value={openSettings}>
          <Suspense fallback={<p className="p-4 text-muted-foreground">Loading the project…</p>}>
            {/* One that is not on screen shows only its tab, and what works in it goes on. */}
            {open.map((one) => (
              <Project
                key={one.getState().opened?.project.manifest.id}
                session={one}
                shown={one === session}
                ask={ask}
                onBatch={onBatch}
                onReady={onReady}
                onShow={() => projects.show(one)}
                header={slot}
                above={above}
              />
            ))}
          </Suspense>
        </OpenConnections>
        {!opened && (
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
      <Palette
        open={palette}
        onOpenChange={setPalette}
        session={session}
        projects={projects}
        views={views}
        onSettings={() => setSettings(true)}
      />
      <Settings
        open={settings}
        onOpenChange={setSettings}
        about={about}
        views={views}
        ask={ask}
        onBatch={onBatch}
        project={opened && { id: opened.project.manifest.id, save: () => session.saved() }}
      />
    </div>
  );
}

/** One open project. Its state is read here, so that one does not draw the others again. */
function Project({ session, ...rest }: Omit<ComponentProps<typeof Workspace>, "state">) {
  const state = useSyncExternalStore(session.subscribe, session.getState);
  return <Workspace session={session} state={state} {...rest} />;
}
