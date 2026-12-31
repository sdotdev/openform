import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  horizon,
  Input,
  Label,
  PixelField,
} from "@openform/ui";
import { BoxLayered, ChevronRight, FolderOpenLayered, GiftLayered, Pencil, Trash as Trash2 } from "@openform/ui/icons";
import { lazy, Suspense, useEffect, useRef, useState } from "react";
import AIComposer from "@/components/kokonutui/ai-composer";
import { setDue } from "./due";
import { folderName, namedProject, without } from "./names";
import { forget, IDEA, keep, onForgotten, read, TAB } from "./own";
import { Problem } from "./Problem";
import { forgetRecent, readRecent } from "./recent";
import type { Session, SessionState } from "./session";
import { readPicture } from "./twin/picture";
import { useVoice, VoiceBar, VoiceButtons } from "./voice/Voice";

const Surprise = lazy(() => import("./features/opening/Surprise"));

export type PickFolder = () => Promise<string | null>;

/** A project's card on this screen. */
const CARD = "h-full w-full min-w-0 flex-col items-start justify-start gap-1 rounded-2xl p-2 pb-3 text-left";

// The light at the foot of the screen, dimmer behind recent projects.
const LIGHT = horizon(0.75, 0.42);
const DIM = horizon(0.4, 0.42);

/** `name` inside `folder`, with the separator that `folder` already uses. */
const inside = (folder: string, name: string) =>
  `${folder.replace(/[\\/]+$/, "")}${folder.includes("\\") ? "\\" : "/"}${name}`;

/** A project name from what the user wrote: its first few words. */
const nameFrom = (idea: string) => {
  // The thing itself: "Design a small desk lamp with a …" is a "Small desk lamp".
  const words = idea
    .replace(/[^\p{L}\p{N}\s-]/gu, " ")
    .trim()
    .replace(/^(?:(?:please|can you|could you|i want|design|make|build|create|me|a|an|the)\s+)+/i, "")
    .replace(/\s+(?:with|that|which|run|for|and|to)\s.*$/is, "")
    .split(/\s+/)
    .slice(0, 4)
    .join(" ")
    // A name cut at four words does not end on "an" or "of".
    .replace(/(?:\s+(?:a|an|the|of|on|in|at|my|your))+$/i, "");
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
    <span aria-hidden="true" className="mb-1 grid aspect-[5/3] w-full place-items-center rounded-xl bg-card">
      {picture ? (
        <img src={picture} alt="" className="size-full object-contain" />
      ) : (
        <BoxLayered aria-hidden className="size-7" />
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
  /** The recent project that openform asks about before it deletes it. */
  const [doomed, setDoomed] = useState<ReturnType<typeof readRecent>[number]>();
  const [deleting, setDeleting] = useState(false);
  const [notDeleted, setNotDeleted] = useState("");
  const keepIt = useRef<HTMLButtonElement>(null);
  const [recent, setRecent] = useState(readRecent);
  // biome-ignore lint/correctness/useExhaustiveDependencies: read again when a project opens or closes.
  useEffect(() => setRecent(readRecent()), [state.opened]);
  // "@" and a recent project's name sends the words there, in place of making a new one.
  const sources = recent
    .filter((r, at) => recent.findIndex((other) => other.name === r.name) === at)
    .map((r) => ({ id: r.folder, label: r.name, kind: "doc" as const, detail: r.folder }));
  const target = namedProject(idea, sources);
  const send = async (words: string, to: { id: string; label: string }) => {
    if (!(await session.open(to.id))) return;
    const rest = without(words, to.label);
    const opened = session.getState().opened;
    // This press was the Send, so its chat sends them on.
    if (rest && opened) setDue(opened.project.manifest.id, { words: rest, into: true });
    forget(IDEA);
  };
  const quiet = !state.busy && !status.failed && status.text !== "Starting…";
  // Dictation only: a call needs a project and its agent.
  const voice = useVoice({
    box: "idea",
    draft: idea,
    type: (words) => {
      setIdea(words);
      keep(IDEA, words);
    },
    focus: () => document.getElementById("idea")?.focus(),
  });
  const listening = voice.mode === "dictating" || voice.mode === "finishing";

  const make = async () => {
    const words = idea.trim();
    // A new product opens on its Brief, not on the tab that was open last.
    if (words) keep(TAB, "brief");
    await session.create(newFolder.trim(), name.trim());
    // The sentence becomes the brief, so that it is kept and can be changed, and
    // the chat sends it to the AI: the press on this screen was the Send.
    const made = session.getState().opened;
    if (words && made) {
      session.type(words);
      // From here the Brief keeps it.
      forget(IDEA);
      void session.save();
      setDue(made.project.manifest.id, { words });
    }
  };

  const [surprise, setSurprise] = useState(false);
  const [noPlace, setNoPlace] = useState(false);
  const example = async (which?: string) => {
    setNoPlace(false);
    // The folder for projects is not known on every computer. Then the user says where.
    // Asked again, as a quick press comes before the first answer.
    const usual = parent || (await projectsFolder().catch(() => ""));
    const place = usual || (await pickFolder().catch(() => setNoPlace(true)));
    if (!place) return;
    // It is there to be looked at, whatever view the last project was left in.
    keep(TAB, "view3d");
    await session.createExample(place, which);
  };

  const [noChooser, setNoChooser] = useState(false);
  const open = async () => {
    setNoChooser(false);
    // Closing the chooser changes nothing.
    const chosen = await pickFolder().catch(() => setNoChooser(true));
    if (chosen) await session.open(chosen);
  };

  const remove = async ({ folder, name, id }: ReturnType<typeof readRecent>[number]) => {
    setDeleting(true);
    setNotDeleted("");
    const reply = await session.ask({ command: "delete_project", args: { folder, name, ...(id && { id }) } });
    setDeleting(false);
    if (reply.result === "failed") {
      setNotDeleted(`${reply.error.message} ${reply.error.next_step}`);
      return;
    }
    forgetRecent(folder);
    setRecent(readRecent());
    setDoomed(undefined);
    title.current?.focus();
  };

  const busy = state.busy !== undefined;
  const openFolder = (
    <Button type="button" variant="ghost" disabled={busy} onClick={() => void open()}>
      <FolderOpenLayered aria-hidden className="size-5" />
      Open a folder
    </Button>
  );
  const noPlaceSays = (
    <p role="alert" className="text-status-warn empty:hidden">
      {noPlace && "The folder chooser did not open, so there is no place for the copy yet. Try again."}
      {noChooser && "The folder chooser did not open. Try again."}
    </p>
  );

  return (
    // It fills the window and does not scroll, unless the window is very small.
    <div className="relative isolate h-full overflow-hidden">
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 bottom-0 -z-10 h-40 text-primary opacity-80"
      >
        <PixelField density={recent.length > 0 ? DIM : LIGHT} cell={4} />
      </div>
      <div className="h-full overflow-y-auto">
        <div className="mx-auto flex min-h-full w-full max-w-[960px] flex-col justify-center gap-8 px-6 py-6">
          <div className="mx-auto grid w-full max-w-[680px] gap-4">
            <h1 ref={title} tabIndex={-1} className="text-center text-3xl font-semibold tracking-tight text-balance">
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
              <VoiceBar voice={voice} />
              <AIComposer
                key={round}
                // Grey while the words may still change.
                className={`max-w-none py-0 [&>div]:bg-transparent [&>div]:p-0 ${listening ? "[&_.text-foreground]:text-muted-foreground" : ""}`}
                tools={<VoiceButtons voice={voice} disabled={busy} calls={false} />}
                readOnly={listening}
                label="What do you want to make?"
                inputId="idea"
                placeholder="A macropad, a plant that asks for water, a lid that lifts itself"
                value={idea}
                canAttach={false}
                allowEmpty={name.trim() !== ""}
                keepOnSubmit
                disabled={busy || listening}
                status="ready"
                onValueChange={(value) => {
                  setIdea(value);
                  keep(IDEA, value);
                  if (typed === "") setTyped(undefined);
                }}
                sources={sources}
                onSubmit={(message) => {
                  const to = message.sources[0];
                  if (to) void send(message.text, to);
                  else form.current?.requestSubmit();
                }}
              />
              <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1 px-1 text-xs text-muted-foreground">
                <details
                  className="min-w-0 open:basis-full"
                  open={details}
                  onToggle={(e) => setDetails(e.currentTarget.open)}
                >
                  <summary className="flex cursor-pointer items-center gap-1.5">
                    <Pencil aria-hidden className="size-3.5" />
                    Name and folder
                  </summary>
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
                  {target
                    ? `Opens ${target.label}`
                    : newFolder
                      ? `Saves to ${newFolder}`
                      : "Your files stay on this computer."}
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
              <ul className="-mx-2 grid grid-cols-3 gap-2 md:grid-cols-6">
                {recent.map((r) => (
                  <li key={r.folder} className="group relative grid min-w-0">
                    <Button
                      type="button"
                      variant="ghost"
                      className={CARD}
                      title={r.folder}
                      onClick={() => void session.open(r.folder)}
                    >
                      <Picture of={r.folder} />
                      <span className="max-w-full truncate px-1 font-medium">{r.name}</span>
                    </Button>
                    <Button
                      type="button"
                      variant="secondary"
                      size="icon-sm"
                      className="absolute top-3 right-3 opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
                      aria-label={`Delete ${r.name}`}
                      title="Delete"
                      disabled={busy}
                      onClick={() => {
                        setNotDeleted("");
                        setDoomed(r);
                      }}
                    >
                      <Trash2 aria-hidden />
                    </Button>
                  </li>
                ))}
                <li className="grid">
                  <Button type="button" variant="ghost" className={CARD} disabled={busy} onClick={() => void example()}>
                    <Picture />
                    <span className="px-1 font-medium">Example desk arm</span>
                    <span className="flex items-center gap-0.5 px-1 text-xs text-primary-ink">
                      It hits its own lid
                      <ChevronRight aria-hidden className="size-3" />
                    </span>
                  </Button>
                </li>
              </ul>
            </section>
          ) : (
            <div className="-mt-4 grid justify-items-center gap-2">
              <div className="flex flex-wrap justify-center gap-2">
                <Button
                  type="button"
                  variant="secondary"
                  disabled={busy}
                  title="Makes one of the examples that come with openform. No account or internet needed."
                  onClick={() => setSurprise(true)}
                >
                  <GiftLayered aria-hidden className="size-5" />
                  Surprise me
                </Button>
                {openFolder}
              </div>
              {noPlaceSays}
            </div>
          )}
          {surprise && (
            <Suspense fallback={null}>
              <Surprise
                onClose={() => setSurprise(false)}
                onPicked={(which) => {
                  setSurprise(false);
                  void example(which);
                }}
              />
            </Suspense>
          )}
          <Dialog open={doomed !== undefined} onOpenChange={(open) => !open && !deleting && setDoomed(undefined)}>
            <DialogContent initialFocus={keepIt}>
              <DialogHeader>
                <DialogTitle>Delete {doomed?.name}?</DialogTitle>
                <DialogDescription>
                  This deletes its folder and everything in it from this computer, also files openform did not make. It
                  cannot be undone.
                </DialogDescription>
              </DialogHeader>
              <p className="rounded-lg bg-muted px-2 py-1.5 font-mono text-xs break-all">{doomed?.folder}</p>
              <p role="alert" className="text-status-warn empty:hidden">
                {notDeleted}
              </p>
              <DialogFooter>
                <Button ref={keepIt} variant="ghost" disabled={deleting} onClick={() => setDoomed(undefined)}>
                  Keep it
                </Button>
                <Button variant="destructive" disabled={deleting} onClick={() => doomed && void remove(doomed)}>
                  {deleting ? "Deleting…" : "Delete"}
                </Button>
              </DialogFooter>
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
      </div>
    </div>
  );
}
