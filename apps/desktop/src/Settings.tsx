import type { About } from "@openform/contracts";
import { Button, Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, useTheme } from "@openform/ui";
import type { DockviewApi } from "dockview-react";
import { lazy, Suspense } from "react";
import type { OnBatch } from "./crew";
import { reset } from "./dock";
import { link as engines } from "./engines/manager";
import { Licences } from "./Licences";
import { forgetLayout } from "./layout";
import { CHAT_WIDTH, forget, IDEA } from "./own";
import type { Ask } from "./session";

const Connections = lazy(() => import("./connections/Connections"));
const InGit = lazy(() => import("./git/InGit"));
const Storage = lazy(() => import("./engines/Storage"));

const THEMES = [
  ["dark", "Dark"],
  ["light", "Light"],
  ["system", "Match the system"],
] as const;

export function Settings({
  open,
  onOpenChange,
  about,
  dock,
  ask,
  onBatch,
  project,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  about: About | undefined;
  dock: DockviewApi | undefined;
  ask: Ask;
  onBatch: OnBatch;
  /** The open project, and how to put what is typed in it on the disk. */
  project: { id: string; save: () => Promise<boolean> } | undefined;
}) {
  const { theme, setTheme } = useTheme();
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Settings</DialogTitle>
          <DialogDescription>
            These apply to openform on this computer{project && ", except for the project’s own history"}.
          </DialogDescription>
        </DialogHeader>
        {/* One part under another, in this order: the theme, AI connections, the
            layout, engines and storage, the open project's history, licences, and the
            version last. */}
        <fieldset>
          <legend className="mb-1.5 font-medium">Theme</legend>
          <div className="flex gap-2">
            {THEMES.map(([value, label]) => (
              <Button
                key={value}
                variant={theme === value ? "default" : "outline"}
                aria-pressed={theme === value}
                onClick={() => setTheme(value)}
              >
                {label}
              </Button>
            ))}
          </div>
        </fieldset>
        <div className="border-t pt-4">
          <p className="mb-1.5 font-medium">Layout</p>
          <Button
            variant="outline"
            onClick={() => {
              forget(CHAT_WIDTH);
              if (dock) reset(dock);
              else forgetLayout();
            }}
          >
            Reset the layout
          </Button>
        </div>
        <Suspense fallback={<p>Loading…</p>}>
          <Connections ask={ask} onBatch={onBatch} />
        </Suspense>
        {engines.runs && (
          <Suspense fallback={<p>Loading…</p>}>
            <Storage
              onRemoved={() => {
                setTheme("dark");
                forget(CHAT_WIDTH);
                forget(IDEA);
                if (dock) reset(dock);
                else forgetLayout();
              }}
            />
          </Suspense>
        )}
        {project && (
          <Suspense fallback={<p>Loading…</p>}>
            <InGit key={project.id} ask={ask} project_id={project.id} save={project.save} />
          </Suspense>
        )}
        <p className="border-t pt-4 text-muted-foreground">
          {about
            ? `openform ${about.version}. Project format ${about.project_schema}, history format ${about.event_schema}.`
            : "The version is not known yet."}
        </p>
        <div>
          <Licences />
        </div>
      </DialogContent>
    </Dialog>
  );
}
