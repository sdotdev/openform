// openform's own title bar: the menus, home, the open project, and what can be done
// from anywhere. Where the window has no system bar, it moves and maximizes it.
import { Button, useGlow } from "@openform/ui";
import { HouseIcon, PlusIcon, SearchIcon, SettingsIcon } from "lucide-react";
import { Usage } from "@/usage/Usage";
import type { OnBatch } from "../../crew";
import type { Ask } from "../../session";
import { AppMenu, type MenuActions } from "./AppMenu";
import { useUpdates } from "./desktop";
import type { Views } from "./views";
import { WindowControls } from "./WindowControls";
import { frame } from "./window-link";

const MAC = navigator.platform.startsWith("Mac");

/** openform's box in whole pixels: top, left and right. */
function Mark() {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 8 8"
      shapeRendering="crispEdges"
      className="mx-1 size-4 shrink-0 text-primary-ink"
    >
      <path fill="currentColor" d="M3 0h2v1h2v1h1v1H6v1H5v1H3V4H2V3H0V2h1V1h2z" />
      <path fill="currentColor" opacity=".65" d="M0 3h2v1h1v1h1v3H3V7H1V6H0z" />
      <path fill="currentColor" opacity=".35" d="M8 3H6v1H5v1H4v3h1V7h2V6h1z" />
    </svg>
  );
}

export function Header({
  opened,
  views,
  slot,
  onHome,
  onUsage,
  onUpdate,
  ask,
  onBatch,
  ...menu
}: MenuActions & {
  opened: boolean;
  views: Views | undefined;
  /** Each open project puts its tab here, in the order in which they were opened. */
  slot: (element: HTMLUListElement | null) => void;
  onHome: () => void;
  onUsage: () => void;
  onUpdate: () => void;
  ask: Ask;
  onBatch: OnBatch;
}) {
  const glow = useGlow<HTMLElement>();
  const updates = useUpdates();
  return (
    // "deep": the empty space in it moves the window, and its buttons do not. It lies
    // over a dialog's backdrop, so that the window can be moved and closed meanwhile.
    <header
      ref={glow}
      data-tauri-drag-region="deep"
      className="pixel-rule relative z-60 flex h-12 shrink-0 select-none items-center border-b bg-background"
    >
      <div className={`flex min-w-0 flex-1 items-center gap-1 px-2 ${frame.lights ? "pl-20" : ""}`}>
        <Mark />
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
          {typeof updates === "object" && (
            <Button size="sm" onClick={onUpdate}>
              Update to {updates.available}
            </Button>
          )}
          <Usage ask={ask} onBatch={onBatch} onMore={onUsage} />
          <Button variant="ghost" size="icon-sm" aria-label="Settings" onClick={menu.onSettings}>
            <SettingsIcon aria-hidden />
          </Button>
        </div>
      </div>
      <WindowControls />
    </header>
  );
}
