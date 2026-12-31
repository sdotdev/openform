// The menus in the title bar. Every item does what its words say, or is not there.
import type { Project } from "@openform/contracts";
import { useTheme } from "@openform/ui";
import {
  Menubar,
  MenubarCheckboxItem,
  MenubarContent,
  MenubarItem,
  MenubarMenu,
  MenubarRadioGroup,
  MenubarRadioItem,
  MenubarSeparator,
  MenubarShortcut,
  MenubarTrigger,
} from "@openform/ui/components/menubar";
import { CHAT_WIDTH, forget } from "../../own";
import { PANELS } from "../../panels";
import { app, checkForUpdates, openWeb } from "./desktop";
import { shows, type Views } from "./views";

const MOD = navigator.platform.startsWith("Mac") ? "⌘" : "Ctrl+";

export interface MenuActions {
  onNew: () => void;
  onOpenFolder: () => void;
  onSave: () => void;
  onReload: () => void;
  onClose: () => void;
  onSettings: () => void;
  onAbout: () => void;
  onCommands: () => void;
  onShortcuts: () => void;
  /** Absent with no project on screen. */
  onShowFolder?: (() => void) | undefined;
  /** The project on screen, whose views are listed. */
  project?: Project | undefined;
  /** Absent when the project cannot be changed. */
  onSoftware?: ((software: boolean) => void) | undefined;
}

export function AppMenu({
  opened,
  views,
  project,
  ...actions
}: MenuActions & {
  opened: boolean;
  /** Set while a project is on screen. */
  views: Views | undefined;
}) {
  const { theme, setTheme } = useTheme();
  return (
    <Menubar className="h-7 shrink-0 gap-0 border-0 p-0">
      <MenubarMenu>
        <MenubarTrigger className="px-2 font-normal">File</MenubarTrigger>
        <MenubarContent className="min-w-52">
          <MenubarItem onClick={actions.onNew}>New project</MenubarItem>
          <MenubarItem onClick={actions.onOpenFolder}>Open folder…</MenubarItem>
          {opened && (
            <>
              <MenubarSeparator />
              <MenubarItem onClick={actions.onSave}>
                Save<MenubarShortcut>{MOD}S</MenubarShortcut>
              </MenubarItem>
              {app && actions.onShowFolder && (
                <MenubarItem onClick={actions.onShowFolder}>Show project folder</MenubarItem>
              )}
              <MenubarItem onClick={actions.onReload}>Reload from the folder</MenubarItem>
              <MenubarItem onClick={actions.onClose}>Close project</MenubarItem>
            </>
          )}
          <MenubarSeparator />
          <MenubarItem onClick={actions.onSettings}>Settings</MenubarItem>
        </MenubarContent>
      </MenubarMenu>
      <MenubarMenu>
        <MenubarTrigger className="px-2 font-normal">View</MenubarTrigger>
        <MenubarContent className="min-w-52">
          {views && (
            <>
              {PANELS.filter((p) => shows(project, p.id)).map((p) => (
                <MenubarItem key={p.id} onClick={() => views.show(p.id)}>
                  {p.title}
                </MenubarItem>
              ))}
              <MenubarSeparator />
              {/* A project with parts is not software alone, so there is nothing to choose. */}
              {project?.parts.length === 0 && actions.onSoftware && (
                <MenubarCheckboxItem
                  closeOnClick
                  checked={project.manifest.software === true}
                  onCheckedChange={actions.onSoftware}
                >
                  Software only
                </MenubarCheckboxItem>
              )}
              <MenubarItem
                onClick={() => {
                  forget(CHAT_WIDTH);
                  views.go("brief");
                }}
              >
                Reset the layout
              </MenubarItem>
              <MenubarSeparator />
            </>
          )}
          <MenubarRadioGroup value={theme} onValueChange={setTheme}>
            <MenubarRadioItem closeOnClick value="dark">
              Dark theme
            </MenubarRadioItem>
            <MenubarRadioItem closeOnClick value="light">
              Light theme
            </MenubarRadioItem>
            <MenubarRadioItem closeOnClick value="system">
              Match the system
            </MenubarRadioItem>
          </MenubarRadioGroup>
        </MenubarContent>
      </MenubarMenu>
      <MenubarMenu>
        <MenubarTrigger className="px-2 font-normal">Help</MenubarTrigger>
        <MenubarContent className="min-w-52">
          <MenubarItem onClick={actions.onCommands}>
            Commands<MenubarShortcut>{MOD}K</MenubarShortcut>
          </MenubarItem>
          <MenubarItem onClick={actions.onShortcuts}>
            Keyboard shortcuts<MenubarShortcut>{MOD}/</MenubarShortcut>
          </MenubarItem>
          {app && (
            <>
              <MenubarItem onClick={() => void openWeb("problem")}>Report a problem</MenubarItem>
              <MenubarItem
                onClick={() => {
                  void checkForUpdates();
                  actions.onAbout();
                }}
              >
                Check for updates
              </MenubarItem>
            </>
          )}
          <MenubarItem onClick={actions.onAbout}>About openform</MenubarItem>
        </MenubarContent>
      </MenubarMenu>
    </Menubar>
  );
}
