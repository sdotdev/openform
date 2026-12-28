import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  Input,
  Label,
} from "@openform/ui";
import { Box, ChevronRight, FolderOpen, Plus } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import AIComposer from "@/components/kokonutui/ai-composer";
import EmptyState from "@/components/kokonutui/empty-state";
import { folderName } from "./names";
import { forget, IDEA, keep, onForgotten, read } from "./own";
import { Problem } from "./Problem";
import { readRecent } from "./recent";
import type { Session, SessionState } from "./session";
import { readPicture } from "./twin/picture";

export type PickFolder = () => Promise<string | null>;

/** A project's card on this screen. */
const CARD =
  "h-full w-full flex-col items-start justify-start gap-1 rounded-2xl border-border bg-card p-3 text-left whitespace-normal dark:border-border dark:bg-card";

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

/** The model as it was last drawn, or a plain box where it never was. */
function Picture({ of }: { of?: string }) {
  const picture = of ? readPicture(of) : "";
  return (
    <span
      aria-hidden="true"
      className="paper mb-1 grid aspect-[5/3] w-full place-items-center rounded-lg bg-background"
    >
      {picture ? (
        <img src={picture} alt="" className="size-full object-contain" />
      ) : (
        <Box className="size-6 text-muted-foreground" />
      )}
    </span>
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
  // The box keeps its own text, so it is made again when the idea is forgotten.
  const [round, setRound] = useState(0);
  useEffect(
    () =>
      onForgotten(IDEA, () => {
        setIdea("");
        setRound((n) => n + 1);
      }),
    [],
  );
  const form = useRef<HTMLFormElement>(null);
  const [opening, setOpening] = useState(false);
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
    // Asked again, as a quick press comes before the first answer.
    const usual = parent || (await projectsFolder().catch(() => ""));
    const place = usual || (await pickFolder().catch(() => setNoPlace(true)));
    if (place) await session.createExample(place);
  };

  const busy = state.busy !== undefined;
  const openFolder = (
    <Button type="button" variant={recent.length ? "ghost" : "secondary"} onClick={() => setOpening(true)}>
      <FolderOpen aria-hidden />
      Open a folder
    </Button>
  );
  const noPlaceSays = (
    <p role="alert" className="text-status-warn empty:hidden">
      {noPlace && "The folder chooser did not open, so there is no place for the copy yet. Try again."}
    </p>
  );

  return (
    <div className="mx-auto flex w-full max-w-[1000px] flex-col gap-6 px-6 pt-10 pb-8">
      <div className="mx-auto grid w-full max-w-[720px] gap-3">
        <h1 ref={title} tabIndex={-1} className="text-center text-[22px] font-semibold tracking-tight text-balance">
          What do you want to make?
        </h1>
        <Problem error={state.error} />
        <form
          ref={form}
          aria-label="Start a project"
          className="grid gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            void make();
          }}
        >
          <AIComposer
            key={round}
            className="composer-glow max-w-none py-0"
            label="What do you want to make?"
            inputId="idea"
            placeholder="A macropad, a plant that asks for water, a lid that lifts itself"
            defaultValue={idea}
            canAttach={false}
            allowEmpty={name.trim() !== ""}
            keepOnSubmit
            disabled={busy}
            status="ready"
            onValueChange={(value) => {
              setIdea(value);
              keep(IDEA, value);
              if (typed === "") setTyped(undefined);
            }}
            onSubmit={() => form.current?.requestSubmit()}
          />
          <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1 px-1 text-xs text-muted-foreground">
            <details
              className="min-w-0 open:basis-full"
              open={details}
              onToggle={(e) => setDetails(e.currentTarget.open)}
            >
              <summary className="cursor-pointer">Name and folder</summary>
              <div className="grid gap-3 pt-3 text-sm text-foreground">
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
            <p className="min-w-0 truncate" title={newFolder}>
              {newFolder ? `Send makes a new project. Saves to ${newFolder}` : "Your files stay on this computer."}
            </p>
          </div>
        </form>
      </div>
      {recent.length > 0 ? (
        <section aria-labelledby="recent" className="grid gap-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 id="recent" className="font-medium">
              Recent projects
            </h2>
            {openFolder}
          </div>
          {noPlaceSays}
          <ul className="grid grid-cols-[repeat(auto-fill,minmax(220px,1fr))] gap-3">
            {recent.map((r) => (
              <li key={r.folder} className="grid">
                <Button type="button" variant="outline" className={CARD} onClick={() => void session.open(r.folder)}>
                  <Picture of={r.folder} />
                  <span className="font-medium">{r.name}</span>
                  <span className="text-xs break-all text-muted-foreground">{r.folder}</span>
                </Button>
              </li>
            ))}
            <li className="grid">
              <Button type="button" variant="outline" className={CARD} disabled={busy} onClick={() => void example()}>
                <Picture />
                <span className="font-medium">Example desk arm</span>
                <span className="flex items-center gap-0.5 text-xs text-primary-ink">
                  It hits its own lid
                  <ChevronRight aria-hidden className="size-3" />
                </span>
                <span className="text-xs text-muted-foreground">No account or internet needed</span>
              </Button>
            </li>
          </ul>
        </section>
      ) : (
        <div className="mx-auto grid w-full max-w-[720px] gap-2">
          <EmptyState
            label="Projects"
            count={0}
            title="No projects yet"
            description="Describe something above, or start from one of these."
            className="max-w-none"
            actions={
              <>
                <Button type="button" variant="inverse" disabled={busy} onClick={() => void example()}>
                  <Plus aria-hidden />
                  Open an example
                </Button>
                {openFolder}
              </>
            }
          />
          <p className="text-center text-xs text-muted-foreground">
            The example is a desk arm that hits its own lid. It needs no account and no internet.
          </p>
          {noPlaceSays}
        </div>
      )}
      <Dialog open={opening} onOpenChange={setOpening}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Open a folder</DialogTitle>
            <DialogDescription>A project folder that is already on this computer.</DialogDescription>
          </DialogHeader>
          <form
            aria-label="Open a project"
            className="grid gap-3"
            onSubmit={(e) => {
              e.preventDefault();
              setOpening(false);
              void session.open(folder.trim());
            }}
          >
            <FolderField
              id="folder"
              label="Project folder"
              value={folder}
              onChange={setFolder}
              pickFolder={pickFolder}
            />
            <Button type="submit" disabled={busy}>
              Open
            </Button>
          </form>
        </DialogContent>
      </Dialog>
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
