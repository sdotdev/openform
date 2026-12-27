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
import type { DockviewApi } from "dockview-react";
import { useRef } from "react";
import { focusWhenDrawn, move, reset, resize, show, unfold } from "./dock";
import { PANELS } from "./panels";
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
  dock,
  onSettings,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  session: Session;
  /** Set while a project is on screen. */
  dock: DockviewApi | undefined;
  onSettings: () => void;
}) {
  const { setTheme } = useTheme();
  /** Where focus goes once the palette has closed, instead of where it was. */
  const next = useRef<string | undefined>(undefined);
  // A scale's reading can be saved only to a project that has parts and takes changes.
  const opened = session.getState().opened;
  const weighable = opened !== undefined && opened.access.mode !== "read_only" && opened.project.parts.length > 0;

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
          {dock && (
            <>
              {/* What can be done comes before where to look. */}
              <CommandGroup heading="Do">
                <CommandItem onSelect={() => run(() => show(dock, "view3d", "panel-run"), "panel-run")()}>
                  Run the simulation
                </CommandItem>
                {weighable && (
                  <CommandItem onSelect={() => run(() => unfold(dock, "materials", "weigh"), ELSEWHERE)()}>
                    Weigh a part
                  </CommandItem>
                )}
                <CommandItem onSelect={() => run(() => {}, "panel-session")()}>Ask an agent</CommandItem>
              </CommandGroup>
              <CommandGroup heading="Show">
                {PANELS.map((p) => (
                  <CommandItem key={p.id} onSelect={() => run(() => show(dock, p.id), `panel-${p.id}`)()}>
                    Show {p.title}
                  </CommandItem>
                ))}
                {/* What stands inside a tab has a command of its own. */}
                {PARTS.map(([words, tab, part]) => (
                  <CommandItem key={part} onSelect={() => run(() => show(dock, tab, part), part)()}>
                    {words}
                  </CommandItem>
                ))}
              </CommandGroup>
              <CommandGroup heading="Arrange">
                {(["left", "right", "above", "below"] as const).map((side) => (
                  <CommandItem key={side} onSelect={() => run(() => move(dock, side))()}>
                    Move this panel {side}
                  </CommandItem>
                ))}
                <CommandItem onSelect={() => run(() => move(dock, "within"))()}>
                  Stack this panel with others
                </CommandItem>
                {(["wider", "narrower", "taller", "shorter"] as const).map((change) => (
                  <CommandItem key={change} onSelect={() => run(() => resize(dock, change))()}>
                    Make this panel {change}
                  </CommandItem>
                ))}
                <CommandItem onSelect={() => run(() => reset(dock))()}>Reset the layout</CommandItem>
              </CommandGroup>
              <CommandGroup heading="Project">
                <CommandItem onSelect={() => run(() => void session.reload())()}>Reload from the folder</CommandItem>
                <CommandItem onSelect={() => run(() => void session.close())()}>Close project</CommandItem>
              </CommandGroup>
            </>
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
