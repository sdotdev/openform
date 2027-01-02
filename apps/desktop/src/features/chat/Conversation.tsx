// The conversation, on assistant-ui's thread. The session store holds the truth:
// its turns are handed to the thread, which draws the list and keeps the newest
// words in view.
import {
  type AppendMessage,
  AssistantRuntimeProvider,
  MessagePrimitive,
  useAuiState,
  useExternalStoreRuntime,
} from "@assistant-ui/react";
import { AgentCharacter } from "@openform/crew";
import { Button, readable, stepName, Answer as ToolAnswer } from "@openform/ui";
import { ArrowDown, AudioLines, Paperclip } from "@openform/ui/icons";
import {
  createContext,
  lazy,
  memo,
  type ReactNode,
  Suspense,
  useContext,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { ThinkingLoader } from "@/components/affectui/thinking-loader";
import { ToolCallCard, type ToolCallStatus, took } from "@/components/affectui/tool-call-card";
import { Thread, type ThreadComponents } from "@/components/assistant-ui/elements/thread.aui";
import { Guard } from "../../Boundary";
import { useProject } from "../../context";
import { readAnswers } from "../../guide/answers";
import { BuildCard } from "../../guide/BuildCard";
import { readParts, shownReply } from "../../guide/blocks";
import { asked } from "../../guide/briefing";
import { CompileClaim } from "../../guide/CompileClaim";
import { Dock } from "../../guide/context";
import { Asking, Broken, Plan, UNREAD } from "../../guide/Guide";
import { Told } from "../../guide/Told";
import { TurnChanges } from "../../guide/TurnChanges";
import { CHECK, listenTaking, readLeft, STILL, takingVersion } from "../../guide/take";
import { Writing } from "../../guide/Writing";
import { attached } from "../../sessions/attach";
import { Arriving, DRAW } from "../../sessions/Reply";
import type { SessionStore, Turn } from "../../sessions/store";
import { visible } from "../../sessions/visible";
import { shortly, toolState, turnEndText } from "../../sessions/words";
import { spokenTurns } from "../../voice/Voice";
import { Handed } from "../../wiring/FromScript";
import { AGENTS, handoffOf, type Role, rolesOf, wordsOf } from "../shell/activity";
import { ViewsContext } from "../shell/views";
import { Branch } from "./Branch";
import { Diff } from "./Diff";
import { PlanList } from "./PlanList";
import { writing } from "./writing";

// The twin's code loads only when there is something for it.
const Proposal = lazy(() => import("../../clash/Proposal"));
const Markdown = lazy(() => import("../brief/Markdown"));

/** A turn is two messages: what was asked, and what came back. */
interface Said {
  role: "user" | "assistant";
  turn: Turn;
}

// The thread keeps what it made of a message for as long as it is the same one.
const messages = new WeakMap<Turn, [Said, Said]>();
const both = (turn: Turn) => {
  let pair = messages.get(turn);
  if (!pair) {
    pair = [
      { role: "user", turn },
      { role: "assistant", turn },
    ];
    messages.set(turn, pair);
  }
  return pair;
};

const convert = ({ role, turn }: Said) => ({
  id: `${turn.id}-${role}`,
  role,
  content: [
    {
      type: "text" as const,
      text: role === "user" ? turn.prompt : turn.items.map((i) => (i.kind === "tool" ? i.label : i.text)).join("\n\n"),
    },
  ],
  metadata: { custom: { turn } },
});

interface Shown {
  store: SessionStore;
  by: string;
  empty: ReactNode;
  earlier: number;
  onEarlier: () => void;
  /** Only for the last turn, once it has ended. */
  onAnswer: { turn: Turn["id"]; send: (answers: string) => void } | undefined;
}

const Context = createContext<Shown | undefined>(undefined);
const useShown = () => useContext(Context) as Shown;
const useTurn = () => useAuiState((s) => s.message.metadata.custom.turn as Turn);

/** A reply, with openform's own cards for the questions or the design in it. */
function Words({
  text,
  by,
  turn,
  arriving,
  replaced,
  onAnswer,
}: {
  text: string;
  by: string;
  turn: string;
  arriving: boolean;
  /** A later reply of this turn has the brief. */
  replaced: boolean;
  onAnswer: ((answers: string) => void) | undefined;
}) {
  // Read as it was sent, and made safe to show after that: a block is data until then.
  const parts = readParts(text.replace(/\r\n/g, "\n")).map((part) => shownReply(part, visible));
  // A reply only grows, so a part keeps its place. The first keeps the turn's own name.
  const newest = parts.findLastIndex((part) => part.block?.kind === "brief");
  const marked = spokenTurns.has(turn.split(".")[0] as string) && (
    <AudioLines key="spoken" role="img" aria-label="Said on a voice call" className="size-3.5 text-muted-foreground" />
  );
  const shown = parts.map((part, n) => (
    <Part
      // biome-ignore lint/suspicious/noArrayIndexKey: parts are only added at the end
      key={n}
      part={part}
      replaced={part.block?.kind === "brief" && (replaced || n !== newest)}
      by={by}
      turn={n ? `${turn}.${n}` : turn}
      arriving={arriving && n === parts.length - 1}
      text={text}
      onAnswer={onAnswer}
    />
  ));
  return (
    <>
      {marked}
      {shown}
    </>
  );
}

/** What has come of the block that is being written, as a short list to watch. */
function Steps({ text }: { text: string }) {
  const steps = writing(text.slice(text.lastIndexOf("```openform")));
  if (!steps) return <p className="working justify-self-start">Writing it down…</p>;
  return (
    <ul aria-label="Progress" className="grid justify-self-start gap-0.5">
      {steps.map(({ name, state, found }) => (
        <li key={name} className={state === "now" ? "working" : "text-muted-foreground"}>
          {state === "done" ? "✓" : state === "now" ? "›" : "○"} {name}
          {found && <span className="text-muted-foreground"> · {visible(found)}</span>}
        </li>
      ))}
    </ul>
  );
}

function Part({
  part: { before, block, after, unfinished, broken },
  replaced,
  by,
  turn,
  arriving,
  text,
  onAnswer,
}: {
  /** The whole reply as it has come so far. */
  text: string;
  part: ReturnType<typeof shownReply>;
  /** A brief card that a later one takes the place of. */
  replaced: boolean;
  by: string;
  turn: string;
  arriving: boolean;
  onAnswer: ((answers: string) => void) | undefined;
}) {
  // A card that turns up while it is watched rises in. One from before just stands there.
  const [rise] = useState(arriving);
  return (
    <>
      {before && <Arriving text={before} arriving={arriving && !block && !unfinished && !broken} />}
      {/* Only where the words still come in: a block left open further up is not being written. */}
      {unfinished && arriving && <Steps text={text} />}
      {((block && !replaced) || broken) && (
        <div className={`grid min-w-0 grid-cols-[minmax(0,1fr)] ${rise ? "arrive" : ""}`}>
          {block?.kind === "questions" && <Asking block={block} onSend={onAnswer} />}
          {block?.kind === "design" && <Plan block={block} by={by} turn={turn} onSend={onAnswer} />}
          {block?.kind === "circuit" && <Handed block={block} turn={turn} onSend={onAnswer} />}
          {block?.kind === "brief" && <Writing block={block} by={by} turn={turn} />}
          {block?.kind === "fix" && (
            <Suspense fallback={<p className="text-muted-foreground">Reading the change…</p>}>
              <Proposal block={block} />
            </Suspense>
          )}
          {block?.kind === "build" && <BuildCard turn={turn} onSend={onAnswer} />}
          {broken && <Broken why={broken.why} onSend={onAnswer} />}
        </div>
      )}
      {after && <Arriving text={after} arriving={arriving} />}
    </>
  );
}

// A message is as wide as the chat, whatever is in it. Without this, one long run
// with nowhere to break, such as a tool's JSON, widens every card below it, and
// what is past the edge is cut off.
const within = "grid min-w-0 grid-cols-[minmax(0,1fr)] wrap-anywhere";

// Off screen, a message is not laid out, so that streaming stays cheap.
const cheap = "[contain-intrinsic-size:auto_6rem] [content-visibility:auto]";

/** The user's own words. */
/** What one agent said to another. */
function AgentSaid({ from, words }: { from: string; words: string }) {
  return (
    <div className="min-w-0 rounded-2xl rounded-tl-sm bg-muted px-3 py-2 text-sm break-words">
      <span className="block text-muted-foreground text-xs">{from}</span>
      {/* Helpers write Markdown, which as plain text is stars and long links. */}
      <Suspense fallback={visible(words)}>
        <Markdown text={visible(words)} />
      </Suspense>
    </div>
  );
}

function Said({ label, words }: { label: string; words: string }) {
  const read = readAnswers(words);
  if (read)
    return (
      <div className="ml-auto grid max-w-[85%] gap-1.5 rounded-2xl rounded-br-sm bg-muted px-3.5 py-2 break-words">
        <span className="sr-only">{label}: </span>
        <dl className="grid gap-1.5">
          {read.answers.map((a, n) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: they never change
            <div key={n}>
              <dt className="text-xs text-muted-foreground">{visible(a.ask)}</dt>
              <dd>{visible(a.said)}</dd>
            </div>
          ))}
        </dl>
        {read.rest && <p className="whitespace-pre-wrap">{visible(read.rest)}</p>}
      </div>
    );
  return <Folded label={label} words={visible(words)} />;
}

/** Folded when it is long. */
function Folded({ label, words }: { label: string; words: string }) {
  const [whole, setWhole] = useState(false);
  const long = words.length > 320 || words.split("\n").length > 5;
  return (
    <div className="ml-auto max-w-[85%] rounded-2xl rounded-br-sm bg-muted px-3 py-2 text-sm">
      <p className={`break-words whitespace-pre-wrap ${long && !whole ? "line-clamp-4" : ""}`}>
        <span className="sr-only">{label}: </span>
        {words}
      </p>
      {long && (
        <Button variant="link" size="sm" className="h-auto p-0 pt-1" onClick={() => setWhole(!whole)}>
          {whole ? "Show less" : "Show more"}
        </Button>
      )}
    </div>
  );
}

function Asked() {
  const turn = useTurn();
  const request = asked(turn.prompt);
  const sent = attached(request.words);
  const [rise] = useState(!turn.ended);
  return (
    <MessagePrimitive.Root className={`${within} gap-2 ${cheap} ${rise ? "arrive" : ""}`}>
      {[CHECK, STILL].some((start) => request.words.startsWith(start)) ? (
        // openform's own request, not the user's words.
        <p className="justify-self-start text-sm text-muted-foreground">
          {request.words.startsWith(STILL) ? "Fixing what still fails…" : "Checking the design…"}
        </p>
      ) : (
        sent.words && (
          <Said
            label="Asked"
            words={sent.words.startsWith(UNREAD) ? "Asked it to write the proposal again." : sent.words}
          />
        )
      )}
      {sent.files.length > 0 && (
        <ul aria-label="Attached files" className="flex flex-wrap gap-1.5 justify-self-start">
          {sent.files.map((name) => (
            <li
              key={name}
              className="flex items-center gap-1 rounded-md border px-2 py-0.5 text-muted-foreground text-sm"
            >
              <Paperclip aria-hidden className="size-3.5" />
              {visible(name)}
            </li>
          ))}
        </ul>
      )}
      {request.said && <Told said={request.said} />}
    </MessagePrimitive.Root>
  );
}

function Answered() {
  const turn = useTurn();
  const { store, by, onAnswer } = useShown();
  const project = useProject().opened.project.manifest.id;
  useSyncExternalStore(listenTaking, takingVersion);
  const checked = readLeft(project);
  const stuck = checked?.turn === turn.id && !checked.again ? checked.left.length : 0;
  return (
    <>
      <Answer turn={turn} store={store} by={by} onAnswer={onAnswer?.turn === turn.id ? onAnswer.send : undefined} />
      {stuck > 0 && (
        <p role="alert" className="mt-2 text-sm text-status-warn">
          openform checked this itself: {stuck} {stuck === 1 ? "thing" : "things"} still fail. The Tests tab lists{" "}
          {stuck === 1 ? "it" : "them"}.
        </p>
      )}
    </>
  );
}

const stepStatus = (item: Extract<Item, { kind: "tool" }>): ToolCallStatus =>
  item.interrupted
    ? "warning"
    : item.outcome === "completed"
      ? "success"
      : item.outcome === "failed"
        ? "error"
        : item.outcome
          ? "quiet"
          : "running";

/** A tool's step, folded to one line. */
function ToolStep({ item, live }: { item: Extract<Turn["items"][number], { kind: "tool" }>; live: boolean }) {
  const { folder } = useProject().opened;
  const { store } = useShown();
  const { own } = stepName(shortly(item.label, folder));
  const status = stepStatus(item);
  // The line says what kind of step it is. What exactly ran is inside.
  const whole = !own;
  const diffs = item.diffs ?? [];
  // A change is shown under the line, so it is not listed a second time inside it.
  const named = diffs.length ? [] : item.files;
  const more = whole || item.summary || item.output || named.length > 0;
  const line = (
    <ToolCallCard
      name={visible(wordsOf(item, folder))}
      state={toolState(item.outcome, item.interrupted)}
      status={status}
      startedAt={store.current()?.since[item.call]}
      duration={item.took}
    >
      {more ? (
        <>
          {whole && <p className="font-mono text-xs whitespace-pre-wrap">{visible(item.label)}</p>}
          {item.summary && <ToolAnswer text={item.summary} draw={DRAW} own={own} />}
          {named.length > 0 && (
            <p className="text-muted-foreground">{visible(named.map((file) => shortly(file, folder)).join(", "))}</p>
          )}
          {item.output &&
            (own || readable(item.output) ? (
              <ToolAnswer text={item.output} draw={DRAW} own={own} />
            ) : (
              // What a program printed is shown as it printed it.
              <pre
                // biome-ignore lint/a11y/noNoninteractiveTabindex: a box that scrolls must be reachable by keyboard.
                tabIndex={0}
                className="max-h-40 overflow-auto font-mono text-xs whitespace-pre-wrap"
              >
                {visible(item.output)}
              </pre>
            ))}
        </>
      ) : undefined}
    </ToolCallCard>
  );
  if (!diffs.length) return line;
  return (
    <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-1">
      {line}
      {diffs.map((d) => (
        <Diff key={d.path} path={d.path} diff={d.diff} folder={folder} live={live} />
      ))}
    </div>
  );
}

type Item = Turn["items"][number];

/** A brief that was written again takes the place of the one before it. */
function lastBrief(items: Item[]) {
  return items.findLast(
    // Only one that reads as a brief takes a card's place.
    (i) => i.kind === "reply" && readParts(i.text.replace(/\r\n/g, "\n")).some((p) => p.block?.kind === "brief"),
  );
}

/** The same done step over and over is one line. One with a change to see stays by itself. */
function repeats(steps: Item[], folder: string) {
  const runs: { same: string | undefined; steps: [Item, ...Item[]] }[] = [];
  for (const item of steps) {
    const same =
      item.kind === "tool" && item.outcome !== undefined && !item.diffs?.length && !handoffOf(item)
        ? JSON.stringify([wordsOf(item, folder), item.outcome, item.interrupted])
        : undefined;
    const run = runs.at(-1);
    if (same !== undefined && run?.same === same) run.steps.push(item);
    else runs.push({ same, steps: [item] });
  }
  return runs.map((run) => run.steps);
}

/** Steps that read alike, which open to each of them. */
function ToolRun({ steps, children }: { steps: [Item, ...Item[]]; children: ReactNode }) {
  const { folder } = useProject().opened;
  const first = steps[0] as Extract<Item, { kind: "tool" }>;
  return (
    <ToolCallCard
      name={`${visible(wordsOf(first, folder))} × ${steps.length}`}
      state={toolState(first.outcome, first.interrupted)}
      status={stepStatus(first)}
      duration={steps.reduce((all, i) => all + ((i.kind === "tool" && i.took) || 0), 0) || undefined}
    >
      {children}
    </ToolCallCard>
  );
}

/** One agent's work in a turn: a branch with its face and what it does, which opens to its own stream. */
function AgentRow({
  role,
  doing,
  did,
  failed,
  changed,
  end,
  children,
}: {
  role: Role;
  /** Missing when it is done. */
  doing: string | undefined;
  /** The last thing it did. */
  did: string;
  failed: number;
  /** It changed a file, which stays in sight when it is done. */
  changed: boolean;
  /** The last of the branches. */
  end: boolean;
  children: ReactNode;
}) {
  const views = useContext(ViewsContext);
  // Open while it works, so that its steps and notes are seen. A press of the user's wins.
  const [pressed, setPressed] = useState<boolean>();
  const open = pressed ?? (doing !== undefined || changed);
  const face = <AgentCharacter discipline={role} status={doing ? "working" : "ready"} size={32} />;
  return (
    <div className="flex min-w-0 items-start gap-2 text-sm">
      <Branch end={end} working={doing !== undefined} />
      {/* Its face takes the user back to where it works. */}
      <button
        type="button"
        className="mt-1 shrink-0 cursor-pointer rounded-md"
        aria-label={`Follow the ${AGENTS[role]}`}
        title={`Follow the ${AGENTS[role]}`}
        onClick={views?.shown.followAgain}
      >
        {face}
      </button>
      <details className="min-w-0 flex-1 pb-2" open={open}>
        {/* biome-ignore lint/a11y/noStaticElementInteractions: a summary is a button to the keyboard and to readers. */}
        <summary
          className="cursor-pointer list-none rounded-sm py-0.5 text-muted-foreground hover:text-foreground"
          onClick={(e) => {
            e.preventDefault();
            setPressed(!open);
          }}
        >
          <span className="block font-medium text-foreground">{AGENTS[role]}</span>
          <span className="flex min-w-0 items-center gap-2">
            {doing ? (
              <ThinkingLoader label={`${doing}…`} />
            ) : (
              <span className="truncate">
                <span aria-hidden>✓ </span>
                <span className="sr-only">Done: </span>
                {did}
              </span>
            )}
            {failed > 0 && (
              <span className="shrink-0 text-status-warn">
                {failed} {failed === 1 ? "step" : "steps"} did not work
              </span>
            )}
          </span>
        </summary>
        <div className={`${within} mt-1 gap-1 border-l pl-3`}>{children}</div>
      </details>
    </div>
  );
}

/** Only a turn that changed is drawn again. */
const Answer = memo(function Answer({
  turn,
  store,
  by,
  onAnswer,
}: {
  turn: Turn;
  store: SessionStore;
  by: string;
  onAnswer: ((answers: string) => void) | undefined;
}) {
  const end = turn.ended && turnEndText(turn.ended);
  const [watched] = useState(!turn.ended);
  // Only steps fold into the agents' rows. What is said stays where it was typed, and never jumps.
  const work = new Set<Item>(turn.items.filter((i) => i.kind === "tool"));
  const { folder } = useProject().opened;
  const roles = rolesOf(turn.items);
  const agents = [...new Set(roles.filter((_, at) => work.has(turn.items[at] as Item)))];
  const last = turn.items.at(-1);
  const now = turn.ended ? undefined : roles.at(-1);
  const doing = last?.kind === "tool" && last.outcome === undefined ? visible(wordsOf(last, folder)) : "Thinking";
  /** Nothing on screen is moving, so say that the agent still is. */
  const quiet = !turn.ended && (!last || (last.kind === "tool" && last.outcome !== undefined));
  const brief = lastBrief(turn.items);
  const firstStep = turn.items.findIndex((i) => i.kind === "tool");
  // What was said before the first step stands above the agents' rows.
  const opening = turn.items.filter((i, at) => at < firstStep && !work.has(i));
  const draw = (item: Item) => {
    const handoff = handoffOf(item);
    if (handoff && item.kind === "tool")
      return (
        <div key={`t-${item.call}`} className="grid min-w-0 gap-1">
          <AgentSaid from="Chat agent" words={handoff.task} />
          {/* Why it did not work is told by the step itself. */}
          {item.outcome !== undefined && item.outcome !== "completed" && <ToolStep item={item} live={false} />}
        </div>
      );
    if (item.kind === "tool")
      return (
        <div key={`t-${item.call}`} className={`min-w-0 ${watched && !turn.ended ? "arrive" : ""}`}>
          <ToolStep item={item} live={watched && !turn.ended} />
        </div>
      );
    // What the user said meanwhile stays in sight, where it was said.
    if (item.kind === "added") return <Said key={item.key} label="Added" words={item.text} />;
    const words = (
      <Words
        // What was never saved is not part of a turn that has ended.
        text={turn.ended ? item.text : store.shown(turn.id, "reply", item.block, item.text, item.lastPiece)}
        by={by}
        turn={`${turn.id}.${item.block}`}
        arriving={!turn.ended && item === last}
        replaced={brief !== undefined && item !== brief}
        onAnswer={onAnswer}
      />
    );
    return (
      <div key={`r-${item.block}`} className={`${within} gap-2`}>
        {words}
      </div>
    );
  };
  return (
    <MessagePrimitive.Root className={`${within} gap-2 empty:hidden ${cheap}`}>
      {opening.map(draw)}
      {turn.plan && <PlanList steps={turn.plan} live={!turn.ended} />}
      {agents.length > 0 && (
        <div className="grid min-w-0 grid-cols-[minmax(0,1fr)]">
          {agents.map((role, at) => {
            const own = turn.items.filter((i, at) => roles[at] === role && work.has(i));
            const step = own.findLast((i) => i.kind === "tool");
            return (
              <AgentRow
                key={role}
                role={role}
                end={at === agents.length - 1}
                // Not "Done" while the turn still runs, also when words are arriving below.
                // Helpers work side by side, so each with a step still open is at work.
                doing={
                  role === now
                    ? last?.kind === "reply"
                      ? "Writing"
                      : doing
                    : !turn.ended && own.some((i) => i.kind === "tool" && i.outcome === undefined)
                      ? "Working"
                      : undefined
                }
                did={step ? visible(wordsOf(step, folder)) : "Done"}
                changed={own.some((i) => i.kind === "tool" && !!i.diffs?.length)}
                failed={own.filter((i) => i.kind === "tool" && i.outcome === "failed").length}
              >
                {repeats(own, folder).map((run) =>
                  run.length === 1 ? (
                    draw(run[0])
                  ) : (
                    <ToolRun key={`run-${(run[0] as Extract<Item, { kind: "tool" }>).call}`} steps={run}>
                      {run.map(draw)}
                    </ToolRun>
                  ),
                )}
                {own.map(
                  (i) =>
                    i.kind === "tool" &&
                    handoffOf(i) &&
                    i.output && (
                      <AgentSaid key={`back-${i.call}`} from={`${AGENTS[role]} to the lead`} words={i.output} />
                    ),
                )}
              </AgentRow>
            );
          })}
        </div>
      )}
      {turn.items.filter((i) => !work.has(i) && !opening.includes(i)).map(draw)}
      {quiet && agents.length === 0 && (
        <p className="flex items-center gap-2">
          <AgentCharacter discipline={roles.at(-1) ?? "lead"} status="working" size={22} />
          <ThinkingLoader label="Thinking…" />
        </p>
      )}
      {end && <p className="text-status-warn">{visible(end)}</p>}
      {turn.ended && (turn.took ?? 0) >= 1000 && (
        <p className="text-muted-foreground text-xs">Worked for {took(turn.took as number).replace(".0s", "s")}</p>
      )}
      {/* Only the last reply: an older one spoke of the program as it was then. */}
      {turn.ended && onAnswer && (
        <CompileClaim text={turn.items.flatMap((i) => (i.kind === "reply" ? [i.text] : [])).join("\n")} />
      )}
      {turn.ended && <TurnChanges turn={turn.id} />}
      {turn.forgotten && (
        <p className="border-t pt-2 text-muted-foreground">
          {turn.given
            ? "A new session started here. The agent gets what was said above with your next request."
            : "The agent began anew here. It does not remember what is above."}
        </p>
      )}
    </MessagePrimitive.Root>
  );
});

function Empty() {
  return useShown().empty;
}

function Earlier() {
  const { earlier, onEarlier } = useShown();
  return earlier > 0 ? (
    <Button variant="outline" size="sm" className="self-start" onClick={onEarlier}>
      Show {earlier} earlier requests
    </Button>
  ) : null;
}

/** A few lines. The reader has not lost the place when the chat moves this far. */
const GLIDE_UP_TO = 120;

/**
 * Keeps the newest words in view, unless the user has scrolled up to read. The
 * thread's own way of following moved a reader back down while words arrived.
 */
function useFollow() {
  const box = useRef<HTMLDivElement>(null);
  const following = useRef(true);
  /** The lowest the box has been since it last stood at the newest words. */
  const low = useRef(0);
  /** When the reader last used the wheel, a finger, the pointer or a key on the box. */
  const used = useRef(0);
  /** How tall the box was at its last scroll, to tell a reader's step up from words being laid out. */
  const tall = useRef(0);
  /** The reader is up in what was said, so there is a key to go back down. */
  const [away, setAway] = useState(false);
  useLayoutEffect(() => {
    const element = box.current;
    const content = element?.firstElementChild;
    if (!element || !content) return;
    const still = window.matchMedia("(prefers-reduced-motion: reduce)");
    let frame = 0;
    // A new line or two is glided to. Anything further off is jumped to.
    const glide = () => {
      frame = 0;
      if (!following.current) return;
      const gap = element.scrollHeight - element.clientHeight - element.scrollTop;
      if (gap <= 1 || gap > GLIDE_UP_TO || still.matches) element.scrollTop = element.scrollHeight;
      else {
        element.scrollTop += Math.ceil(gap / 4);
        frame = requestAnimationFrame(glide);
      }
    };
    const watch = new ResizeObserver(() => {
      if (!frame) glide();
    });
    watch.observe(content);
    watch.observe(element);
    return () => {
      watch.disconnect();
      cancelAnimationFrame(frame);
    };
  }, []);
  return {
    away,
    toEnd: () => {
      const element = box.current;
      if (!element) return;
      following.current = true;
      low.current = 0;
      element.scrollTop = element.scrollHeight;
      // The key is gone now, so the box that was scrolled has the focus.
      element.focus({ preventScroll: true });
    },
    ref: box,
    onWheel: () => (used.current = performance.now()),
    onTouchMove: () => (used.current = performance.now()),
    onPointerDown: () => (used.current = performance.now()),
    onKeyDown: () => (used.current = performance.now()),
    onScroll: () => {
      const element = box.current;
      if (!element) return;
      // A message off screen is laid out once it is scrolled to, so the box can
      // grow, and shift by a few pixels, before the reader has done anything.
      // Only a real step up from the newest words stops it following them.
      const at = element.scrollTop;
      const below = element.scrollHeight - at - element.clientHeight;
      // Messages off screen take their real height late, which moves the box up by itself.
      const theirs = element.scrollHeight === tall.current || performance.now() - used.current < 800;
      tall.current = element.scrollHeight;
      setAway(!following.current && below >= 40);
      if (below < 40) {
        setAway(false);
        following.current = true;
        low.current = at;
      } else if (at < low.current - 24 && theirs) {
        following.current = false;
        setAway(true);
      } else low.current = Math.max(low.current, at);
    },
    follow: () => {
      following.current = true;
      low.current = 0;
    },
  };
}

/** A reply that cannot be drawn is shown as plain text, and the rest of the chat stays. */
function Plain() {
  const turn = useTurn();
  const words = turn.items.map((i) => (i.kind === "tool" ? i.label : i.text)).join("\n\n");
  return <p className="whitespace-pre-wrap break-words">{visible(words)}</p>;
}

const GuardedAnswer = () => (
  <Guard fallback={<Plain />}>
    <Answered />
  </Guard>
);

const COMPONENTS: ThreadComponents = {
  UserMessage: Asked,
  AssistantMessage: GuardedAnswer,
  Welcome: Empty,
  Header: Earlier,
};

export function Conversation({ turns, running, ...shown }: Shown & { turns: Turn[]; running: boolean }) {
  const { follow, away, toEnd, ...viewport } = useFollow();
  // A new request is read from where it is, wherever the user was.
  // biome-ignore lint/correctness/useExhaustiveDependencies: only when a turn is added.
  useLayoutEffect(follow, [turns.length]);
  const all = useMemo(() => turns.flatMap(both), [turns]);
  const [dock, setDock] = useState<HTMLDivElement | null>(null);
  const runtime = useExternalStoreRuntime({
    messages: all,
    convertMessage: convert,
    isRunning: running,
    // The message box is openform's own, and sends by the store.
    onNew: async (_: AppendMessage) => {},
  });
  return (
    <AssistantRuntimeProvider runtime={runtime}>
      <Context.Provider value={shown}>
        <Dock.Provider value={dock}>
          <Thread
            components={COMPONENTS}
            label="Conversation"
            listLabel="Requests and replies"
            viewport={{
              ...viewport,
              autoScroll: false,
              scrollToBottomOnRunStart: false,
              scrollToBottomOnInitialize: false,
            }}
          />
        </Dock.Provider>
      </Context.Provider>
      {/* A card that waits for the user floats here, over the foot of the conversation. */}
      <div ref={setDock} className="relative z-10 h-0 shrink-0" />
      {/* Under the words and not over them. */}
      {away && (
        <Button
          variant="outline"
          size="icon-sm"
          className="shrink-0 self-center rounded-full"
          aria-label="Scroll to bottom"
          title="Scroll to bottom"
          onClick={toEnd}
        >
          <ArrowDown aria-hidden />
        </Button>
      )}
    </AssistantRuntimeProvider>
  );
}
