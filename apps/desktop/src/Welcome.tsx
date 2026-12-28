import { Button, Input, Label } from "@openform/ui";
import { useEffect, useRef, useState } from "react";
import { folderName } from "./names";
import { forget, IDEA, keep, onForgotten, read } from "./own";
import { Problem } from "./Problem";
import { readRecent } from "./recent";
import type { Session, SessionState } from "./session";

export type PickFolder = () => Promise<string | null>;

/** `name` inside `folder`, with the separator that `folder` already uses. */
const inside = (folder: string, name: string) =>
  `${folder.replace(/[\\/]+$/, "")}${folder.includes("\\") ? "\\" : "/"}${name}`;

/** A project name from what the user wrote: its first few words. */
const nameFrom = (idea: string) => {
  const words = idea
    .replace(/[^\p{L}\p{N}\s-]/gu, " ")
    .trim()
    .replace(/^(a|an|the)\s+/i, "")
    .split(/\s+/)
    .slice(0, 4)
    .join(" ");
  return words.charAt(0).toUpperCase() + words.slice(1);
};

function FolderField({
  id,
  label,
  value,
  onChange,
  pickFolder,
  hint,
  onInvalid,
}: {
  hint?: string;
  onInvalid?: () => void;
  id: string;
  label: string;
  value: string;
  onChange: (folder: string) => void;
  pickFolder: PickFolder;
}) {
  const [problem, setProblem] = useState("");
  const choose = async () => {
    setProblem("");
    try {
      const folder = await pickFolder();
      if (folder) onChange(folder);
    } catch {
      setProblem("The folder chooser did not open. Type the full path instead.");
    }
  };
  return (
    <div className="grid gap-1.5">
      <Label htmlFor={id}>{label}</Label>
      <div className="flex gap-2">
        <Input
          id={id}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          aria-describedby={hint ? `${id}-hint` : undefined}
          onInvalid={onInvalid}
          autoComplete="off"
          required
        />
        <Button type="button" variant="outline" onClick={choose} aria-label={`Choose a folder: ${label}`}>
          Choose…
        </Button>
      </div>
      {hint && (
        <p id={`${id}-hint`} className="text-xs text-muted-foreground">
          {hint}
        </p>
      )}
      <p role="alert" className="text-status-warn empty:hidden">
        {problem}
      </p>
    </div>
  );
}

export function Welcome({
  session,
  state,
  status,
  onRetry,
  pickFolder,
  returning,
  projectsFolder,
}: {
  projectsFolder: () => Promise<string>;
  /** True when a project was just closed. */
  returning: boolean;
  session: Session;
  state: SessionState;
  status: { text: string; failed: boolean };
  onRetry: () => void;
  pickFolder: PickFolder;
}) {
  // Kept as it is typed, so that opening something else does not lose it.
  const [idea, setIdea] = useState(() => read(IDEA));
  useEffect(() => onForgotten(IDEA, () => setIdea("")), []);
  const [named, setNamed] = useState<string>();
  const name = named ?? nameFrom(idea);
  const [details, setDetails] = useState(false);
  const title = useRef<HTMLHeadingElement>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: only when this screen appears.
  useEffect(() => {
    if (returning) title.current?.focus();
  }, []);
  // Where the new project goes: a folder named after it, until the user types a path.
  const [parent, setParent] = useState("");
  // An emptied field stays empty, so that a new path is not typed behind the old
  // one. The next change of the name fills it in again.
  const [typed, setTyped] = useState<string>();
  // biome-ignore lint/correctness/useExhaustiveDependencies: asked once.
  useEffect(() => {
    // Without an answer the field stays empty, and the user says where.
    projectsFolder().then(
      (folder) => setParent((now) => now || (folder ?? "")),
      () => {},
    );
  }, []);
  const slug = folderName(name);
  const newFolder = typed ?? (parent && slug ? inside(parent, slug) : "");
  const [folder, setFolder] = useState("");
  const [recent, setRecent] = useState(readRecent);
  // biome-ignore lint/correctness/useExhaustiveDependencies: read again when a project opens or closes.
  useEffect(() => setRecent(readRecent()), [state.opened]);
  const quiet = !state.busy && !status.failed && status.text !== "Starting…";

  const make = async () => {
    const words = idea.trim();
    await session.create(newFolder.trim(), name.trim());
    // The sentence becomes the brief, so that it is kept and can be changed.
    if (words && session.getState().opened) {
      session.type(words);
      // From here the Brief keeps it.
      forget(IDEA);
      void session.save();
    }
  };

  const [noPlace, setNoPlace] = useState(false);
  const example = async () => {
    setNoPlace(false);
    // The folder for projects is not known on every computer. Then the user says where.
    const place = parent || (await pickFolder().catch(() => setNoPlace(true)));
    if (place) await session.createExample(place);
  };

  return (
    <div className="mx-auto grid min-h-full w-full max-w-2xl content-center gap-6 px-6 py-8">
      <h1 ref={title} tabIndex={-1} className="text-center text-3xl font-semibold tracking-tight text-balance">
        What do you want to make?
      </h1>
      <Problem error={state.error} />
      <form
        aria-label="Start a project"
        className="grid gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          void make();
        }}
      >
        <div className="rounded-2xl border border-input bg-card p-3 has-[textarea:focus-visible]:outline-2 has-[textarea:focus-visible]:outline-ring focus-within:border-ring">
          <label htmlFor="idea" className="sr-only">
            What do you want to make?
          </label>
          <textarea
            id="idea"
            data-ring="outer"
            rows={3}
            value={idea}
            onChange={(e) => {
              setIdea(e.target.value);
              keep(IDEA, e.target.value);
              if (typed === "") setTyped(undefined);
            }}
            onKeyDown={(e) => {
              if (e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing) return;
              e.preventDefault();
              e.currentTarget.form?.requestSubmit();
            }}
            placeholder="A lamp that turns on when I sit down"
            className="w-full resize-none bg-transparent px-1 text-base"
          />
          <div className="flex items-center justify-between gap-3">
            <p className="min-w-0 truncate text-muted-foreground" title={newFolder}>
              {newFolder ? `Saves to ${newFolder}` : "Your files stay on this computer."}
            </p>
            <Button type="submit" disabled={state.busy !== undefined}>
              Start making
            </Button>
          </div>
        </div>
        <details open={details} onToggle={(e) => setDetails(e.currentTarget.open)}>
          <summary className="cursor-pointer text-muted-foreground">Name and folder</summary>
          <div className="grid gap-3 pt-3">
            <div className="grid gap-1.5">
              <Label htmlFor="name">Name</Label>
              <Input
                id="name"
                value={name}
                onChange={(e) => {
                  setNamed(e.target.value || undefined);
                  if (typed === "") setTyped(undefined);
                }}
                onInvalid={() => setDetails(true)}
                autoComplete="off"
                required
              />
            </div>
            <FolderField
              id="new-folder"
              label="Folder for the new project"
              value={newFolder}
              onChange={setTyped}
              onInvalid={() => setDetails(true)}
              pickFolder={async () => {
                // The chosen folder is where the project's own folder goes.
                const chosen = await pickFolder();
                if (chosen) {
                  setParent(chosen);
                  setTyped(undefined);
                }
                return null;
              }}
              hint="Filled in from the name, and made if it is not there. Choose… picks where it goes."
            />
          </div>
        </details>
      </form>
      {recent.length > 0 && (
        <div>
          <h2 className="text-muted-foreground">Opened lately</h2>
          <ul className="mt-1">
            {recent.map((r) => (
              <li key={r.folder}>
                <Button
                  type="button"
                  variant="ghost"
                  className="h-auto w-full justify-start py-1.5 text-left whitespace-normal"
                  onClick={() => void session.open(r.folder)}
                >
                  <span className="min-w-0">
                    <span className="block font-medium">{r.name}</span>
                    <span className="block text-xs break-all text-muted-foreground">{r.folder}</span>
                  </span>
                </Button>
              </li>
            ))}
          </ul>
        </div>
      )}
      <section
        aria-labelledby="example"
        className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-border px-4 py-3"
      >
        <div className="min-w-0 flex-1 basis-72">
          <h2 id="example" className="font-medium">
            Or start with an example
          </h2>
          <p id="example-says" className="text-muted-foreground">
            A desk arm that hits its own lid. Run it, see where, and let openform find a fix. It needs no account and no
            internet.
          </p>
          <p role="alert" className="text-status-warn empty:hidden">
            {noPlace && "The folder chooser did not open, so there is no place for the copy yet. Try again."}
          </p>
        </div>
        <Button
          type="button"
          variant="outline"
          aria-describedby="example-says"
          disabled={state.busy !== undefined}
          onClick={() => void example()}
        >
          Open the desk arm
        </Button>
      </section>
      <details>
        <summary className="cursor-pointer text-muted-foreground">Open a folder</summary>
        <form
          aria-label="Open a project"
          className="grid gap-3 pt-3"
          onSubmit={(e) => {
            e.preventDefault();
            void session.open(folder.trim());
          }}
        >
          <FolderField id="folder" label="Project folder" value={folder} onChange={setFolder} pickFolder={pickFolder} />
          <Button type="submit" variant="outline" disabled={state.busy !== undefined}>
            Open
          </Button>
        </form>
      </details>
      <div className="flex items-center justify-center gap-3 text-muted-foreground">
        {/* That all is well needs no line on screen. The version is in Settings. */}
        <p id="status" role="status" className={quiet ? "sr-only" : undefined}>
          {state.busy ?? status.text}
        </p>
        {status.failed && (
          <Button id="retry" variant="outline" size="sm" onClick={onRetry}>
            Try again
          </Button>
        )}
      </div>
    </div>
  );
}
