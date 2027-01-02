import type { About } from "@openform/contracts";
import {
  type ComponentProps,
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useEffectEvent,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { Opening } from "./components/openform/loading";
import { RoleToast } from "./components/openform/Roles";
import { OpenConnections } from "./connections/open";
import { Waiting } from "./connections/Waiting";
import type { OnBatch } from "./crew";
import { link as engines } from "./engines/manager";
import { FirstRun } from "./features/connect/FirstRun";
import { type Part, SettingsPage } from "./features/settings/SettingsPage";
import { Shortcuts, UpdateReady, WasUpdated } from "./features/shell/DesktopNotices";
import { app, resize, showFolder, startDesktop, toggleFullScreen } from "./features/shell/desktop";
import { Header } from "./features/shell/Header";
import { NoticeProvider, Notify } from "./features/shell/Notifications";
import { focusWhenDrawn, type Views } from "./features/shell/views";
import { WhatsNew } from "./features/shell/WhatsNew";
import { keep, REOPEN, read, TAB } from "./own";
import { Palette } from "./Palette";
import type { Projects } from "./projects";
import { noteRecent, readRecent } from "./recent";
import type { Ask } from "./session";
import { statusOf } from "./status";
import { DRAWN } from "./twin/drawn";
import { type MakeExample, type PickFolder, Welcome } from "./Welcome";

// The panel system is large, so it loads when a project is first opened.
const Workspace = lazy(async () => ({ default: (await import("./Workspace")).Workspace }));

const Downloads = lazy(() => import("./engines/Downloads"));
const Surprise = lazy(() => import("./features/opening/Surprise"));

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
  const [shortcuts, setShortcuts] = useState(false);
  const [news, setNews] = useState(false);
  /** Counts the times the opening was asked for again. */
  const [replay, setReplay] = useState(0);
  /** The first start shows openform's question itself. */
  const [askedAtStart, setAskedAtStart] = useState(false);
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
  const openExample = async (which: string) => {
    const place = (await projectsFolder().catch(() => "")) || (await pickFolder().catch(() => undefined));
    if (!place) return;
    // Its model is what there is to see.
    keep(TAB, "view3d");
    await atHome().createExample(place, which);
  };
  // Over everything until the project it makes is drawn: the screens change unseen behind it.
  const [surprise, setSurprise] = useState<{ make: MakeExample }>();
  const closeSettings = useCallback(() => setSettings(undefined), []);
  // Going somewhere else leaves the settings: a place that is shown, or a project tab.
  useEffect(() => views?.onShow(closeSettings), [views, closeSettings]);
  useEffect(() => {
    slot?.addEventListener("click", closeSettings);
    return () => slot?.removeEventListener("click", closeSettings);
  }, [slot, closeSettings]);
  const onReady = useCallback((next: Views | undefined) => setViews(next), []);
  // From the press that makes or opens a project until the project is on the screen,
  // so that nothing half drawn is there to wait in.
  const [opening, setOpening] = useState<string>();
  const making = opened ? undefined : state.busy;
  if (making && making !== opening) setOpening(making);
  useEffect(() => {
    if (!opening || making) return;
    // It did not open, and the screen under this says why.
    if (!opened) return setOpening(undefined);
    let wanted = true;
    const shaped = opened.project.artifacts.some((a) => a.kind === "shape");
    const drawn = shaped && read(TAB) === "view3d" ? modelDrawn(8000) : undefined;
    // The views' code, and then two frames in which they are drawn.
    void Promise.all([drawn, import("./Workspace")]).then(() =>
      requestAnimationFrame(() => requestAnimationFrame(() => wanted && setOpening(undefined))),
    );
    return () => {
      wanted = false;
    };
  }, [opening, making, opened]);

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
  const theirs = opened?.project.manifest.theirs;
  useEffect(() => {
    if (folder && name && id) noteRecent(folder, name, id, theirs);
    document.title = name ? `${name} · openform` : "openform";
  }, [folder, name, id, theirs]);

  /** The shortcuts of the shell. Says whether the press was one of them. */
  const shortcut = useEffectEvent((e: KeyboardEvent) => {
    const mac = navigator.platform.startsWith("Mac");
    const mod = mac ? e.metaKey : e.ctrlKey;
    const key = e.key.toLowerCase();
    if (e.altKey || e.defaultPrevented) return false;
    if (e.ctrlKey && key === "tab") {
      const { open, shown } = projects.getState();
      const at = open.indexOf(shown);
      // From the first screen, Tab goes to the first and Shift+Tab to the last.
      const next =
        at < 0 ? (e.shiftKey ? open.length - 1 : 0) : (at + (e.shiftKey ? -1 : 1) + open.length) % open.length;
      const one = open[next];
      if (one) {
        closeSettings();
        projects.show(one);
      }
      return true;
    }
    if (app && (mac ? e.ctrlKey && e.metaKey && key === "f" : key === "f11")) void toggleFullScreen();
    else if (!mod) return false;
    else if (key === "=" || key === "+") resize(1);
    else if (key === "-") resize(-1);
    else if (key === "0") resize(0);
    else if (e.shiftKey) return false;
    else if (key === ",") setSettings("ai");
    else if (key === "n") newProject();
    else if (key === "o") void openFolder();
    else if (key === "w") {
      if (opened) void session.close();
    } else if (key === "/") setShortcuts(true);
    else return false;
    return true;
  });

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (shortcut(e)) {
        e.preventDefault();
        return;
      }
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

  const reopen = useEffectEvent(() => {
    const last = read(REOPEN) === "yes" ? readRecent()[0] : undefined;
    if (last) void session.open(last.folder);
  });
  // Once, as the window opens. After the listeners, so that nothing is missed.
  const started = useRef(false);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    startDesktop();
    reopen();
  }, []);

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
    <NoticeProvider>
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
          onShortcuts={() => setShortcuts(true)}
          onNews={() => setNews(true)}
          onShowFolder={folder === undefined ? undefined : () => void showFolder(folder)}
          project={opened?.project}
          onSoftware={
            opened && opened.access.mode !== "read_only"
              ? (value) => void session.write([{ record: "software", value }])
              : undefined
          }
          onSettings={() => setSettings((part) => (part ? undefined : "ai"))}
        />
        <WasUpdated version={about?.version} onShow={() => setNews(true)} />
        <WhatsNew open={news} onOpenChange={setNews} />
        <UpdateReady />
        <Shortcuts open={shortcuts} onOpenChange={setShortcuts} />
        <Waiting
          ask={ask}
          onBatch={onBatch}
          hidden={settings === "ai" || (askedAtStart && !settings)}
          open={openSettings}
        />
        {engines.runs && (
          <Suspense fallback={null}>
            <Downloads />
          </Suspense>
        )}
        {/* What a project behind has to warn of. */}
        <Notify>
          <div ref={setAbove} className="flex flex-col gap-1 empty:hidden" />
        </Notify>
        <div className="relative flex min-h-0 flex-1 flex-col">
          {/* What is under the settings stays as it was, and takes no presses. */}
          <main className="relative min-h-0 flex-1 overflow-auto" inert={settings !== undefined}>
            <OpenConnections value={openSettings}>
              <Suspense fallback={<Opening label="Loading the project…" />}>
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
                onAsking={setAskedAtStart}
              >
                <Welcome
                  returning={wasOpen.current}
                  session={session}
                  state={state}
                  status={status}
                  onRetry={hello}
                  pickFolder={pickFolder}
                  projectsFolder={projectsFolder}
                  ask={ask}
                  onBatch={onBatch}
                  onSetUp={openSettings}
                  onSurprise={(make) => setSurprise({ make })}
                />
                {/* Not over Settings, which has the same switches. */}
                {!settings && <RoleToast />}
              </FirstRun>
            )}
          </main>
          {opening && !surprise && <Opening label={opening} />}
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
              onExample={(which) => void openExample(which)}
            />
          )}
        </div>
        {surprise && (
          <Suspense fallback={<Opening label="Getting the surprise ready…" />}>
            <Surprise
              onClose={() => setSurprise(undefined)}
              onPicked={async (which) => {
                const drawn = modelDrawn();
                const made = await surprise.make(which);
                // A project without shapes has nothing to wait for.
                const shaped = projects
                  .getState()
                  .shown.getState()
                  .opened?.project.artifacts.some((a) => a.kind === "shape");
                if (made && shaped) await drawn;
                setSurprise(undefined);
              }}
            />
          </Suspense>
        )}
        <Palette
          open={palette}
          onOpenChange={setPalette}
          session={session}
          projects={projects}
          views={views}
          onSettings={openSettings}
          onExamples={() => setSettings("examples")}
          onSkills={() => setSettings("skills")}
          onChat={closeSettings}
          onShortcuts={() => setShortcuts(true)}
          onAbout={() => setSettings("about")}
          onNew={newProject}
          onOpenFolder={() => void openFolder()}
          onOpenRecent={(folder) => void atHome().open(folder)}
        />
      </div>
    </NoticeProvider>
  );
}

/** One open project. Its state is read here, so that one does not draw the others again. */
/** When a 3D view has next drawn parts, or after a while where it cannot. */
const modelDrawn = (most = 2500) =>
  new Promise<void>((done) => {
    const end = () => {
      clearTimeout(timer);
      window.removeEventListener(DRAWN, end);
      done();
    };
    const timer = setTimeout(end, most);
    window.addEventListener(DRAWN, end);
  });

function Project({ session, ...rest }: Omit<ComponentProps<typeof Workspace>, "state">) {
  const state = useSyncExternalStore(session.subscribe, session.getState);
  return <Workspace session={session} state={state} {...rest} />;
}
