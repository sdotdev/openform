import {
  Command,
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandShortcut,
  useTheme,
} from "@openform/ui";
import {
  AppWindow,
  Box,
  CircuitBoard,
  CodeXml,
  FileText,
  FlaskConical,
  Folder,
  FolderOpen,
  Gauge,
  History,
  Home,
  Info,
  Layers,
  LayoutGrid,
  List,
  Maximize,
  MessageSquare,
  Minus,
  Moon,
  Package,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Scale3d,
  Settings,
  ShoppingCart,
  Sparkles,
  SquareTerminal,
  Sun,
  Tag,
  Users,
  Wrench,
  X,
} from "@openform/ui/icons";
import { type ComponentProps, useRef, useState } from "react";
import { app, resize, showFolder, toggleFullScreen } from "./features/shell/desktop";
import { focusWhenDrawn, shows, type Views } from "./features/shell/views";
import { CHAT_WIDTH, forget } from "./own";
import { PANELS } from "./panels";
import type { Projects } from "./projects";
import { readRecent } from "./recent";
import { say } from "./said";
import type { Session } from "./session";
import { link } from "./sessions/link";
import { openView } from "./transport";

/** For a command that opens a window of its own. */
const ELSEWHERE = "elsewhere";

/** Words of a command, the tab it opens, and the part of it that gets the keyboard. */
const PARTS = [
  ["Show Requirements", "brief", "panel-requirements"],
  ["Show Tasks", "agents", "panel-tasks"],
] as const;

const ICONS: Record<(typeof PANELS)[number]["id"], typeof Box> = {
  brief: FileText,
  view3d: Box,
  materials: Layers,
  wiring: CircuitBoard,
  files: CodeXml,
  parts: Package,
  buy: ShoppingCart,
  guide: Wrench,
  brand: Tag,
  tests: FlaskConical,
  agents: Users,
};

const MOD = navigator.platform.startsWith("Mac") ? "⌘" : "Ctrl+";

/** A command: its picture, its words, and the keys that do the same. */
function Row({
  icon: Icon,
  keys,
  children,
  ...props
}: ComponentProps<typeof CommandItem> & { icon: typeof Box; keys?: string }) {
  return (
    <CommandItem {...props}>
      <Icon aria-hidden className="text-muted-foreground" />
      {children}
      {keys && <CommandShortcut aria-hidden>{keys}</CommandShortcut>}
    </CommandItem>
  );
}

const Key = ({ children }: { children: string }) => (
  <kbd className="rounded bg-muted px-1.5 py-0.5 font-mono text-[11px]">{children}</kbd>
);

export function Palette({
  open,
  onOpenChange,
  session,
  projects,
  views,
  onSettings,
  onExamples,
  onSkills,
  onNew,
  onOpenFolder,
  onOpenRecent,
  onChat,
  onShortcuts,
  onAbout,
}: {
  projects: Projects;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  session: Session;
  /** Set while a project is on screen. */
  views: Views | undefined;
  onSettings: () => void;
  onExamples: () => void;
  onSkills: () => void;
  onNew: () => void;
  onOpenFolder: () => void;
  onOpenRecent: (folder: string) => void;
  /** Takes away what lies over the chat. */
  onChat: () => void;
  onShortcuts: () => void;
  onAbout: () => void;
}) {
  const { setTheme } = useTheme();
  const [words, setWords] = useState("");
  /** Where focus goes once the palette has closed, instead of where it was. */
  const next = useRef<string | undefined>(undefined);
  const change = (next: boolean) => {
    if (!next) setWords("");
    onOpenChange(next);
  };
  const asked = words.trim();
  // A scale's reading can be saved only to a project that has parts and takes changes.
  const opened = session.getState().opened;
  const weighable = opened !== undefined && opened.access.mode !== "read_only" && opened.project.parts.length > 0;

  const others = projects.getState().open.flatMap((one) => {
    const { opened } = one.getState();
    return opened && one !== session ? [{ one, opened }] : [];
  });

  const run = (action: () => void, focus?: string) => () => {
    next.current = focus;
    change(false);
    action();
  };

  const runSim = views && shows(opened?.project, "view3d") && (
    <Row icon={Play} onSelect={() => run(() => views.show("view3d", "run-bar"), "run-bar")()}>
      Run the simulation
    </Row>
  );
  const askAgent = views && (
    <Row
      icon={MessageSquare}
      onSelect={() =>
        run(() => {
          views.fill(false);
          onChat();
        }, "panel-session")()
      }
    >
      Ask an agent
    </Row>
  );
  const start = (
    <>
      <Row icon={Plus} keys={`${MOD}N`} onSelect={() => run(onNew, ELSEWHERE)()}>
        New project
      </Row>
      <Row icon={FolderOpen} keys={`${MOD}O`} onSelect={() => run(onOpenFolder, ELSEWHERE)()}>
        Open a folder…
      </Row>
    </>
  );
  const recent = readRecent()
    .filter((r) => r.folder !== opened?.folder && !others.some((o) => o.opened.folder === r.folder))
    .map((r) => (
      <Row
        icon={History}
        key={r.folder}
        value={`Open ${r.name} ${r.folder}`}
        onSelect={() => run(() => onOpenRecent(r.folder), ELSEWHERE)()}
      >
        Open {r.name}
      </Row>
    ));
  const settings = (
    <Row icon={Settings} keys={`${MOD},`} onSelect={() => run(onSettings, ELSEWHERE)()}>
      Settings
    </Row>
  );
  const examples = (
    <Row icon={Box} onSelect={() => run(onExamples, ELSEWHERE)()}>
      Example projects
    </Row>
  );
  const goTo = others.map(({ one, opened }) => (
    <Row
      icon={Home}
      key={opened.project.manifest.id}
      value={`Go to ${opened.project.manifest.name} ${opened.folder}`}
      onSelect={() => run(() => projects.show(one), ELSEWHERE)()}
    >
      Go to {opened.project.manifest.name}
    </Row>
  ));

  return (
    <CommandDialog
      open={open}
      onOpenChange={change}
      title="Commands"
      className="sm:max-w-xl"
      description="Open a project, move around it and change settings"
      // A command that goes somewhere focuses that place. The dialog must not do
      // it: given a panel, it would focus the panel's first control instead.
      finalFocus={() => {
        const target = next.current;
        next.current = undefined;
        // A window that the command opened has focus already, and keeps it.
        if (target && target !== ELSEWHERE) focusWhenDrawn(target);
        return !target;
      }}
    >
      <Command>
        <CommandInput
          value={words}
          onValueChange={setWords}
          placeholder="What do you want to do?"
          aria-label="Search commands"
        />
        <CommandList className="max-h-[min(26rem,55vh)]">
          {/* Words that name no command can still be said to the AI, in a project. */}
          {!(views && link.runs) && <CommandEmpty>Nothing matches.</CommandEmpty>}
          {!asked ? (
            // Only the likeliest to start with, so that the box is small. Typing finds the rest.
            <CommandGroup heading="Suggestions">
              {runSim}
              {askAgent}
              {goTo}
              {!views && start}
              {!views && recent.slice(0, 3)}
              {!views && examples}
              {settings}
            </CommandGroup>
          ) : (
            <>
              {views && (
                <>
                  {/* What can be done comes before where to look. */}
                  <CommandGroup heading="Do">
                    {runSim}
                    {weighable && (
                      <Row icon={Scale3d} onSelect={() => run(() => views.unfold("materials", "weigh"), ELSEWHERE)()}>
                        Weigh a part
                      </Row>
                    )}
                    {askAgent}
                    {opened && (
                      <Row
                        icon={AppWindow}
                        onSelect={() =>
                          run(() => void openView(opened.project.manifest.id, views.current()), ELSEWHERE)()
                        }
                      >
                        Open this view in a new window
                      </Row>
                    )}
                  </CommandGroup>
                  <CommandGroup heading="Show">
                    {PANELS.filter((p) => shows(opened?.project, p.id)).map((p) => (
                      <Row
                        icon={ICONS[p.id]}
                        key={p.id}
                        onSelect={() => run(() => views.show(p.id), `panel-${p.id}`)()}
                      >
                        Show {p.title}
                      </Row>
                    ))}
                    {/* What stands inside a tab has a command of its own. */}
                    {PARTS.filter(([, tab]) => shows(opened?.project, tab)).map(([words, tab, part]) => (
                      <Row icon={List} key={part} onSelect={() => run(() => views.show(tab, part), part)()}>
                        {words}
                      </Row>
                    ))}
                  </CommandGroup>
                  <CommandGroup heading="Project">
                    {opened && (
                      <Row icon={Folder} keys={`${MOD}S`} onSelect={() => run(() => void session.save())()}>
                        Save
                      </Row>
                    )}
                    {app && opened && (
                      <Row icon={FolderOpen} onSelect={() => run(() => void showFolder(opened.folder), ELSEWHERE)()}>
                        Show project folder
                      </Row>
                    )}
                    <Row
                      icon={LayoutGrid}
                      onSelect={() =>
                        run(() => {
                          forget(CHAT_WIDTH);
                          views.go("brief");
                        })()
                      }
                    >
                      Reset the layout
                    </Row>
                    <Row icon={RefreshCw} onSelect={() => run(() => void session.reload())()}>
                      Reload from the folder
                    </Row>
                    <Row icon={X} keys={`${MOD}W`} onSelect={() => run(() => void session.close())()}>
                      Close project
                    </Row>
                  </CommandGroup>
                </>
              )}
              {others.length > 0 && <CommandGroup heading="Open projects">{goTo}</CommandGroup>}
              <CommandGroup heading={views ? "Other projects" : "Projects"}>
                {start}
                {recent}
              </CommandGroup>
              <CommandGroup heading="openform">
                {settings}
                {examples}
                <Row icon={Sparkles} onSelect={() => run(onSkills, ELSEWHERE)()}>
                  Your skills for the AI
                </Row>
                <Row icon={SquareTerminal} keys={`${MOD}/`} onSelect={() => run(onShortcuts, ELSEWHERE)()}>
                  Keyboard shortcuts
                </Row>
                <Row icon={Info} onSelect={() => run(onAbout, ELSEWHERE)()}>
                  About openform
                </Row>
              </CommandGroup>
              <CommandGroup heading="Appearance">
                <Row icon={Moon} onSelect={() => run(() => setTheme("dark"))()}>
                  Use dark theme
                </Row>
                <Row icon={Sun} onSelect={() => run(() => setTheme("light"))()}>
                  Use light theme
                </Row>
                <Row icon={Gauge} onSelect={() => run(() => setTheme("system"))()}>
                  Match the system theme
                </Row>
                <Row icon={Plus} keys={`${MOD}+`} onSelect={() => run(() => resize(1))()}>
                  Make everything bigger
                </Row>
                <Row icon={Minus} keys={`${MOD}-`} onSelect={() => run(() => resize(-1))()}>
                  Make everything smaller
                </Row>
                <Row icon={RotateCcw} keys={`${MOD}0`} onSelect={() => run(() => resize(0))()}>
                  Actual size
                </Row>
                {app && (
                  <Row icon={Maximize} onSelect={() => run(() => void toggleFullScreen())()}>
                    Full screen
                  </Row>
                )}
              </CommandGroup>
            </>
          )}
          {views && link.runs && asked && (
            // Always there once something is typed, and last, so that a command comes first.
            <CommandGroup forceMount heading="Chat">
              <Row
                icon={Sparkles}
                forceMount
                value="ask-the-ai"
                onSelect={() =>
                  run(() => {
                    views.fill(false);
                    onChat();
                    say(asked);
                  }, "panel-session")()
                }
              >
                <span className="truncate">Ask the AI: {asked}</span>
              </Row>
            </CommandGroup>
          )}
        </CommandList>
        <div aria-hidden className="flex gap-4 border-t px-3 py-2 text-xs text-muted-foreground">
          <span>
            <Key>↑↓</Key> Move
          </span>
          <span>
            <Key>↵</Key> Run
          </span>
          <span>
            <Key>Esc</Key> Close
          </span>
          {!asked && <span className="ml-auto">Type for more</span>}
        </div>
      </Command>
    </CommandDialog>
  );
}
