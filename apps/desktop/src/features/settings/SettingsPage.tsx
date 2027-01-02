// Settings are a page of their own under the header, as in the reference: the parts
// in a column on the left, and one part at a time beside it.

import type { About } from "@openform/contracts";
import { Button, Input, useTheme } from "@openform/ui";
import { Switch } from "@openform/ui/components/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@openform/ui/components/tabs";
import {
  ArrowLeft as ArrowLeftIcon,
  Blocks as BlocksIcon,
  Cpu as CpuIcon,
  HardDriveDownload as HardDriveDownloadIcon,
  History as HistoryIcon,
  Info as InfoIcon,
  Minus as MinusIcon,
  Palette as PaletteIcon,
  Plus as PlusIcon,
  Search as SearchIcon,
  Sparkles as SparklesIcon,
} from "@openform/ui/icons";
import { isTauri } from "@tauri-apps/api/core";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { Keep, Remembered } from "@/components/openform/remembered";
import {
  ConnectionsSkeleton,
  InGitSkeleton,
  SettingsRowsSkeleton,
  StorageSkeleton,
} from "@/components/openform/skeletons";
import { RoleSwitches } from "../../components/openform/Roles";
import type { OnBatch } from "../../crew";
import { link as engines } from "../../engines/manager";
import { Licences } from "../../Licences";
import { CHAT_WIDTH, forget, IDEA, keep, REOPEN, read } from "../../own";
import { preloadable } from "../../preloadable";
import type { Ask } from "../../session";
import { updateCheck, updateInstall } from "../../transport";
import type { PickFolder } from "../../Welcome";
import { app, resize, useZoom } from "../shell/desktop";
import type { Views } from "../shell/views";
import { Examples } from "./Examples";

const Connections = preloadable(async () => (await import("../../connections/Connections")).default);
const InGit = preloadable(async () => (await import("../../git/InGit")).default);
const Storage = preloadable(async () => (await import("../../engines/Storage")).default);
const YourSkills = preloadable(async () => (await import("../../skills/YourSkills")).default);

export type Part = "ai" | "skills" | "appearance" | "storage" | "examples" | "history" | "about";

// The parts in their groups. The last words of each are what the search finds it by.
const PARTS = [
  [
    ["ai", "AI connections", CpuIcon, "codex claude opencode gemini grok agent key plan sign in"],
    ["skills", "Your skills", SparklesIcon, "skill.md folder instructions way of working"],
  ],
  [
    ["appearance", "Appearance", PaletteIcon, "theme dark light system layout"],
    ["storage", "Engines and storage", HardDriveDownloadIcon, "downloads caches remove disk"],
  ],
  [["examples", "Example projects", BlocksIcon, "default demo load sample car robot cat every part"]],
  [["history", "Project history", HistoryIcon, "git versions commit keep repository"]],
  [["about", "About", InfoIcon, "version licences project format"]],
] as const;

const THEMES = [
  ["dark", "Dark"],
  ["light", "Light"],
  ["system", "Match the system"],
] as const;

export function SettingsPage({
  part,
  onPart,
  onClose,
  onReplay,
  about,
  views,
  ask,
  onBatch,
  project,
  pickFolder,
  onExample,
}: {
  part: Part;
  onPart: (part: Part) => void;
  onClose: () => void;
  about: About | undefined;
  /** Shows the box of the first start once more. */
  onReplay: () => void;
  views: Views | undefined;
  ask: Ask;
  onBatch: OnBatch;
  /** The open project, and how to put what is typed in it on the disk. */
  project: { id: string; save: () => Promise<boolean> } | undefined;
  pickFolder: PickFolder;
  /** Makes a copy of one of the projects that come with openform, and opens it. */
  onExample: (key: string) => void;
}) {
  /** Some parts are there only with an engine manager, or with a project open. */
  const there = (id: Part) => (id !== "storage" || engines.runs) && (id !== "history" || project !== undefined);
  const { theme, setTheme } = useTheme();
  const zoom = useZoom();
  const [reopen, setReopen] = useState(() => read(REOPEN) === "yes");
  const [search, setSearch] = useState("");
  const wanted = search.trim().toLowerCase();
  const groups = PARTS.map((group) =>
    group.filter(([id, title, , words]) => there(id) && `${title} ${words}`.toLowerCase().includes(wanted)),
  ).filter((group) => group.length > 0);
  const page = useRef<HTMLElement>(null);
  const back = useRef<HTMLButtonElement>(null);
  // The keyboard comes to the page, and goes back to where it was.
  useEffect(() => {
    const from = document.activeElement;
    back.current?.focus();
    return () => {
      // Only if nothing else has taken it since.
      if (document.activeElement === document.body && from instanceof HTMLElement) from.focus();
    };
  }, []);
  useEffect(() => {
    // Escape in a window over the page closes that window, not the page.
    const onKey = (e: KeyboardEvent) => {
      const at = e.target as Node;
      if (e.key === "Escape" && !e.defaultPrevented && (page.current?.contains(at) || at === document.body)) onClose();
    };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, [onClose]);
  return (
    <section ref={page} aria-label="Settings" className="absolute inset-0 overflow-auto bg-background">
      <Tabs
        value={part}
        onValueChange={(v) => onPart(v as Part)}
        orientation="vertical"
        className="mx-auto w-full max-w-[1024px] items-start gap-16 px-6 py-12 max-md:gap-6 max-md:py-6 max-sm:flex-col max-sm:gap-4 max-sm:px-3 max-sm:py-3"
      >
        <nav className="sticky top-12 grid w-60 shrink-0 gap-4 max-md:top-6 max-md:w-48 max-sm:static max-sm:w-full">
          <Button ref={back} variant="ghost" className="justify-self-start" onClick={onClose}>
            <ArrowLeftIcon aria-hidden />
            Back to app
          </Button>
          <div className="relative">
            <SearchIcon
              aria-hidden
              className="-translate-y-1/2 pointer-events-none absolute top-1/2 left-3 size-4 text-muted-foreground"
            />
            <Input
              type="search"
              aria-label="Search the settings"
              placeholder="Search"
              className="border-transparent bg-transparent pl-9 dark:bg-transparent"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                // The first part that answers is shown at once.
                const words = e.target.value.trim().toLowerCase();
                const found = PARTS.flat().find(
                  ([id, title, , more]) => there(id) && `${title} ${more}`.toLowerCase().includes(words),
                );
                if (words && found) onPart(found[0]);
              }}
            />
          </div>
          <TabsList
            aria-label="Parts of the settings"
            className="h-auto! w-full items-stretch gap-3 bg-transparent p-0"
          >
            {groups.map((group) => (
              <div key={group[0]?.[0]} role="presentation" className="grid gap-0.5">
                {group.map(([id, title, Icon]) => (
                  <TabsTrigger
                    key={id}
                    value={id}
                    className="h-8 flex-none justify-start gap-2.5 rounded-lg px-3 data-active:border-transparent data-active:bg-muted data-active:shadow-none! dark:data-active:border-transparent dark:data-active:bg-muted"
                  >
                    <Icon aria-hidden />
                    {title}
                  </TabsTrigger>
                ))}
              </div>
            ))}
          </TabsList>
          {groups.length === 0 && <p className="px-3 text-muted-foreground">Nothing matches.</p>}
        </nav>
        <div className="min-w-0 flex-1 max-sm:w-full">
          <TabsContent value="ai">
            <Connections ask={ask} onBatch={onBatch} fallback={<ConnectionsSkeleton />} />
          </TabsContent>
          <TabsContent value="skills">
            <Title note="Folders with a SKILL.md that say how you want a kind of work done. Every AI that you connected gets them from openform, in the projects where they are on.">
              Your skills
            </Title>
            <Keep name="app:skills">
              <YourSkills
                ask={ask}
                project={project?.id}
                pickFolder={pickFolder}
                fallback={<Remembered name="app:skills" or={<SettingsRowsSkeleton />} />}
              />
            </Keep>
          </TabsContent>
          <TabsContent value="appearance">
            <Title note="How openform looks on this computer.">Appearance</Title>
            <Rows>
              <Row title="What applies to you">
                <RoleSwitches />
              </Row>
              <Row title="Theme">
                <fieldset className="flex flex-wrap gap-0.5 rounded-full bg-muted p-0.5">
                  <legend className="sr-only">Theme</legend>
                  {THEMES.map(([value, label]) => (
                    <Button
                      key={value}
                      size="sm"
                      variant={theme === value ? "default" : "ghost"}
                      aria-pressed={theme === value}
                      onClick={() => setTheme(value)}
                    >
                      {label}
                    </Button>
                  ))}
                </fieldset>
              </Row>
              {app && (
                <Row title="Size" note="How large everything is.">
                  <div className="flex items-center gap-2">
                    <Button size="icon-sm" variant="secondary" aria-label="Smaller" onClick={() => resize(-1)}>
                      <MinusIcon aria-hidden />
                    </Button>
                    <Button size="sm" variant="ghost" aria-label="Usual size" onClick={() => resize(0)}>
                      {Math.round(zoom * 100)}%
                    </Button>
                    <Button size="icon-sm" variant="secondary" aria-label="Larger" onClick={() => resize(1)}>
                      <PlusIcon aria-hidden />
                    </Button>
                  </div>
                </Row>
              )}
              <Row title="Open the last project at start">
                <Switch
                  aria-label="Open the last project at start"
                  checked={reopen}
                  onCheckedChange={(on) => {
                    setReopen(on);
                    keep(REOPEN, on ? "yes" : "");
                  }}
                />
              </Row>
              <Row title="Layout" note="The chat's width and the view that opens.">
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => {
                    forget(CHAT_WIDTH);
                    views?.go("brief");
                  }}
                >
                  Reset the layout
                </Button>
              </Row>
            </Rows>
          </TabsContent>
          <TabsContent value="examples">
            <Title note="Each loads as a new copy in your projects folder, so nothing you changed is written over.">
              Example projects
            </Title>
            <Examples onLoad={onExample} />
          </TabsContent>
          <TabsContent value="storage">
            {engines.runs && (
              <Keep name="app:storage">
                <Storage
                  fallback={<Remembered name="app:storage" or={<StorageSkeleton />} />}
                  onRemoved={() => {
                    setTheme("dark");
                    forget(CHAT_WIDTH);
                    forget(IDEA);
                    views?.go("brief");
                  }}
                />
              </Keep>
            )}
          </TabsContent>
          <TabsContent value="history">
            {project && (
              <Keep name={`app:git.${project.id}`}>
                <InGit
                  key={project.id}
                  ask={ask}
                  project_id={project.id}
                  save={project.save}
                  fallback={<Remembered name={`app:git.${project.id}`} or={<InGitSkeleton />} />}
                />
              </Keep>
            )}
          </TabsContent>
          <TabsContent value="about">
            <Title note="The version, and the work of others that openform is built with.">About</Title>
            <Rows>
              <Row
                title={about ? `openform ${about.version}` : "The version is not known yet."}
                note={
                  about && (
                    <>
                      {WHATS_NEW && <span className="block">New in this version: {WHATS_NEW}</span>}
                      Project format {about.project_schema}, history format {about.event_schema}.
                    </>
                  )
                }
              />
              <Updates />
              <Row title="The opening" note="The box from the first start.">
                <Button variant="secondary" onClick={onReplay}>
                  Watch it again
                </Button>
              </Row>
              <Row title="Licences" note="Every library in openform, and its licence.">
                <Licences />
              </Row>
            </Rows>
          </TabsContent>
        </div>
      </Tabs>
    </section>
  );
}

/** Said by whoever built it: a line on what is new (release.yml, test-updates.yml). */
const WHATS_NEW: string | undefined = import.meta.env.VITE_WHATS_NEW;

/** In the app, whether or not this build takes updates. */
function Updates() {
  type Found = Awaited<ReturnType<typeof updateCheck>>;
  const [found, setFound] = useState<Found>(null);
  const [problem, setProblem] = useState<string>();
  // Looking from the first moment, so the row never comes and goes.
  const [busy, setBusy] = useState<"checking" | "installing" | undefined>("checking");
  const run = (what: "checking" | "installing", work: () => Promise<unknown>) => {
    setBusy(what);
    setProblem(undefined);
    work()
      .catch((failed) => setProblem(String(failed)))
      .finally(() => setBusy(undefined));
  };
  const check = () => run("checking", async () => setFound(await updateCheck(true)));
  // Once, as the part opens. Outside the app's own shell there is nothing to ask.
  // biome-ignore lint/correctness/useExhaustiveDependencies: `check` is new on every render.
  useEffect(() => {
    if (isTauri()) check();
  }, []);
  if (!isTauri()) return null;
  const note =
    problem ??
    (busy === "checking"
      ? "Looking for a newer version…"
      : found?.next
        ? `${found.next} is ready. openform restarts, and anything an agent is doing stops.`
        : found
          ? "This is the newest version."
          : "This build does not update itself. A newer installer updates it.");
  return (
    <Row
      title="Updates"
      note={
        <>
          <span role="status">{note}</span>
          {found?.next && found.notes && <span className="mt-1 block">New: {found.notes}</span>}
        </>
      }
    >
      {found?.next ? (
        <Button disabled={busy !== undefined} onClick={() => run("installing", updateInstall)}>
          Update
        </Button>
      ) : (
        <Button variant="secondary" disabled={busy !== undefined} onClick={check}>
          Check again
        </Button>
      )}
    </Row>
  );
}

const Title = ({ children, note }: { children: ReactNode; note: string }) => (
  <div className="mb-5">
    <h2 className="font-semibold text-base">{children}</h2>
    <p className="mt-1 text-muted-foreground">{note}</p>
  </div>
);

const Rows = ({ children }: { children: ReactNode }) => (
  <div className="divide-y divide-border rounded-2xl bg-card px-5">{children}</div>
);

function Row({ title, note, children }: { title: string; note?: ReactNode; children?: ReactNode }) {
  return (
    <div className="flex min-h-19 flex-wrap items-center justify-between gap-3 py-4">
      <div>
        <p className="font-semibold">{title}</p>
        {note && <p className="text-muted-foreground">{note}</p>}
      </div>
      {children}
    </div>
  );
}
