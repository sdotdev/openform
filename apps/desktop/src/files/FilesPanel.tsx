// Code and files: the project's folder on the left, the file that is open beside it. It only reads.

import type { FileEntry, FolderList, ProjectFile, ProjectPath, Withheld } from "@openform/contracts";
import { Button } from "@openform/ui";
import { ChevronRightIcon, CopyIcon, FileIcon, FileTextIcon, FolderIcon, LockIcon } from "lucide-react";
import { lazy, Suspense, useCallback, useEffect, useRef, useState } from "react";
import { OpenIn } from "../cad/OpenIn";
import { useProject } from "../context";
import { visible } from "../sessions/visible";
import { languageOf } from "./language";
import { FIRMWARE, foldersAbove, isRecords, picked, programIn, programOf } from "./program";

const Coloured = lazy(() => import("./Coloured"));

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

/** The top folder has no path. */
const TOP = "";

type Read<T> = T | { wrong: string };
const wrong = <T,>(read: Read<T> | undefined): read is { wrong: string } =>
  typeof read === "object" && read !== null && "wrong" in read;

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
      wanted.current = path;
      setChosen(path);
      setFile(undefined);
      const reply = await session.ask({ command: "read_file", args: { project_id: id, path } });
      if (wanted.current !== path) return;
      setFile(
        reply.result === "done" && reply.answer.answer === "project_file"
          ? reply.answer.value
          : { wrong: reply.result === "failed" ? `${reply.error.message} ${reply.error.next_step}` : "" },
      );
    },
    [session, id],
  );

  // What is on screen is read again when the project is, so that it never shows an older folder.
  const openNow = useRef(open);
  openNow.current = open;
  // biome-ignore lint/correctness/useExhaustiveDependencies: `project` changes when the folder was read again.
  useEffect(() => {
    void list(TOP);
    for (const path of openNow.current) void list(path);
    if (wanted.current) void show(wanted.current);
  }, [project, list, show]);

  // The program is what the user asked for, so it is open before anything else, and in sight.
  // It is looked for once, and this comes before the effect below, which then has nothing to do.
  const looked = useRef(false);
  useEffect(() => {
    const listed = folders.get(TOP);
    if (looked.current || picked.has(id) || !listed || wrong(listed)) return;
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
  }, [folders, project, id, list, show]);

  // openform's own records are folded away until asked for.
  const [records, setRecords] = useState(false);

  // Something to read is shown at once, so that the screen does not start empty.
  const top = folders.get(TOP);
  useEffect(() => {
    if (wanted.current || !top || wrong(top)) return;
    const readable = top.entries.filter((e) => e.kind === "file" && e.path);
    const first = readable.find((e) => /^readme/i.test(e.name)) ?? readable[0];
    if (first?.path) void show(first.path);
  }, [top, show]);

  const toggle = (path: ProjectPath) => {
    const next = new Set(open);
    if (!next.delete(path)) {
      next.add(path);
      void list(path);
    }
    setOpen(next);
  };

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
            entry={entry}
            inset={inset}
            open={entry.path !== undefined && open.has(entry.path)}
            chosen={entry.path !== undefined && entry.path === chosen}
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
      <Open file={file} path={chosen} />
    </div>
  );
}

function Entry({
  entry,
  inset,
  open,
  chosen,
  press,
  children,
}: {
  entry: FileEntry;
  inset: { paddingLeft: string };
  open: boolean;
  chosen: boolean;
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
        onClick={press}
      >
        <ChevronRightIcon aria-hidden className={folder && !held ? (open ? "rotate-90" : "") : "invisible"} />
        <Icon aria-hidden className="text-muted-foreground" />
        <span className="truncate">{visible(entry.name)}</span>
        {why && <span className="sr-only">, {why}</span>}
      </Button>
      {children}
    </li>
  );
}

function Open({ file, path }: { file: Read<ProjectFile> | undefined; path: ProjectPath | undefined }) {
  const said = (words: string) => (
    <div className="grid min-h-40 flex-1 place-items-center p-6 text-center text-muted-foreground">
      <p>{words}</p>
    </div>
  );
  return (
    <section aria-label="Open file" className="mx-auto flex min-h-64 w-full max-w-3xl min-w-0 flex-1 flex-col">
      {path === undefined ? (
        said("Pick a file to read it.")
      ) : (
        <>
          <header className="flex items-center gap-2 px-4 py-2">
            <h2 className="min-w-0 flex-1 truncate font-mono text-xs">{visible(path)}</h2>
            {path.endsWith(".ino") && (
              <span className="flex flex-wrap items-center justify-end">
                <OpenIn only="arduino" />
              </span>
            )}
            {file && !wrong(file) && <span className="text-xs text-muted-foreground">{size(file.size)}</span>}
          </header>
          {!file ? (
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
            <Text text={file.text} path={path} />
          )}
          {file && !wrong(file) && file.cut && (
            <p className="px-4 py-2 text-xs text-status-warn">
              Only the first {size(file.cap)} of this file are shown.
            </p>
          )}
        </>
      )}
    </section>
  );
}

/** The file's text with the number of each line. */
function Text({ text, path }: { text: string; path: string }) {
  const shown = visible(text.replace(/\r\n/g, "\n"));
  const lines = shown.endsWith("\n") ? shown.slice(0, -1) : shown;
  const count = lines.split("\n").length;
  const language = languageOf(path, lines);
  // Prose wraps to the width there is. Without one row for each line, numbers would not line up.
  const prose = /\.(md|markdown|txt)$/i.test(path);
  const plain = <pre className={prose ? "min-w-0 break-words whitespace-pre-wrap" : "min-w-0"}>{lines}</pre>;
  return (
    // biome-ignore lint/a11y/noNoninteractiveTabindex: text that scrolls must be reachable by keyboard.
    <div className="min-h-0 flex-1 overflow-auto px-4 pb-4 font-mono text-xs leading-5" tabIndex={0}>
      <div className="flex gap-4">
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
      </div>
    </div>
  );
}
