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
import { Button, readable, Step, type StepTone, stepName, Answer as ToolAnswer } from "@openform/ui";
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
} from "react";
import { Thread, type ThreadComponents } from "@/components/assistant-ui/elements/thread.aui";
import { BuildCard } from "../../guide/BuildCard";
import { readParts, shownReply } from "../../guide/blocks";
import { asked } from "../../guide/briefing";
import { Asking, Broken, Plan } from "../../guide/Guide";
import { Told } from "../../guide/Told";
import { TurnChanges } from "../../guide/TurnChanges";
import { Writing } from "../../guide/Writing";
import { DRAW, Reply } from "../../sessions/Reply";
import type { SessionStore, Turn } from "../../sessions/store";
import { visible } from "../../sessions/visible";
import { toolState, turnEndText } from "../../sessions/words";
import { Handed } from "../../wiring/FromScript";

// The twin's code loads only when there is something for it.
const Proposal = lazy(() => import("../../clash/Proposal"));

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
      text: role === "user" ? turn.prompt : turn.items.map((i) => (i.kind === "reply" ? i.text : i.label)).join("\n\n"),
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
  onAnswer,
}: {
  text: string;
  by: string;
  turn: string;
  onAnswer: ((answers: string) => void) | undefined;
}) {
  // Read as it was sent, and made safe to show after that: a block is data until then.
  const parts = readParts(text.replace(/\r\n/g, "\n")).map((part) => shownReply(part, visible));
  // A reply only grows, so a part keeps its place. The first keeps the turn's own name.
  return parts.map((part, n) => (
    // biome-ignore lint/suspicious/noArrayIndexKey: parts are only added at the end
    <Part key={n} part={part} by={by} turn={n ? `${turn}.${n}` : turn} onAnswer={onAnswer} />
  ));
}

function Part({
  part: { before, block, after, unfinished, broken },
  by,
  turn,
  onAnswer,
}: {
  part: ReturnType<typeof shownReply>;
  by: string;
  turn: string;
  onAnswer: ((answers: string) => void) | undefined;
}) {
  return (
    <>
      {before && <Reply text={before} />}
      {unfinished && <p className="text-muted-foreground">Writing it down…</p>}
      {block?.kind === "questions" && <Asking block={block} onSend={onAnswer} />}
      {block?.kind === "design" && <Plan block={block} by={by} turn={turn} onSend={onAnswer} />}
      {block?.kind === "circuit" && <Handed block={block} turn={turn} onSend={onAnswer} />}
      {block?.kind === "brief" && <Writing block={block} by={by} />}
      {block?.kind === "fix" && (
        <Suspense fallback={<p className="text-muted-foreground">Reading the change…</p>}>
          <Proposal block={block} />
        </Suspense>
      )}
      {block?.kind === "build" && <BuildCard turn={turn} onSend={onAnswer} />}
      {broken && <Broken why={broken.why} source={broken.text} onSend={onAnswer} />}
      {after && <Reply text={after} />}
    </>
  );
}

// A message is as wide as the chat, whatever is in it. Without this, one long run
// with nowhere to break, such as a tool's JSON, widens every card below it, and
// what is past the edge is cut off.
const within = "grid min-w-0 grid-cols-[minmax(0,1fr)] wrap-anywhere";

// Off screen, a message is not laid out, so that streaming stays cheap.
const cheap = "[contain-intrinsic-size:auto_6rem] [content-visibility:auto]";

function Asked() {
  const turn = useTurn();
  const request = asked(turn.prompt);
  return (
    <MessagePrimitive.Root className={`${within} gap-2 ${cheap}`}>
      <p className="ml-auto max-w-[85%] rounded-2xl rounded-br-sm bg-muted px-3.5 py-2 break-words whitespace-pre-wrap">
        <span className="sr-only">Asked: </span>
        {visible(request.words)}
      </p>
      {request.told && <Told />}
    </MessagePrimitive.Root>
  );
}

function Answered() {
  const turn = useTurn();
  const { store, by, onAnswer } = useShown();
  return <Answer turn={turn} store={store} by={by} onAnswer={onAnswer?.turn === turn.id ? onAnswer.send : undefined} />;
}

/** A tool's step, folded to one line. */
function ToolStep({ item }: { item: Extract<Turn["items"][number], { kind: "tool" }> }) {
  const { name, own } = stepName(item.label);
  const tone: StepTone = item.interrupted
    ? "warning"
    : item.outcome === "completed"
      ? "done"
      : item.outcome === "failed"
        ? "failed"
        : "quiet";
  // A long command is cut off on the line, so it is given whole inside.
  const whole = !own && (item.label.length > 40 || item.label.includes("\n"));
  const more = whole || item.summary || item.output || item.files.length > 0;
  return (
    <Step name={visible(name)} state={toolState(item.outcome, item.interrupted)} tone={tone}>
      {more ? (
        <>
          {whole && <p className="font-mono text-xs whitespace-pre-wrap">{visible(item.label)}</p>}
          {item.summary && <ToolAnswer text={item.summary} draw={DRAW} own={own} />}
          {item.files.length > 0 && <p className="text-muted-foreground">{visible(item.files.join(", "))}</p>}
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
    </Step>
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
  return (
    <MessagePrimitive.Root className={`${within} gap-2 empty:hidden ${cheap}`}>
      {turn.items.map((item) =>
        item.kind === "reply" ? (
          <Words
            key={`r-${item.block}`}
            // What was never saved is not part of a turn that has ended.
            text={turn.ended ? item.text : store.shown(turn.id, "reply", item.block, item.text, item.lastPiece)}
            by={by}
            turn={`${turn.id}.${item.block}`}
            onAnswer={onAnswer}
          />
        ) : (
          <ToolStep key={`t-${item.call}`} item={item} />
        ),
      )}
      {end && <p className="text-status-warn">{visible(end)}</p>}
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

/**
 * Keeps the newest words in view, unless the user has scrolled up to read. The
 * thread's own way of following moved a reader back down while words arrived.
 */
function useFollow() {
  const box = useRef<HTMLDivElement>(null);
  const following = useRef(true);
  /** The lowest the box has been since it last stood at the newest words. */
  const low = useRef(0);
  useLayoutEffect(() => {
    const element = box.current;
    const content = element?.firstElementChild;
    if (!element || !content) return;
    const watch = new ResizeObserver(() => {
      if (following.current) element.scrollTop = element.scrollHeight;
    });
    watch.observe(content);
    watch.observe(element);
    return () => watch.disconnect();
  }, []);
  return {
    ref: box,
    onScroll: () => {
      const element = box.current;
      if (!element) return;
      // A message off screen is laid out once it is scrolled to, so the box can
      // grow, and shift by a few pixels, before the reader has done anything.
      // Only a real step up from the newest words stops it following them.
      const at = element.scrollTop;
      if (element.scrollHeight - at - element.clientHeight < 40) {
        following.current = true;
        low.current = at;
      } else if (at < low.current - 24) following.current = false;
      else low.current = Math.max(low.current, at);
    },
    follow: () => {
      following.current = true;
      low.current = 0;
    },
  };
}

const COMPONENTS: ThreadComponents = {
  UserMessage: Asked,
  AssistantMessage: Answered,
  Welcome: Empty,
  Header: Earlier,
};

export function Conversation({ turns, running, ...shown }: Shown & { turns: Turn[]; running: boolean }) {
  const { follow, ...viewport } = useFollow();
  // A new request is read from where it is, wherever the user was.
  // biome-ignore lint/correctness/useExhaustiveDependencies: only when a turn is added.
  useLayoutEffect(follow, [turns.length]);
  const all = useMemo(() => turns.flatMap(both), [turns]);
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
      </Context.Provider>
    </AssistantRuntimeProvider>
  );
}
