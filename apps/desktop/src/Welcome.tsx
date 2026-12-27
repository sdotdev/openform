import { Button, Input, Label } from "@openform/ui";
import { useEffect, useRef, useState } from "react";
import { ArmDrawing } from "./ArmDrawing";
import { Problem } from "./Problem";
import { readRecent } from "./recent";
import type { Session, SessionState } from "./session";

export type PickFolder = () => Promise<string | null>;

/** A folder name from a project name, that every system takes. */
const folderName = (name: string) => {
  const folder = name
    .trim()
    .toLowerCase()
    // What Windows refuses in a name, and spaces, which get in the way in a terminal.
    .replace(/[<>:"/\\|?*\s]+/g, "-")
    .replace(/^[-.]+|[-.]+$/g, "");
  // Names that Windows keeps for devices, also with an ending such as "con.v2".
  return /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/.test(folder) ? `project-${folder}` : folder;
};

/** `name` inside `folder`, with the separator that `folder` already uses. */
const inside = (folder: string, name: string) =>
  `${folder.replace(/[\\/]+$/, "")}${folder.includes("\\") ? "\\" : "/"}${name}`;

function FolderField({
  id,
  label,
  value,
  onChange,
  pickFolder,
  hint,
}: {
  hint?: string;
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
  const [name, setName] = useState("");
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

  return (
    <div className="mx-auto grid min-h-full max-w-6xl content-center items-center gap-10 px-6 py-8 lg:grid-cols-[minmax(0,1fr)_24rem]">
      <div>
        <h1 ref={title} tabIndex={-1} className="text-3xl font-semibold tracking-tight text-balance">
          Your product runs before it exists.
        </h1>
        <p className="mt-2 text-muted-foreground">Start a project, or open one. Your files stay on this computer.</p>
        <ArmDrawing />
      </div>
      <div className="grid gap-6">
        <Problem error={state.error} />
        <form
          aria-labelledby="create-title"
          className="grid content-start gap-3 glass rounded-md border p-4"
          onSubmit={(e) => {
            e.preventDefault();
            void session.create(newFolder.trim(), name.trim());
          }}
        >
          <h2 id="create-title" className="text-base font-medium">
            Create a project
          </h2>
          <div className="grid gap-1.5">
            <Label htmlFor="name">Name</Label>
            <Input
              id="name"
              value={name}
              onChange={(e) => {
                setName(e.target.value);
                if (typed === "") setTyped(undefined);
              }}
              autoComplete="off"
              required
            />
          </div>
          <FolderField
            id="new-folder"
            label="Folder for the new project"
            value={newFolder}
            onChange={setTyped}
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
          <Button type="submit" disabled={state.busy !== undefined}>
            Create
          </Button>
        </form>
        <form
          aria-labelledby="open-title"
          className="grid content-start gap-3 px-4"
          onSubmit={(e) => {
            e.preventDefault();
            void session.open(folder.trim());
          }}
        >
          <h2 id="open-title" className="text-base font-medium">
            Open a project
          </h2>
          <FolderField id="folder" label="Project folder" value={folder} onChange={setFolder} pickFolder={pickFolder} />
          <Button type="submit" variant="outline" disabled={state.busy !== undefined}>
            Open
          </Button>
          {recent.length > 0 && (
            <div>
              <h3 className="text-muted-foreground">Opened lately</h3>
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
        </form>
      </div>
      <div className="flex items-center gap-3 text-muted-foreground lg:col-span-2">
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
