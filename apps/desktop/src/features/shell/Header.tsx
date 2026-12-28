// The bar at the top: home, the open project, and what can be done from anywhere.
import { Button } from "@openform/ui";
import { BoxIcon, HouseIcon, MoonIcon, PlusIcon, SearchIcon, SettingsIcon, SunIcon } from "lucide-react";

const MAC = navigator.platform.startsWith("Mac");

export function Header({
  opened,
  dark,
  slot,
  onHome,
  onCommands,
  onTheme,
  onSettings,
}: {
  opened: boolean;
  dark: boolean;
  /** Each open project puts its tab here, in the order in which they were opened. */
  slot: (element: HTMLUListElement | null) => void;
  onHome: () => void;
  onCommands: () => void;
  onTheme: () => void;
  onSettings: () => void;
}) {
  return (
    <header className="flex min-h-11 shrink-0 items-center gap-1.5 border-b px-3 py-1">
      <span className="flex items-center gap-2 pr-2 font-semibold text-[15px] tracking-tight">
        <BoxIcon aria-hidden className="size-4 text-primary-ink" />
        openform
      </span>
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
      <Button variant="ghost" size="icon-sm" aria-label="New project" onClick={onHome}>
        <PlusIcon aria-hidden />
      </Button>
      <div className="ml-auto flex shrink-0 items-center gap-1.5">
        <Button
          variant="outline"
          size="sm"
          className="bg-transparent dark:border-border dark:bg-transparent"
          onClick={onCommands}
          aria-keyshortcuts="Control+K Meta+K"
        >
          <SearchIcon aria-hidden />
          <span className="sr-only sm:not-sr-only">Search or do anything</span>
          <kbd className="rounded-sm bg-muted px-1 font-mono text-muted-foreground text-xs">
            {MAC ? "⌘ K" : "Ctrl K"}
          </kbd>
        </Button>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={dark ? "Switch to light theme" : "Switch to dark theme"}
          onClick={onTheme}
        >
          {dark ? <SunIcon aria-hidden /> : <MoonIcon aria-hidden />}
        </Button>
        <Button variant="ghost" size="icon-sm" aria-label="Settings" onClick={onSettings}>
          <SettingsIcon aria-hidden />
        </Button>
      </div>
    </header>
  );
}
