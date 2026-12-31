import type { About } from "@openform/contracts";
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
import { RoleToast } from "./components/openform/Roles";
import { OpenConnections } from "./connections/open";
import { Waiting } from "./connections/Waiting";
import type { OnBatch } from "./crew";
import { link as engines } from "./engines/manager";
import { FirstRun } from "./features/connect/FirstRun";
import { type Part, SettingsPage } from "./features/settings/SettingsPage";
import { Header } from "./features/shell/Header";
import { focusWhenDrawn, type Views } from "./features/shell/views";
import { Palette } from "./Palette";
import type { Projects } from "./projects";
import { noteRecent } from "./recent";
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
  /** Counts the times the opening was asked for again. */
  const [replay, setReplay] = useState(0);
  /** The part of the settings on screen, or nothing when they are closed. */
  const [settings, setSettings] = useState<Part>();
  const [slot, setSlot] = useState<HTMLUListElement | null>(null);
  const [above, setAbove] = useState<HTMLElement | null>(null);
  const { opened } = state;
  // After a project closes or is left, focus goes to the first screen's heading, not nowhere.
  const wasOpen = useRef(false);
  if (opened) wasOpen.current = true;
  const openSettings = useCallback(() => setSettings("ai"), []);
  /** The first screen, where another project is started or opened. The open ones stay open. */
  const atHome = () => {
    setSettings(undefined);
    projects.home();
    return projects.getState().shown;
  };
  const newProject = () => {
    atHome();
    if (opened) focusWhenDrawn("idea");
    else toStartBox();
  };
  const openFolder = async () => {
    // Asked first, so that closing the chooser changes nothing.
    const chosen = await pickFolder().catch(() => undefined);
    if (chosen) await atHome().open(chosen);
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
  const id = opened?.project.manifest.id;
  useEffect(() => {
    if (folder && name && id) noteRecent(folder, name, id);
    document.title = name ? `${name} · openform` : "openform";
  }, [folder, name, id]);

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
        ask={ask}
        onBatch={onBatch}
        onUsage={openSettings}
        opened={opened !== undefined}
        views={views}
        slot={setSlot}
        onHome={() => {
          closeSettings();
          if (opened) projects.home();
          else toStartBox();
        }}
        onNew={newProject}
        onOpenFolder={() => void openFolder()}
        onSave={() => void session.save()}
        onReload={() => void session.reload()}
        onClose={() => void session.close()}
        onAbout={() => setSettings("about")}
        onCommands={() => setPalette(true)}
        project={opened?.project}
        onSoftware={
          opened && opened.access.mode !== "read_only"
            ? (value) => void session.write([{ record: "software", value }])
            : undefined
        }
        onSettings={() => setSettings((part) => (part ? undefined : "ai"))}
      />
      <Waiting ask={ask} onBatch={onBatch} hidden={settings === "ai"} open={openSettings} />
      {engines.runs && (
        <Suspense fallback={null}>
          <Downloads />
        </Suspense>
      )}
      {/* What a project behind has to warn of. */}
      <div ref={setAbove} className="shrink-0" />
      <div className="relative flex min-h-0 flex-1 flex-col">
        {/* What is under the settings stays as it was, and takes no presses. */}
        <main className="relative min-h-0 flex-1 overflow-auto" inert={settings !== undefined}>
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
            <FirstRun
              key={replay}
              replay={replay > 0}
              onReplayed={() => setReplay(0)}
              ask={ask}
              onBatch={onBatch}
              onSetUp={openSettings}
              status={status.text}
            >
              <Welcome
                returning={wasOpen.current}
                session={session}
                state={state}
                status={status}
                onRetry={hello}
                pickFolder={pickFolder}
                projectsFolder={projectsFolder}
              />
              {/* Not over Settings, which has the same switches. */}
              {!settings && <RoleToast />}
            </FirstRun>
          )}
        </main>
        {settings && (
          <SettingsPage
            part={settings}
            onPart={setSettings}
            onClose={closeSettings}
            onReplay={() => {
              atHome();
              setReplay((n) => n + 1);
            }}
            about={about}
            views={views}
            ask={ask}
            onBatch={onBatch}
            project={opened && { id: opened.project.manifest.id, save: () => session.saved() }}
            pickFolder={pickFolder}
          />
        )}
      </div>
      <Palette
        open={palette}
        onOpenChange={setPalette}
        session={session}
        projects={projects}
        views={views}
        onSettings={openSettings}
        onSkills={() => setSettings("skills")}
        onChat={closeSettings}
        onNew={newProject}
        onOpenFolder={() => void openFolder()}
        onOpenRecent={(folder) => void atHome().open(folder)}
      />
    </div>
  );
}

/** One open project. Its state is read here, so that one does not draw the others again. */
function Project({ session, ...rest }: Omit<ComponentProps<typeof Workspace>, "state">) {
  const state = useSyncExternalStore(session.subscribe, session.getState);
  return <Workspace session={session} state={state} {...rest} />;
}
