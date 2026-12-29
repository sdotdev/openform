import {
  Command,
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  useTheme,
} from "@openform/ui";
import { useRef, useState } from "react";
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

export function Palette({
  open,
  onOpenChange,
  session,
  projects,
  views,
  onSettings,
  onSkills,
  onNew,
  onOpenFolder,
  onOpenRecent,
  onChat,
}: {
  projects: Projects;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  session: Session;
  /** Set while a project is on screen. */
  views: Views | undefined;
  onSettings: () => void;
  onSkills: () => void;
  onNew: () => void;
  onOpenFolder: () => void;
  onOpenRecent: (folder: string) => void;
  /** Takes away what lies over the chat. */
  onChat: () => void;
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

  return (
    <CommandDialog
      open={open}
      onOpenChange={change}
      title="Commands"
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
        <CommandList>
          {/* Words that name no command can still be said to the AI, in a project. */}
          {!(views && link.runs) && <CommandEmpty>Nothing matches.</CommandEmpty>}
          {views && (
            <>
              {/* What can be done comes before where to look. */}
              <CommandGroup heading="Do">
                {shows(opened?.project, "view3d") && (
                  <CommandItem onSelect={() => run(() => views.show("view3d", "run-bar"), "run-bar")()}>
                    Run the simulation
                  </CommandItem>
                )}
                {weighable && (
                  <CommandItem onSelect={() => run(() => views.unfold("materials", "weigh"), ELSEWHERE)()}>
                    Weigh a part
                  </CommandItem>
                )}
                <CommandItem
                  onSelect={() =>
                    run(() => {
                      views.fill(false);
                      onChat();
                    }, "panel-session")()
                  }
                >
                  Ask an agent
                </CommandItem>
                {opened && (
                  <CommandItem
                    onSelect={() => run(() => void openView(opened.project.manifest.id, views.current()), ELSEWHERE)()}
                  >
                    Open this view in a new window
                  </CommandItem>
                )}
              </CommandGroup>
              <CommandGroup heading="Show">
                {PANELS.filter((p) => shows(opened?.project, p.id)).map((p) => (
                  <CommandItem key={p.id} onSelect={() => run(() => views.show(p.id), `panel-${p.id}`)()}>
                    Show {p.title}
                  </CommandItem>
                ))}
                {/* What stands inside a tab has a command of its own. */}
                {PARTS.filter(([, tab]) => shows(opened?.project, tab)).map(([words, tab, part]) => (
                  <CommandItem key={part} onSelect={() => run(() => views.show(tab, part), part)()}>
                    {words}
                  </CommandItem>
                ))}
              </CommandGroup>
              <CommandGroup heading="Project">
                <CommandItem
                  onSelect={() =>
                    run(() => {
                      forget(CHAT_WIDTH);
                      views.go("brief");
                    })()
                  }
                >
                  Reset the layout
                </CommandItem>
                <CommandItem onSelect={() => run(() => void session.reload())()}>Reload from the folder</CommandItem>
                <CommandItem onSelect={() => run(() => void session.close())()}>Close project</CommandItem>
              </CommandGroup>
            </>
          )}
          {others.length > 0 && (
            <CommandGroup heading="Open projects">
              {others.map(({ one, opened }) => (
                <CommandItem
                  key={opened.project.manifest.id}
                  value={`Go to ${opened.project.manifest.name} ${opened.folder}`}
                  onSelect={() => run(() => projects.show(one), ELSEWHERE)()}
                >
                  Go to {opened.project.manifest.name}
                </CommandItem>
              ))}
            </CommandGroup>
          )}
          <CommandGroup heading={views ? "Other projects" : "Projects"}>
            <CommandItem onSelect={() => run(onNew, ELSEWHERE)()}>New project</CommandItem>
            <CommandItem onSelect={() => run(onOpenFolder, ELSEWHERE)()}>Open a folder…</CommandItem>
            {readRecent()
              .filter((r) => r.folder !== opened?.folder && !others.some((o) => o.opened.folder === r.folder))
              .map((r) => (
                <CommandItem
                  key={r.folder}
                  value={`Open ${r.name} ${r.folder}`}
                  onSelect={() => run(() => onOpenRecent(r.folder), ELSEWHERE)()}
                >
                  Open {r.name}
                </CommandItem>
              ))}
          </CommandGroup>
          <CommandGroup heading="openform">
            <CommandItem onSelect={() => run(onSettings, ELSEWHERE)()}>Settings</CommandItem>
            <CommandItem onSelect={() => run(onSkills, ELSEWHERE)()}>Your skills for the AI</CommandItem>
            <CommandItem onSelect={() => run(() => setTheme("dark"))()}>Use dark theme</CommandItem>
            <CommandItem onSelect={() => run(() => setTheme("light"))()}>Use light theme</CommandItem>
            <CommandItem onSelect={() => run(() => setTheme("system"))()}>Match the system theme</CommandItem>
          </CommandGroup>
          {views && link.runs && asked && (
            // Always there once something is typed, and last, so that a command comes first.
            <CommandGroup forceMount heading="Chat">
              <CommandItem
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
              </CommandItem>
            </CommandGroup>
          )}
        </CommandList>
      </Command>
    </CommandDialog>
  );
}
