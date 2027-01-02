// Code and files: the project's folder on the left, the file that is open beside it.
// A text file can be edited and saved. A save never goes over a change made meanwhile.

import type { FileEntry, FolderList, ProjectFile, ProjectPath, Revision, Withheld } from "@openform/contracts";
import { Button } from "@openform/ui";
import { Popover, PopoverContent, PopoverTrigger } from "@openform/ui/components/popover";
import {
  ChevronRight as ChevronRightIcon,
  Copy as CopyIcon,
  File as FileIcon,
  FileText as FileTextIcon,
  Folder as FolderIcon,
  Lock as LockIcon,
} from "@openform/ui/icons";
import { cn } from "@openform/ui/lib/utils";
import {
  lazy,
  Suspense,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { OpenIn } from "../cad/OpenIn";
import { useProject } from "../context";
import { useActivity } from "../features/shell/AgentCursor";
import { ViewsContext } from "../features/shell/views";
import { useRoles } from "../roles";
import { ExplainLine } from "../sessions/ExplainLine";
import { PutInChat } from "../sessions/PutInChat";
import { visible } from "../sessions/visible";
import { diff, type Line } from "./diff";
import { type Draft, draftLasts, keepDraft, readDraft, unsavedFiles } from "./drafts";
import { languageOf } from "./language";
import { FIRMWARE, foldersAbove, isRecords, picked, programIn, programOf } from "./program";

const MOD = navigator.platform.startsWith("Mac") ? "⌘" : "Ctrl+";

const nothing = () => () => {};
const none = () => undefined;

const Coloured = lazy(() => import("./Coloured"));
const Editor = lazy(() => import("./Editor"));

const WHY: Record<Withheld, string> = {
  private: "Kept by Git or openform",
  outside: "Leads out of the project",
  name: "openform cannot use this name",
  other: "openform cannot open this",
};

const size = (bytes: number) => {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
};

/** How often the open file is looked at again, as an agent or another program may change it. */
const LOOK_EVERY_MS = 2000;

/** The file that was open last in each project, so that it is open again. */
const lastOpen = new Map<string, ProjectPath>();

/** The file that "Code and files" shows when it is next opened. */
export const openNext = (projectId: string, path: ProjectPath) => {
  lastOpen.set(projectId, path);
  // Asked for, so the program does not take its place.
  picked.add(projectId);
};

/**
 * The last text typed into each file, also when it is back to what it started from
 * and so is no draft. A save that was on its way meanwhile must not take it away.
 */
const typedLast = new Map<string, string>();

/** The top folder has no path. */
const TOP = "";

type Read<T> = T | { wrong: string; gone?: boolean };
const wrong = <T,>(read: Read<T> | undefined): read is { wrong: string } =>
  typeof read === "object" && read !== null && "wrong" in read;

/** A file that the agent wrote a moment ago, and that has not been typed in on screen yet. */
let written: string | undefined;
const justWritten = (path: string) => {
  const fresh = written === path;
  if (fresh) queueMicrotask(() => (written = undefined));
  return fresh;
};

export function FilesPanel() {
  const { session, opened } = useProject();
  const { project, folder } = opened;
  const id = project.manifest.id;
  const [folders, setFolders] = useState<ReadonlyMap<string, Read<FolderList>>>(new Map());
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const [chosen, setChosen] = useState<ProjectPath>();
  const [file, setFile] = useState<Read<ProjectFile>>();
  // The answer for a file that is no longer asked for is dropped.
  const wanted = useRef<ProjectPath>(undefined);
  // And so is one that was asked for before the last save.
  const saves = useRef(0);

  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(folder);
      setCopied(true);
    } catch {
      // The path is on the page, to be selected by hand.
      const found = document.getElementById("project-folder");
      found?.classList.remove("sr-only");
      if (found) getSelection()?.selectAllChildren(found);
    }
  };

  const list = useCallback(
    async (path: string) => {
      const reply = await session.ask({
        command: "list_files",
        args: path === TOP ? { project_id: id } : { project_id: id, folder: path as ProjectPath },
      });
      const read: Read<FolderList> =
        reply.result === "done" && reply.answer.answer === "folder"
          ? reply.answer.value
          : { wrong: reply.result === "failed" ? `${reply.error.message} ${reply.error.next_step}` : "" };
      setFolders((before) => new Map(before).set(path, read));
    },
    [session, id],
  );

  const show = useCallback(
    async (path: ProjectPath) => {
      // The same file read again keeps what is on screen until the answer is there.
      if (wanted.current !== path) setFile(undefined);
      wanted.current = path;
      lastOpen.set(id, path);
      setChosen(path);
      const before = saves.current;
      const reply = await session.ask({ command: "read_file", args: { project_id: id, path } });
      if (wanted.current !== path || saves.current !== before) return;
      const next: Read<ProjectFile> =
        reply.result === "done" && reply.answer.answer === "project_file"
          ? reply.answer.value
          : reply.result === "failed"
            ? { wrong: `${reply.error.message} ${reply.error.next_step}`, gone: reply.error.code === "not_found" }
            : { wrong: "" };
      // An unchanged answer changes nothing on screen.
      setFile((before) => (JSON.stringify(before) === JSON.stringify(next) ? before : next));
    },
    [session, id],
  );

  useEffect(() => {
    const look = () => {
      if (document.visibilityState === "visible" && wanted.current) void show(wanted.current);
    };
    const timer = setInterval(look, LOOK_EVERY_MS);
    window.addEventListener("focus", look);
    return () => {
      clearInterval(timer);
      window.removeEventListener("focus", look);
    };
  }, [show]);

  // What is on screen is read again when the project is, so that it never shows an older folder.
  const openNow = useRef(open);
  openNow.current = open;
  // biome-ignore lint/correctness/useExhaustiveDependencies: `project` changes when the folder was read again.
  useEffect(() => {
    void list(TOP);
    for (const path of openNow.current) void list(path);
    if (wanted.current) void show(wanted.current);
  }, [project, list, show]);

  // The file that the chat's agent works on. It is opened further down.
  const views = useContext(ViewsContext);
  const followed = useSyncExternalStore(
    views?.shown.subscribe ?? nothing,
    views ? () => views.shown.state().file : none,
  );

  // The program is what the user asked for, so it is open before anything else, and in sight.
  // It is looked for once, and this comes before the effect below, which then has nothing to do.
  const looked = useRef(false);
  useEffect(() => {
    const listed = folders.get(TOP);
    // Typed text that is not saved, or the file the agent works on, goes first.
    if (looked.current || followed || picked.has(id) || unsavedFiles(id).size > 0 || !listed || wrong(listed)) return;
    // A result may name a file that is no longer there.
    const recorded = programOf(project.artifacts);
    let path = listed.entries.some((e) => e.name === recorded?.split("/")[0]) ? recorded : undefined;
    path ??= programIn(listed.entries);
    if (!path && listed.entries.some((e) => e.name === FIRMWARE && e.kind === "folder" && e.path)) {
      const inside = folders.get(FIRMWARE);
      if (!inside) {
        void list(FIRMWARE);
        return;
      }
      if (!wrong(inside)) path = programIn(inside.entries);
    }
    looked.current = true;
    if (!path) return;
    const above = foldersAbove(path);
    setOpen((before) => new Set([...before, ...above]));
    for (const folder of above) void list(folder);
    void show(path);
  }, [folders, followed, project, id, list, show]);

  // openform's own records are folded away until asked for.
  const [records, setRecords] = useState(false);

  // Something to read is shown at once, so that the screen does not start empty.
  const top = folders.get(TOP);
  useEffect(() => {
    if (wanted.current || !top || wrong(top)) return;
    // What was open before, or has text that is not saved, comes first.
    const before = lastOpen.get(id) ?? (unsavedFiles(id).values().next().value as ProjectPath | undefined);
    if (before) {
      void show(before);
      return;
    }
    const readable = top.entries.filter((e) => e.kind === "file" && e.path);
    const first = readable.find((e) => /^readme/i.test(e.name)) ?? readable[0];
    if (first?.path) void show(first.path);
  }, [top, show, id]);

  // The file that the chat's agent works on is opened, with the folders above it.
  useEffect(() => {
    if (!followed) return;
    // Only the agent's writing moves the view to a file by itself.
    written = followed.path;
    const steps = followed.path.split("/").slice(0, -1);
    const above = steps.map((_, i) => steps.slice(0, i + 1).join("/") as ProjectPath);
    setOpen((before) => new Set([...before, ...above]));
    for (const path of [TOP, ...above]) void list(path);
    void show(followed.path as ProjectPath);
  }, [followed, list, show]);

  const toggle = (path: ProjectPath) => {
    const next = new Set(open);
    if (!next.delete(path)) {
      next.add(path);
      void list(path);
    }
    setOpen(next);
  };

  const unsaved = unsavedFiles(id);
  // The list marks files with unsaved text, so it is drawn again when one gets or loses it.
  const [, setMarks] = useState(0);
  const marked = useCallback(() => setMarks((n) => n + 1), []);

  const rows = (path: string, depth: number) => {
    const read = folders.get(path);
    const inset = { paddingLeft: `${depth * 0.875 + 0.5}rem` };
    if (!read || wrong(read)) {
      return (
        <li style={inset} className="py-1 text-xs text-muted-foreground">
          {read ? visible(read.wrong) : "Reading…"}
        </li>
      );
    }
    if (read.entries.length === 0) {
      return (
        <li style={inset} className="py-1 text-xs text-muted-foreground">
          Empty
        </li>
      );
    }
    const folded = path === TOP && read.entries.some(isRecords);
    return (
      <>
        {(folded && !records ? read.entries.filter((e) => !isRecords(e)) : read.entries).map((entry) => (
          <Entry
            key={entry.name}
            at={entry.path && `file-${entry.path}`}
            entry={entry}
            inset={inset}
            open={entry.path !== undefined && open.has(entry.path)}
            chosen={entry.path !== undefined && entry.path === chosen}
            unsaved={entry.path !== undefined && unsaved.has(entry.path)}
            press={() => {
              if (!entry.path) return;
              if (entry.kind === "folder") toggle(entry.path);
              else {
                picked.add(id);
                void show(entry.path);
              }
            }}
          >
            {entry.kind === "folder" && entry.path && open.has(entry.path) && <ul>{rows(entry.path, depth + 1)}</ul>}
          </Entry>
        ))}
        {read.left_out > 0 && (
          <li style={inset} className="py-1 text-xs text-muted-foreground">
            {read.left_out} more are not listed
          </li>
        )}
        {folded && (
          <li>
            <Button
              variant="ghost"
              size="sm"
              style={inset}
              className="w-full justify-start gap-1.5 rounded-md font-normal text-muted-foreground"
              aria-expanded={records}
              onClick={() => setRecords(!records)}
            >
              <ChevronRightIcon aria-hidden className={records ? "rotate-90" : ""} />
              {records ? "Hide record folders" : "Show record folders"}
            </Button>
          </li>
        )}
      </>
    );
  };

  return (
    <div className="flex h-full min-h-0 flex-col gap-3 @2xl:flex-row">
      <nav aria-label="Project files" className="flex max-h-48 shrink-0 flex-col gap-2 @2xl:max-h-none @2xl:w-56">
        <ul className="min-h-0 flex-1 overflow-auto">{rows(TOP, 0)}</ul>
        <p id="project-folder" className="sr-only">
          {folder}
        </p>
        <Button variant="ghost" size="sm" className="justify-start rounded-md" onClick={() => void copy()}>
          <CopyIcon aria-hidden />
          {copied ? "Copied" : "Copy folder path"}
        </Button>
      </nav>
      <Open
        key={chosen}
        file={file}
        path={chosen}
        writable={opened.access.mode === "read_write"}
        saved={(now) => {
          saves.current += 1;
          if (wanted.current === now.path) setFile(now);
        }}
        reread={() => {
          if (wanted.current) void show(wanted.current);
          void list(TOP);
        }}
        marked={marked}
      />
    </div>
  );
}

function Entry({
  at,
  entry,
  inset,
  open,
  chosen,
  unsaved,
  press,
  children,
}: {
  /** The `data-show` that the agent's cursor finds it by. */
  at: string | undefined;
  entry: FileEntry;
  inset: { paddingLeft: string };
  open: boolean;
  chosen: boolean;
  unsaved: boolean;
  press: () => void;
  children?: React.ReactNode;
}) {
  const folder = entry.kind === "folder";
  const held = entry.path === undefined;
  const Icon = held ? LockIcon : folder ? FolderIcon : entry.kind === "file" ? FileTextIcon : FileIcon;
  const why = held ? WHY[entry.withheld ?? "other"] : undefined;
  return (
    <li>
      <Button
        variant="ghost"
        size="sm"
        style={inset}
        className="w-full justify-start gap-1.5 rounded-md font-normal aria-[current=true]:bg-muted aria-disabled:text-muted-foreground aria-disabled:opacity-60"
        aria-expanded={folder && !held ? open : undefined}
        aria-current={chosen ? "true" : undefined}
        aria-disabled={held || undefined}
        title={why}
        data-show={at}
        onClick={press}
      >
        <ChevronRightIcon aria-hidden className={folder && !held ? (open ? "rotate-90" : "") : "invisible"} />
        <Icon aria-hidden className="text-muted-foreground" />
        <span className="truncate">{visible(entry.name)}</span>
        {unsaved && (
          <>
            <span aria-hidden className="ml-auto size-1.5 shrink-0 rounded-full bg-primary" />
            <span className="sr-only">, not saved</span>
          </>
        )}
        {why && <span className="sr-only">, {why}</span>}
      </Button>
      {children}
    </li>
  );
}

type OpenProps = {
  file: Read<ProjectFile> | undefined;
  path: ProjectPath | undefined;
  writable: boolean;
  /** Takes the file as a save left it. */
  saved: (file: ProjectFile) => void;
  reread: () => void;
  marked: () => void;
};

/** Screen text ends its lines with `\n` alone, and has no mark at its start. */
const typed = (text: string) => text.replace(/^\uFEFF/, "").replace(/\r\n/g, "\n");
/** How a file on disk is written, to write it the same way again. */
const writtenAs = (disk: string) => ({ crlf: disk.includes("\r\n"), bom: disk.startsWith("\uFEFF") });
const asBefore = ({ text, crlf, bom }: Draft) => {
  const ends = crlf ? text.replace(/\n/g, "\r\n") : text;
  return bom ? `\uFEFF${ends}` : ends;
};

function Open({ file, path, writable, saved, reread, marked }: OpenProps) {
  const { session, opened } = useProject();
  const id = opened.project.manifest.id;
  const [draft, setDraft] = useState<Draft | undefined>(() => (path ? readDraft(id, path) : undefined));
  const [editing, setEditing] = useState(draft !== undefined);
  const [comparing, setComparing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState<string>();

  const found = file && !wrong(file) ? file : undefined;
  const disk = found?.text;
  const current = disk === undefined ? undefined : typed(disk);
  const gone = wrong(file) && file.gone === true;
  // Hidden characters are shown as codes, and codes must not be saved in their place.
  const hidden = current !== undefined && visible(current) !== current;
  // The editor knows one kind of line ending, so a save would change lines nobody touched.
  const mixed = disk?.includes("\r\n") === true && /(^|[^\r])\n/.test(disk);
  const unfit = hidden || mixed;
  const editable = writable && found?.revision !== undefined && !unfit;

  const keep = useCallback(
    (next: Draft | undefined) => {
      if (!path) return;
      const had = readDraft(id, path) !== undefined;
      // Only text that differs from what it started from is worth keeping.
      const worth = next && next.text !== next.base ? next : undefined;
      keepDraft(id, path, worth);
      if (next) typedLast.set(`${id}\n${path}`, next.text);
      else typedLast.delete(`${id}\n${path}`);
      setDraft(next);
      if (had !== (worth !== undefined)) marked();
    },
    [id, path, marked],
  );

  // The file on disk moved on. Without typing of one's own, the new text is taken.
  // With it, both are kept and the user picks.
  const moved = draft !== undefined && ((found !== undefined && found.revision !== draft.revision) || gone);
  const changed = draft !== undefined && draft.text !== draft.base;
  useEffect(() => {
    if (!moved || !draft) return;
    if (found?.revision !== undefined && current !== undefined && !unfit && (!changed || draft.text === current)) {
      keep({ text: current, base: current, revision: found.revision, ...writtenAs(disk ?? "") });
    } else if (!changed) {
      keep(undefined);
      setEditing(false);
    }
  }, [moved, changed, draft, found, current, disk, unfit, keep]);
  const conflict = moved && changed && draft.text !== current;

  /** `over` is the file that is there now, which the user chose to save over. */
  const save = async (over?: { revision: string | undefined }) => {
    if (!path || !draft || saving) return;
    setSaving(true);
    setFailed(undefined);
    const text = asBefore(draft);
    const revision = over ? over.revision : draft.revision;
    const reply = await session.ask({
      command: "write_file",
      args: {
        project_id: id,
        path,
        text,
        ...(revision === undefined ? {} : { based_on: revision as Revision }),
      },
    });
    setSaving(false);
    if (reply.result === "done" && reply.answer.answer === "project_file" && reply.answer.value.revision) {
      // What was typed while it was on its way is still not saved.
      const latest = typedLast.get(`${id}\n${path}`) ?? draft.text;
      saved(reply.answer.value);
      keep({ ...draft, text: latest, base: draft.text, revision: reply.answer.value.revision });
      return;
    } else if (reply.result === "failed" && reply.error.code !== "conflict") {
      setFailed(`${reply.error.message} ${reply.error.next_step}`);
    }
    reread();
  };

  // Ctrl or Cmd S saves the file also when the text does not have the focus. The editor keeps its own.
  const saveOpen = useRef(save);
  saveOpen.current = save;
  const savable = editing && changed && !conflict;
  useEffect(() => {
    if (!savable) return;
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey || e.key.toLowerCase() !== "s") return;
      e.preventDefault();
      void saveOpen.current();
    };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, [savable]);

  const start = () => {
    if (current === undefined || found?.revision === undefined) return;
    const fresh = { text: current, base: current, revision: found.revision, ...writtenAs(disk ?? "") };
    keep(readDraft(id, path as string) ?? fresh);
    setEditing(true);
  };
  const stop = () => {
    keep(undefined);
    setEditing(false);
    setComparing(false);
    setFailed(undefined);
  };

  const typing = useTyped(`${id}\n${path}`, current, gone, useActivity() !== undefined);
  const programmer = useRoles()("code");
  // Who did not say they program is asked once per file, so that Edit is not pressed by accident.
  const [asking, setAsking] = useState(false);

  const said = (words: string) => (
    <div className="grid min-h-40 flex-1 place-items-center p-6 text-center text-muted-foreground">
      <p>{words}</p>
    </div>
  );
  const open = editing && draft !== undefined;
  return (
    <section aria-label="Open file" className="mx-auto flex min-h-64 w-full max-w-3xl min-w-0 flex-1 flex-col">
      {path === undefined ? (
        said("Pick a file to read it.")
      ) : (
        <>
          <header className="flex flex-wrap items-center gap-2 px-4 py-2">
            <h2 className="min-w-0 flex-1 truncate font-mono text-xs">{visible(path)}</h2>
            {path.endsWith(".ino") && (
              <span className="flex flex-wrap items-center justify-end">
                <OpenIn only="arduino" />
              </span>
            )}
            {open ? (
              <>
                <span role="status" className={cn("text-xs", changed ? "text-status-warn" : "text-muted-foreground")}>
                  {saving
                    ? "Saving…"
                    : !changed
                      ? "Saved"
                      : draftLasts(id, path)
                        ? `Not saved yet. Press Save or ${MOD}S.`
                        : "Not saved, and lost if openform closes"}
                </span>
                <Button variant="ghost" size="sm" onClick={stop}>
                  {changed ? "Discard changes" : "Done"}
                </Button>
                <Button size="sm" disabled={!changed || conflict || saving} onClick={() => void save()}>
                  Save
                </Button>
              </>
            ) : (
              <>
                {found && <span className="text-xs text-muted-foreground">{size(found.size)}</span>}
                {editable &&
                  (programmer ? (
                    <Button variant="secondary" size="sm" onClick={start}>
                      Edit
                    </Button>
                  ) : (
                    <Popover open={asking} onOpenChange={setAsking}>
                      <PopoverTrigger render={<Button variant="secondary" size="sm" />}>Edit</PopoverTrigger>
                      <PopoverContent align="end" aria-label="Edit by hand">
                        <p className="text-muted-foreground">
                          The AI can change this for you in the chat. A change by hand can stop things from working.
                        </p>
                        <div className="flex justify-end gap-1">
                          <Button variant="ghost" size="sm" onClick={() => setAsking(false)}>
                            Leave it
                          </Button>
                          <Button
                            variant="secondary"
                            size="sm"
                            onClick={() => {
                              setAsking(false);
                              start();
                            }}
                          >
                            Edit it myself
                          </Button>
                        </div>
                      </PopoverContent>
                    </Popover>
                  ))}
              </>
            )}
          </header>
          {open && conflict && (
            <div role="alert" className="flex flex-wrap items-center gap-2 px-4 py-2 text-xs text-status-warn">
              <p className="min-w-48 flex-1">
                {gone
                  ? "This file was removed after you started editing it."
                  : "An agent or another program changed this file after you started editing it."}
              </p>
              {current !== undefined && (
                <Button variant="ghost" size="sm" aria-pressed={comparing} onClick={() => setComparing(!comparing)}>
                  Compare
                </Button>
              )}
              {(gone || editable) && (
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={saving}
                  onClick={() => void save({ revision: found?.revision })}
                >
                  {gone ? "Save it again" : "Save mine over it"}
                </Button>
              )}
            </div>
          )}
          {failed && (
            <p role="alert" className="px-4 py-2 text-xs text-destructive">
              {visible(failed)}
            </p>
          )}
          {open ? (
            comparing && conflict && current !== undefined ? (
              <Compare from={current} to={draft.text} />
            ) : (
              <Suspense fallback={said("Reading…")}>
                <Editor
                  fresh={justWritten(path)}
                  text={draft.text}
                  name={path}
                  change={(text) => keep({ ...draft, text })}
                  save={() => void (!conflict && changed && save())}
                />
              </Suspense>
            )
          ) : !file ? (
            said("Reading…")
          ) : wrong(file) ? (
            said(visible(file.wrong))
          ) : file.withheld ? (
            said(`${WHY[file.withheld]}, so it is not shown.`)
          ) : file.binary || file.text === undefined ? (
            said("This file is not text, so it is not shown.")
          ) : file.text === "" ? (
            said("This file is empty.")
          ) : (
            <Text text={typing?.text ?? file.text} marks={typing?.marks} path={path} />
          )}
          {found?.cut && (
            <p className="px-4 py-2 text-xs text-status-warn">
              Only the first {size(found.cap)} of this file are shown.
            </p>
          )}
          {!open && writable && found?.text !== undefined && !editable && !found.cut && (
            <p className="px-4 py-2 text-xs text-muted-foreground">
              {hidden
                ? "It has hidden characters, so it cannot be edited here."
                : mixed
                  ? "It mixes two kinds of line ending, so it cannot be edited here."
                  : "openform does not save this file."}
            </p>
          )}
        </>
      )}
    </section>
  );
}

/** What saving over the file would change: its lines marked -, one's own marked +. */
function Compare({ from, to }: { from: string; to: string }) {
  return (
    <section
      aria-label="Differences"
      // biome-ignore lint/a11y/noNoninteractiveTabindex: text that scrolls must be reachable by keyboard.
      tabIndex={0}
      className="min-h-0 flex-1 overflow-auto px-4 pb-4 font-mono text-xs leading-5"
    >
      {diff(from, to).map((line, i) => (
        <pre
          // biome-ignore lint/suspicious/noArrayIndexKey: the lines have no names, and are never moved.
          key={i}
          className={line.mark === "+" ? "bg-muted" : line.mark === "-" ? "text-muted-foreground line-through" : ""}
        >
          {line.mark === "…" ? "…" : `${line.mark} ${visible(line.text)}`}
        </pre>
      ))}
    </section>
  );
}

/** How long an agent's change takes to be typed out, in steps of this many milliseconds. */
const STEP_MS = 60;
const STEPS = 30;
/** Each file as it was last on screen, also while another view was in its place. */
const lastSeen = new Map<string, string>();

/**
 * The text as it is shown while an agent works: the lines that it has just written
 * come in one after another, marked. The AI programs hand openform a change once it
 * is written, not letter by letter, so this follows right behind the file.
 */
function useTyped(file: string, text: string | undefined, gone: boolean, live: boolean) {
  const [typed, setTyped] = useState<{ lines: Line[]; added: number; count: number }>();
  useLayoutEffect(() => {
    // A file that is not there yet starts from nothing.
    if (gone) lastSeen.set(file, "");
    if (text === undefined) return;
    const old = lastSeen.get(file);
    lastSeen.set(file, text);
    if (old === undefined || old === text) return;
    if (!live) return setTyped(undefined);
    const lines = diff(old, text, Infinity).filter((l) => l.mark !== "-");
    const added = lines.filter((l) => l.mark === "+").length;
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    setTyped(added ? { lines, added, count: still ? added : 1 } : undefined);
  }, [file, text, gone]);
  const running = typed !== undefined && typed.count < typed.added;
  useEffect(() => {
    if (!running) return;
    const tick = setInterval(
      () => setTyped((t) => t && { ...t, count: Math.min(t.added, t.count + Math.ceil(t.added / STEPS)) }),
      STEP_MS,
    );
    return () => clearInterval(tick);
  }, [running]);
  if (!typed || text === undefined) return undefined;
  let left = typed.count;
  const shown = typed.lines.filter((l) => l.mark !== "+" || left-- > 0);
  const marks = shown.flatMap((l, at) => (l.mark === "+" ? [at] : []));
  return { text: shown.map((l) => l.text).join("\n"), marks };
}

/** The file's text with the number of each line. */
function Text({ text, path, marks }: { text: string; path: string; marks?: number[] | undefined }) {
  const newest = useRef<HTMLDivElement>(null);
  const last = marks?.at(-1);
  // The line that is being written stays in sight.
  useEffect(() => {
    if (last !== undefined) newest.current?.scrollIntoView({ block: "nearest" });
  }, [last]);
  const shown = visible(text.replace(/\r\n/g, "\n"));
  const lines = shown.endsWith("\n") ? shown.slice(0, -1) : shown;
  const count = lines.split("\n").length;
  const language = languageOf(path, lines);
  // Prose wraps to the width there is. Without one row for each line, numbers would not line up.
  const prose = /\.(md|markdown|txt)$/i.test(path);
  // Who does not program can ask about the line they point at. Wrapped text has no lines to point at.
  const programmer = useRoles()("code");
  const pointable = !programmer && !prose;
  const [pointed, setPointed] = useState<number>();
  // The line stays while its explanation is open.
  const [held, setHeld] = useState<number>();
  const at = held ?? pointed;
  const line = at !== undefined && at < count ? at : undefined;
  /** What the request is about: the words that are marked, or else the line pointed at. */
  const quoted = (at: number) => {
    const marked = window.getSelection()?.toString().trim();
    const words = marked || lines.split("\n")[at] || "";
    const where = marked ? `this part of ${visible(path)}` : `line ${at + 1} of ${visible(path)}`;
    return { where, words: words.replace(/^/gm, "> ") };
  };
  /** The marked words, or else the line, with its neighbours to go by. */
  const around = (at: number) => {
    const all = lines.split("\n");
    const marked = window.getSelection()?.toString().trim();
    const near = all.slice(Math.max(0, at - 8), at + 9);
    near[Math.min(at, 8)] = `>> ${all[at] ?? ""}`;
    return `File: ${visible(path)}\n${near.join("\n")}${marked ? `\nThe part to explain:\n${marked}` : ""}`;
  };
  const plain = <pre className={prose ? "min-w-0 break-words whitespace-pre-wrap" : "min-w-0"}>{lines}</pre>;
  return (
    <div
      className="min-h-0 flex-1 overflow-auto px-4 pb-4 font-mono text-xs leading-5"
      // biome-ignore lint/a11y/noNoninteractiveTabindex: text that scrolls must be reachable by keyboard.
      tabIndex={0}
      // The agent's cursor finds the file it reads by this, and counts its lines.
      data-reading={path}
      data-lines={count}
    >
      <div
        className="relative flex gap-4"
        onPointerMove={(e) => {
          if (!pointable) return;
          const box = e.currentTarget.getBoundingClientRect();
          setPointed(Math.floor((e.clientY - box.top) / (box.height / count)));
        }}
        onPointerLeave={() => setPointed(undefined)}
      >
        {/* Without one row for each line, a mark would not sit on its line. */}
        {!prose &&
          marks?.map((at) => (
            <div
              key={at}
              ref={at === last ? newest : undefined}
              aria-hidden="true"
              data-testid="new-line"
              className="pointer-events-none absolute inset-x-0 h-5 bg-primary/15"
              style={{ top: `${at * 1.25}rem` }}
            />
          ))}
        {!prose && (
          <pre aria-hidden="true" className="text-right text-muted-foreground select-none">
            {Array.from({ length: count }, (_, i) => i + 1).join("\n")}
          </pre>
        )}
        {language ? (
          <Suspense fallback={plain}>
            <Coloured code={lines} language={language} wrap={prose} />
          </Suspense>
        ) : (
          plain
        )}
        {pointable && line !== undefined && (
          <div
            className="absolute right-0 flex h-5 items-center gap-0.5 rounded-md bg-popover font-sans shadow-md ring-1 ring-foreground/10"
            style={{ top: `${line * 1.25}rem` }}
          >
            <ExplainLine
              key={line}
              line={line}
              code={() => around(line)}
              onOpenChange={(open) => setHeld(open ? line : undefined)}
            />
            <PutInChat
              bare
              label={() => "Edit"}
              about={`line ${line + 1}`}
              look={{ size: "xs", className: "h-5" }}
              text={() => {
                const { where, words } = quoted(line);
                return `Change ${where}:\n${words}\n\nWhat I want instead: `;
              }}
            />
          </div>
        )}
      </div>
    </div>
  );
}
