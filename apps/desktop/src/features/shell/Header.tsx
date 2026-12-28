// openform's own title bar: the menus, home, the open project, and what can be done
// from anywhere. Where the window has no system bar, it moves and maximizes it.
import { Button } from "@openform/ui";
import { BoxIcon, HouseIcon, PlusIcon, SearchIcon, SettingsIcon } from "lucide-react";
import { AppMenu, type MenuActions } from "./AppMenu";
import type { Views } from "./views";
import { WindowControls } from "./WindowControls";
import { frame } from "./window-link";

const MAC = navigator.platform.startsWith("Mac");

export function Header({
  opened,
  views,
  slot,
  onHome,
  ...menu
}: MenuActions & {
  opened: boolean;
  views: Views | undefined;
  /** Each open project puts its tab here, in the order in which they were opened. */
  slot: (element: HTMLUListElement | null) => void;
  onHome: () => void;
}) {
  return (
    // "deep": the empty space in it moves the window, and its buttons do not. It lies
    // over a dialog's backdrop, so that the window can be moved and closed meanwhile.
    <header
      data-tauri-drag-region="deep"
      className="relative z-60 flex h-10 shrink-0 select-none items-center border-b bg-background"
    >
      <div className={`flex min-w-0 flex-1 items-center gap-1 px-2 ${frame.lights ? "pl-20" : ""}`}>
        <BoxIcon aria-hidden className="mx-1 size-4 shrink-0 text-primary-ink" />
        <AppMenu opened={opened} views={views} {...menu} />
        <Button
          variant={opened ? "ghost" : "secondary"}
          size="icon-sm"
          aria-label="Home"
          aria-current={opened ? undefined : "page"}
          onClick={onHome}
        >
          <HouseIcon aria-hidden />
        </Button>
        <div className="flex min-w-0">
          <ul
            ref={slot}
            aria-label="Open projects"
            className="-m-1 flex min-w-0 items-center gap-1.5 overflow-x-auto p-1 [scrollbar-width:thin] empty:hidden"
          />
        </div>
        <Button variant="ghost" size="icon-sm" aria-label="New project" onClick={menu.onNew}>
          <PlusIcon aria-hidden />
        </Button>
        <div className="ml-auto flex shrink-0 items-center gap-1">
          <Button variant="outline" size="sm" onClick={menu.onCommands} aria-keyshortcuts="Control+K Meta+K">
            <SearchIcon aria-hidden />
            <span className="max-lg:sr-only">Search or do anything</span>
            <kbd className="rounded-sm bg-muted px-1 font-mono text-muted-foreground text-xs max-md:hidden">
              {MAC ? "⌘ K" : "Ctrl K"}
            </kbd>
          </Button>
          <Button variant="ghost" size="icon-sm" aria-label="Settings" onClick={menu.onSettings}>
            <SettingsIcon aria-hidden />
          </Button>
        </div>
      </div>
      <WindowControls />
    </header>
  );
}
