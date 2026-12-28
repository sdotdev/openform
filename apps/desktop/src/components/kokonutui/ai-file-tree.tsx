// @ts-nocheck: from a component registry, which does not use our stricter options.
"use client";

// Edited for openform:
// - palette classes and hex colours replaced by theme tokens
// - popLayout removed, the content policy refuses the style tag it adds
// - the demo run removed

/**
 * @author: @kokonutui
 * @description: AI File Tree
 * @version: 1.0.0
 * @date: 2026-12-07
 * @license: MIT
 * @website: https://kokonutui.com
 * @github: https://github.com/kokonut-labs/kokonutui
 */

import {
  ChevronRight,
  FileCode2,
  FileJson,
  FileText,
  Folder,
  FolderOpen,
} from "lucide-react";
import { AnimatePresence, MotionConfig, motion } from "motion/react";
import { type ComponentProps, useEffect, useRef, useState } from "react";
import { cn } from "@openform/ui/lib/utils";

export type FileChangeStatus = "added" | "modified" | "deleted" | "renamed";

export interface ChangedFile {
  /** The file's path from the project root, e.g. `app/checkout/page.tsx`. */
  path: string;
  status: FileChangeStatus;
  additions: number;
  deletions: number;
  /** True while the agent is still writing the file. */
  writing?: boolean;
}

export interface AIFileTreeProps
  extends Omit<ComponentProps<"div">, "children" | "onSelect"> {
  /** The files the agent changed. */
  files: ChangedFile[];
  /** The selected file's path. */
  selected?: string | null;
  /** Called with a file's path when it is picked. */
  onSelect?: (path: string) => void;
  className?: string;
}

const EASE_OUT = [0.23, 1, 0.32, 1] as const;
const INDENT = 14;

interface DirNode {
  kind: "dir";
  /** One or more path segments: single-child folders are joined. */
  name: string;
  path: string;
  children: TreeNode[];
}
interface FileNode {
  kind: "file";
  name: string;
  file: ChangedFile;
}
type TreeNode = DirNode | FileNode;

/** Builds the tree, folders first, and joins folders that hold one folder. */
function buildTree(files: ChangedFile[]): TreeNode[] {
  const root: DirNode = { kind: "dir", name: "", path: "", children: [] };
  for (const file of files) {
    const parts = file.path.split("/");
    let dir = root;
    parts.slice(0, -1).forEach((part, i) => {
      const path = parts.slice(0, i + 1).join("/");
      let next = dir.children.find(
        (c): c is DirNode => c.kind === "dir" && c.path === path
      );
      if (!next) {
        next = { kind: "dir", name: part, path, children: [] };
        dir.children.push(next);
      }
      dir = next;
    });
    dir.children.push({ kind: "file", name: parts.at(-1) ?? file.path, file });
  }

  const compact = (node: TreeNode): TreeNode => {
    if (node.kind === "file") {
      return node;
    }
    let dir = node;
    while (dir.children.length === 1 && dir.children[0].kind === "dir") {
      const only = dir.children[0];
      dir = { ...only, name: `${dir.name}/${only.name}` };
    }
    const children = dir.children.map(compact).sort((a, b) => {
      if (a.kind !== b.kind) {
        return a.kind === "dir" ? -1 : 1;
      }
      return a.name.localeCompare(b.name);
    });
    return { ...dir, children };
  };

  // The root itself is never joined: its folders are the tree's top rows.
  return root.children.map(compact).sort((a, b) => {
    if (a.kind !== b.kind) {
      return a.kind === "dir" ? -1 : 1;
    }
    return a.name.localeCompare(b.name);
  });
}

const totals = (
  node: TreeNode
): { add: number; del: number; writing: boolean } => {
  if (node.kind === "file") {
    return {
      add: node.file.additions,
      del: node.file.deletions,
      writing: Boolean(node.file.writing),
    };
  }
  return node.children.map(totals).reduce(
    (sum, t) => ({
      add: sum.add + t.add,
      del: sum.del + t.del,
      writing: sum.writing || t.writing,
    }),
    { add: 0, del: 0, writing: false }
  );
};

const BADGE: Record<FileChangeStatus, { letter: string; className: string }> = {
  added: { letter: "A", className: "text-status-ok "},
  modified: { letter: "M", className: "text-status-info "},
  deleted: { letter: "D", className: "text-destructive "},
  renamed: { letter: "R", className: "text-primary-ink "},
};

/** A tint per file type, so the tree reads at a glance. */
function iconOf(name: string) {
  const ext = name.split(".").at(-1) ?? "";
  if (ext === "tsx" || ext === "jsx") {
    return { Icon: FileCode2, tint: "text-status-info "};
  }
  if (ext === "ts" || ext === "js") {
    return { Icon: FileCode2, tint: "text-status-info "};
  }
  if (ext === "json") {
    return { Icon: FileJson, tint: "text-primary-ink "};
  }
  if (ext === "css") {
    return { Icon: FileCode2, tint: "text-primary-ink "};
  }
  return { Icon: FileText, tint: "text-muted-foreground "};
}

/** ↑ and ↓ move between rows while focus is inside the tree. */
function useArrowKeys() {
  const ref = useRef<HTMLUListElement>(null);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const list = ref.current;
      if (
        !list?.contains(document.activeElement) ||
        (event.key !== "ArrowDown" && event.key !== "ArrowUp")
      ) {
        return;
      }
      const rows = [...list.querySelectorAll<HTMLElement>("[data-row]")];
      const at = rows.indexOf(document.activeElement as HTMLElement);
      const next = rows[at + (event.key === "ArrowDown" ? 1 : -1)];
      if (next) {
        event.preventDefault();
        next.focus();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);
  return ref;
}

export default function AIFileTree({
  files,
  selected: selectedProp,
  onSelect,
  className,
  ...props
}: AIFileTreeProps) {
  const [ownSelected, setOwnSelected] = useState<string | null>(null);
  const selected = selectedProp === undefined ? ownSelected : selectedProp;
  const tree = buildTree(files);
  const all = files.reduce(
    (sum, f) => ({ add: sum.add + f.additions, del: sum.del + f.deletions }),
    { add: 0, del: 0 }
  );
  const writing = files.find((f) => f.writing);
  const list = useArrowKeys();
  // Out of 1 while nothing has changed, so neither side of the bar fills.
  const lines = Math.max(1, all.add + all.del);

  const select = (path: string) => {
    setOwnSelected(path);
    onSelect?.(path);
  };

  return (
    <MotionConfig reducedMotion="user">
      <div
        data-state={writing ? "writing" : "done"}
        {...props}
        className={cn(
  "w-full max-w-sm rounded-[22px] bg-foreground/[0.035] p-1 ring-1 ring-border ",
          className
        )}
      >
        <div className="overflow-hidden rounded-[18px] bg-card shadow-[0_1px_2px_rgb(0_0_0/0.04),0_12px_32px_-16px_rgb(0_0_0/0.18)] ring-1 ring-border dark:shadow-[inset_0_1px_0_rgb(255_255_255/0.06),0_12px_32px_-16px_rgb(0_0_0/0.7)] ">
          <div className="relative flex h-11 items-center gap-2 px-3.5">
            <span className="font-medium text-[13.5px] text-foreground ">
              Changed files
            </span>
            <span className="text-[12.5px] text-muted-foreground tabular-nums ">
              {files.length}
            </span>
            <span className="ml-auto flex gap-1.5 font-mono text-[11.5px] tabular-nums">
              {all.add > 0 ? (
                <span className="text-status-ok ">
                  +{all.add}
                </span>
              ) : null}
              {all.del > 0 ? (
                <span className="text-destructive ">
                  −{all.del}
                </span>
              ) : null}
            </span>
            {/* Added against removed, as one bar along the header's edge. */}
            <span
              aria-hidden="true"
              className="absolute inset-x-0 bottom-0 flex h-px bg-foreground/[0.06] "
            >
              <span
                className="h-full bg-gradient-to-r from-status-ok to-status-ok transition-[width] duration-500 ease-[cubic-bezier(0.23,1,0.32,1)]"
                style={{ width: `${(all.add / lines) * 100}%` }}
              />
              <span
                className="h-full bg-gradient-to-r from-destructive to-destructive transition-[width] duration-500 ease-[cubic-bezier(0.23,1,0.32,1)]"
                style={{ width: `${(all.del / lines) * 100}%` }}
              />
            </span>
          </div>
          <ul className="px-1.5 py-1.5" ref={list}>
            <Nodes
              depth={0}
              nodes={tree}
              onSelect={select}
              selected={selected}
            />
          </ul>
          <div className="flex h-9 items-center gap-3 border-border border-t px-3.5 text-[11.5px] text-muted-foreground ">
            <span className="min-w-0 truncate">
              {writing ? (
                <Shimmer>{`Writing ${writing.path.split("/").at(-1)}`}</Shimmer>
              ) : (
                `${files.length} ${files.length === 1 ? "file" : "files"} changed`
              )}
            </span>
            <span className="ml-auto hidden shrink-0 items-center gap-1.5 sm:flex [@media(pointer:coarse)]:hidden">
              <Kbd>↑</Kbd>
              <Kbd>↓</Kbd>
              move
              <Kbd>↵</Kbd>
              open
            </span>
          </div>
        </div>
        <p aria-live="polite" className="sr-only">
          {writing ? `Writing ${writing.path}` : ""}
        </p>
      </div>
    </MotionConfig>
  );
}

function Nodes({
  nodes,
  depth,
  selected,
  onSelect,
}: {
  nodes: TreeNode[];
  depth: number;
  selected: string | null;
  onSelect: (path: string) => void;
}) {
  return (
    <AnimatePresence initial={false}>
      {nodes.map((node) =>
        node.kind === "dir" ? (
          <Dir
            depth={depth}
            key={`d:${node.path}`}
            node={node}
            onSelect={onSelect}
            selected={selected}
          />
        ) : (
          <File
            depth={depth}
            key={`f:${node.file.path}`}
            node={node}
            onSelect={onSelect}
            selected={selected === node.file.path}
          />
        )
      )}
    </AnimatePresence>
  );
}

const rowEnter = {
  initial: { opacity: 0, height: 0 },
  animate: { opacity: 1, height: "auto" },
  exit: { opacity: 0, height: 0 },
  transition: { duration: 0.28, ease: EASE_OUT },
} as const;

function Dir({
  node,
  depth,
  selected,
  onSelect,
}: {
  node: DirNode;
  depth: number;
  selected: string | null;
  onSelect: (path: string) => void;
}) {
  const [open, setOpen] = useState(true);
  const sum = totals(node);
  return (
    <motion.li {...rowEnter} className="list-none overflow-hidden">
      <button
        aria-expanded={open}
        className="flex h-7 w-full items-center gap-1.5 rounded-lg pr-2 text-left text-[13px] text-foreground outline-hidden transition-colors duration-150 hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring/40 "
        data-row=""
        onClick={() => setOpen((o) => !o)}
        style={{ paddingLeft: 6 + depth * INDENT }}
        type="button"
      >
        <ChevronRight
          aria-hidden="true"
          className={cn(
  "size-3 shrink-0 text-muted-foreground transition-transform duration-200 ease-[cubic-bezier(0.23,1,0.32,1)]",
            open && "rotate-90"
          )}
        />
        {open ? (
          <FolderOpen
            aria-hidden="true"
            className="size-3.5 shrink-0 fill-muted-foreground/15 text-muted-foreground "
          />
        ) : (
          <Folder
            aria-hidden="true"
            className="size-3.5 shrink-0 fill-muted-foreground/15 text-muted-foreground "
          />
        )}
        <span className="min-w-0 truncate" title={node.name}>
          {node.name}
        </span>
        {open ? null : <Counts add={sum.add} del={sum.del} />}
        {!open && sum.writing ? <WritingDot /> : null}
      </button>
      <AnimatePresence initial={false}>
        {open ? (
          <motion.ul
            animate={{ height: "auto", opacity: 1 }}
            className="relative overflow-hidden"
            exit={{ height: 0, opacity: 0 }}
            initial={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.25, ease: EASE_OUT }}
          >
            {/* Indent guide */}
            <span
              aria-hidden="true"
              className="absolute top-0 bottom-1 w-px bg-gradient-to-b from-border to-transparent "
              style={{ left: 11.5 + depth * INDENT }}
            />
            <Nodes
              depth={depth + 1}
              nodes={node.children}
              onSelect={onSelect}
              selected={selected}
            />
          </motion.ul>
        ) : null}
      </AnimatePresence>
    </motion.li>
  );
}

function File({
  node,
  depth,
  selected,
  onSelect,
}: {
  node: FileNode;
  depth: number;
  selected: boolean;
  onSelect: (path: string) => void;
}) {
  const { file } = node;
  const badge = BADGE[file.status];
  const { Icon, tint } = iconOf(node.name);
  return (
    <motion.li {...rowEnter} className="list-none overflow-hidden">
      <button
        aria-current={selected ? "true" : undefined}
        className={cn(
  "relative isolate flex h-7 w-full items-center gap-1.5 overflow-hidden rounded-lg pr-2 text-left text-[13px] outline-hidden transition-colors duration-150 focus-visible:ring-2 focus-visible:ring-ring/40",
          selected
            ? "bg-primary/[0.08] text-foreground ring-1 ring-ring/15 ring-inset "
            : "text-muted-foreground hover:bg-muted "
        )}
        data-row=""
        data-state={file.writing ? "writing" : file.status}
        onClick={() => onSelect(file.path)}
        style={{ paddingLeft: 6 + depth * INDENT + 15 }}
        type="button"
      >
        {file.writing ? <Sweep /> : null}
        <Icon
          aria-hidden="true"
          className={cn(
            "size-3.5 shrink-0",
            file.status === "deleted"
              ? "text-muted-foreground "
              : tint
          )}
        />
        <span
          className={cn(
            "min-w-0 truncate",
            file.status === "deleted" &&
  "text-muted-foreground line-through decoration-border "
          )}
          title={node.name}
        >
          {node.name}
        </span>
        {file.writing ? <WritingDot /> : null}
        <Counts add={file.additions} del={file.deletions} />
        <span
          className={cn(
            "w-3 shrink-0 text-center font-mono font-semibold text-[10.5px]",
            badge.className
          )}
        >
          {badge.letter}
        </span>
      </button>
    </motion.li>
  );
}

/** + and − counts with a five-square bar, like a diffstat. */
function Counts({ add, del }: { add: number; del: number }) {
  const total = add + del;
  // Bigger changes fill more squares, split between added and removed.
  const filled = total === 0 ? 0 : Math.min(5, Math.ceil(total / 12));
  const greens = total === 0 ? 0 : Math.round((add / total) * filled);
  const reds = filled - greens;
  return (
    <span className="ml-auto flex shrink-0 items-center gap-2 pl-2">
      <span className="flex gap-1 font-mono text-[11px] tabular-nums">
        {add > 0 ? (
          <span className="text-status-ok ">+{add}</span>
        ) : null}
        {del > 0 ? (
          <span className="text-destructive ">−{del}</span>
        ) : null}
      </span>
      <span aria-hidden="true" className="flex gap-[2px]">
        {Array.from({ length: 5 }, (_, i) => (
          <span
            className={cn(
              "size-[6px] rounded-[1.5px] transition-colors duration-300",
              i < greens && "bg-status-ok ",
              i >= greens &&
                i < greens + reds &&
  "bg-destructive ",
              i >= greens + reds && "bg-accent "
            )}
            // biome-ignore lint/suspicious/noArrayIndexKey: fixed five squares
            key={i}
          />
        ))}
      </span>
    </span>
  );
}

function WritingDot() {
  return (
    <motion.span
      animate={{ opacity: [0.35, 1, 0.35] }}
      aria-label="Writing"
      className="size-1.5 shrink-0 rounded-full bg-gradient-to-br from-primary to-primary shadow-[0_0_6px_color-mix(in_srgb,var(--primary)_70%,transparent)]"
      role="img"
      transition={{
        duration: 1,
        ease: "easeInOut",
        repeat: Number.POSITIVE_INFINITY,
      }}
    />
  );
}

/** A violet light that passes along the row while the agent writes it. */
function Sweep() {
  return (
    <motion.span
      animate={{ transform: "translateX(100%)" }}
      aria-hidden="true"
      className="absolute inset-0 -z-10 bg-gradient-to-r from-transparent via-primary/[0.12] to-transparent "
      initial={{ transform: "translateX(-100%)" }}
      transition={{
        duration: 1.4,
        ease: [0.65, 0, 0.35, 1],
        repeat: Number.POSITIVE_INFINITY,
      }}
    />
  );
}

function Kbd({ children }: { children: string }) {
  return (
    <span
      aria-hidden="true"
      className="flex h-[18px] min-w-[18px] items-center justify-center rounded-[5px] bg-card px-1 font-sans text-[10.5px] text-muted-foreground shadow-[0_0_0_1px_rgb(0_0_0/0.08),0_1px_0_rgb(0_0_0/0.08)] dark:shadow-[0_0_0_1px_rgb(255_255_255/0.08),inset_0_1px_0_rgb(255_255_255/0.06)]"
    >
      {children}
    </span>
  );
}

/** Sweeps a light across text while it runs; off for reduced motion. */
function Shimmer({ children }: { children: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el || window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      return;
    }
    const sweep = el.animate(
      [{ backgroundPosition: "100% 0" }, { backgroundPosition: "0% 0" }],
      { duration: 1600, iterations: Number.POSITIVE_INFINITY, easing: "linear" }
    );
    return () => sweep.cancel();
  }, []);
  return (
    <span
      className="bg-[length:250%_100%] bg-[position:100%_0] bg-clip-text text-transparent [--base:var(--muted-foreground)] [background-image:linear-gradient(90deg,var(--base)_38%,#8b5cf6_50%,var(--base)_62%)] dark:[--base:var(--muted-foreground)] dark:[background-image:linear-gradient(90deg,var(--base)_38%,#c4b5fd_50%,var(--base)_62%)]"
      ref={ref}
    >
      {children}
    </span>
  );
}
