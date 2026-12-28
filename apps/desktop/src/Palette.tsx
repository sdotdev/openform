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
import { useRef } from "react";
import { focusWhenDrawn, type Views } from "./features/shell/views";
import { CHAT_WIDTH, forget } from "./own";
import { PANELS } from "./panels";
import type { Projects } from "./projects";
import type { Session } from "./session";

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
}: {
  projects: Projects;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  session: Session;
  /** Set while a project is on screen. */
  views: Views | undefined;
  onSettings: () => void;
}) {
  const { setTheme } = useTheme();
  /** Where focus goes once the palette has closed, instead of where it was. */
  const next = useRef<string | undefined>(undefined);
  // A scale's reading can be saved only to a project that has parts and takes changes.
  const opened = session.getState().opened;
  const weighable = opened !== undefined && opened.access.mode !== "read_only" && opened.project.parts.length > 0;

  const others = projects.getState().open.flatMap((one) => {
    const { opened } = one.getState();
    return opened && one !== session ? [{ one, opened }] : [];
  });

  const run = (action: () => void, focus?: string) => () => {
    next.current = focus;
    onOpenChange(false);
    action();
  };

  return (
    <CommandDialog
      open={open}
      onOpenChange={onOpenChange}
      title="Commands"
      description="Move around the project and change settings"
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
        <CommandInput placeholder="What do you want to do?" aria-label="Search commands" />
        <CommandList>
          <CommandEmpty>Nothing matches.</CommandEmpty>
          {views && (
            <>
              {/* What can be done comes before where to look. */}
              <CommandGroup heading="Do">
                <CommandItem onSelect={() => run(() => views.show("view3d", "panel-run"), "panel-run")()}>
                  Run the simulation
                </CommandItem>
                {weighable && (
                  <CommandItem onSelect={() => run(() => views.unfold("materials", "weigh"), ELSEWHERE)()}>
                    Weigh a part
                  </CommandItem>
                )}
                <CommandItem onSelect={() => run(() => {}, "panel-session")()}>Ask an agent</CommandItem>
              </CommandGroup>
              <CommandGroup heading="Show">
                {PANELS.map((p) => (
                  <CommandItem key={p.id} onSelect={() => run(() => views.show(p.id), `panel-${p.id}`)()}>
                    Show {p.title}
                  </CommandItem>
                ))}
                {/* What stands inside a tab has a command of its own. */}
                {PARTS.map(([words, tab, part]) => (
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
          <CommandGroup heading="openform">
            <CommandItem onSelect={() => run(onSettings, ELSEWHERE)()}>Settings</CommandItem>
            <CommandItem onSelect={() => run(() => setTheme("dark"))()}>Use dark theme</CommandItem>
            <CommandItem onSelect={() => run(() => setTheme("light"))()}>Use light theme</CommandItem>
            <CommandItem onSelect={() => run(() => setTheme("system"))()}>Match the system theme</CommandItem>
          </CommandGroup>
        </CommandList>
      </Command>
    </CommandDialog>
  );
}
