// The chat with an agent: what was asked, the reply and its tools, the questions
// it waits on, and Stop.

import { Button, Label, Status, Textarea } from "@openform/ui";
import { memo, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { OpenConnections } from "../connections/open";
import { useConnections } from "../connections/store";
import { whyNot } from "../connections/words";
import { useProject } from "../context";
import { readReply, shownReply } from "../guide/blocks";
import { asked } from "../guide/briefing";
import { Asking, Broken, Plan, Speaker } from "../guide/Guide";
import { Told } from "../guide/Told";
import { Problem } from "../Problem";
import { Handed } from "../wiring/FromScript";
import { ApprovalCard } from "./ApprovalCard";
import { SessionsContext, useSessions } from "./context";
import { Reply } from "./Reply";
import { Silence } from "./Silence";
import type { AgentSession, SessionStore, Turn } from "./store";
import { visible } from "./visible";
import { asksBack, providerName, toolState, turnEndText } from "./words";

/** Drawing every turn of a long session makes each new word slow. */
const SHOWN = 50;
/** The program chosen last, so that nobody has to choose it again each time. */
const PROVIDER_KEY = "openform.provider";
const lastProvider = () => {
  try {
    return localStorage.getItem(PROVIDER_KEY);
  } catch {
    // Storage is refused, so nothing is remembered.
    return null;
  }
};
const keepProvider = (provider: string) => {
  try {
    localStorage.setItem(PROVIDER_KEY, provider);
  } catch {
    // As above.
  }
};
const select = "h-8 rounded-lg border border-input bg-background px-2";

/** A reply, with openform's own cards for the questions or the design in it. */
function Said({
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
  // Read as it was sent, and made safe to show after that: the block is data until then.
  const { before, block, after, unfinished, broken } = shownReply(readReply(text.replace(/\r\n/g, "\n")), visible);
  return (
    <>
      {before && <Reply text={before} />}
      {unfinished && <p className="text-muted-foreground">Writing it down…</p>}
      {block?.kind === "questions" && <Asking block={block} onSend={onAnswer} />}
      {block?.kind === "design" && <Plan block={block} by={by} turn={turn} onSend={onAnswer} />}
      {block?.kind === "circuit" && <Handed block={block} turn={turn} onSend={onAnswer} />}
      {broken && <Broken why={broken.why} source={broken.text} onSend={onAnswer} />}
      {after && <Reply text={after} />}
    </>
  );
}

/** Only a turn that changed is drawn again. */
const TurnView = memo(function TurnView({
  store,
  turn,
  by,
  onAnswer,
}: {
  store: SessionStore;
  turn: Turn;
  by: string;
  /** Only for the last turn, once it has ended. */
  onAnswer: ((answers: string) => void) | undefined;
}) {
  const request = asked(turn.prompt);
  const end = turn.ended && turnEndText(turn.ended);
  return (
    // Off screen, a turn is not laid out, so that streaming stays cheap.
    <li className="grid gap-2 py-2 [contain-intrinsic-size:auto_6rem] [content-visibility:auto]">
      <p className="ml-auto max-w-[85%] rounded-2xl rounded-br-sm bg-muted px-3.5 py-2 break-words whitespace-pre-wrap">
        <span className="sr-only">Asked: </span>
        {visible(request.words)}
      </p>
      {request.told && <Told />}
      {turn.items.map((item) =>
        item.kind === "reply" ? (
          <Said
            key={`r-${item.block}`}
            text={store.shown(turn.id, "reply", item.block, item.text, item.lastPiece)}
            by={by}
            turn={`${turn.id}.${item.block}`}
            onAnswer={onAnswer}
          />
        ) : (
          <div key={`t-${item.call}`} className="border-l-2 py-0.5 pl-3 text-sm">
            <p className="flex items-center justify-between gap-2">
              <span className="break-all">{visible(item.label)}</span>
              <span className="shrink-0 text-muted-foreground">{toolState(item.outcome, item.interrupted)}</span>
            </p>
            {item.summary && <p className="text-muted-foreground">{visible(item.summary)}</p>}
            {item.files.length > 0 && (
              <p className="break-all text-muted-foreground">{visible(item.files.join(", "))}</p>
            )}
            {item.output && (
              <details>
                <summary className="cursor-pointer text-muted-foreground">Output</summary>
                <pre
                  // biome-ignore lint/a11y/noNoninteractiveTabindex: a box that scrolls must be reachable by keyboard.
                  tabIndex={0}
                  className="max-h-40 overflow-auto font-mono text-xs whitespace-pre-wrap"
                >
                  {visible(item.output)}
                </pre>
              </details>
            )}
          </div>
        ),
      )}
      {end && <p className="text-status-warn">{visible(end)}</p>}
      {turn.forgotten && (
        <p className="border-t pt-2 text-muted-foreground">
          The agent began anew here. It does not remember what is above.
        </p>
      )}
    </li>
  );
});

/** Keeps the newest words in view, unless the user has scrolled up to read. */
function useFollow(session: string | undefined) {
  const box = useRef<HTMLElement>(null);
  const following = useRef(true);
  // biome-ignore lint/correctness/useExhaustiveDependencies: another session is another conversation.
  useLayoutEffect(() => {
    const element = box.current;
    const content = element?.firstElementChild;
    if (!element || !content) return;
    following.current = true;
    const watch = new ResizeObserver(() => {
      if (following.current) element.scrollTop = element.scrollHeight;
    });
    watch.observe(content);
    watch.observe(element);
    return () => watch.disconnect();
  }, [session]);
  return {
    box,
    follow: () => {
      following.current = true;
    },
    onScroll: () => {
      const element = box.current;
      if (element) following.current = element.scrollHeight - element.scrollTop - element.clientHeight < 40;
    },
  };
}

function Sessions({ store }: { store: SessionStore }) {
  const { opened, state } = useProject();
  const idea = state.brief.text.trim();
  const { approvals, sessions, drafts, stopping, starting, open, waiting, answering, busy, problem } =
    useSessions(store);
  const [picked, setPicked] = useState(lastProvider);
  const connections = useConnections(store.ask, store.batches);
  const connect = useContext(OpenConnections);
  const startable = connections.list?.filter((c) => !whyNot(c)) ?? [];
  // The one picked before, while it can still be started. Else one that works, or that the
  // user has set up. None of these asks who pays any more.
  const chosen =
    startable.find((c) => c.provider === picked) ??
    startable.find((c) => c.state === "ready") ??
    startable.find((c) => c.choice.pays) ??
    startable.find((c) => c.provider === "opencode") ??
    startable[0];
  const deny = useRef<HTMLButtonElement>(null);
  /** The session whose earlier turns the user asked to see. */
  const [all, setAll] = useState<string>();
  const readOnly = opened.access.mode === "read_only";
  const session: AgentSession | undefined = store.current();
  const { box, follow, onScroll } = useFollow(session?.id);
  const draft = (session && drafts[session.id]) ?? "";
  const turn = session?.turns.at(-1);
  const earlier = session && all !== session.id ? Math.max(0, session.turns.length - SHOWN) : 0;
  const running = turn !== undefined && turn.ended === undefined;
  /** The agent ended with a question to the user. */
  const askedBack = turn?.ended?.outcome === "completed" && asksBack(turn.items);
  const last = turn?.ended ? turn.items.at(-1) : undefined;
  /** What the last answer holds for the user to press, if anything. */
  const card = useMemo(
    () => (last?.kind === "reply" ? readReply(last.text.replace(/\r\n/g, "\n")).block?.kind : undefined),
    [last],
  );
  const halting = session !== undefined && stopping.has(session.id);
  const send = () => {
    if (running || readOnly) return;
    follow();
    void store.prompt();
  };
  const answer = (answers: string) => {
    store.type(draft.trim() ? `${answers}\n\n${draft}` : answers);
    follow();
    void store.prompt();
  };
  // What the user came to make waits in the box, to send or to change.
  const start = async () => {
    if (chosen) await store.start(chosen.provider, idea);
  };
  const isOpen = session !== undefined && open.has(session.id);
  const isStarting = session !== undefined && starting.has(session.id);
  const asksToStart = approvals.some((a) => a.sessionId === session?.id && a.askedBy === "openform");
  const name = session ? providerName(session.provider) : "";
  const input = useRef<HTMLTextAreaElement>(null);
  // The button that was pressed to allow the start is gone, so nothing has the focus.
  useEffect(() => {
    if (isOpen && !running && document.activeElement === document.body) input.current?.focus();
  }, [isOpen, running]);
  /** What the user can do now, in the one line beside Send. */
  const next = () => {
    if (!session || readOnly) return "";
    if (halting) return "Stopping…";
    if (running) return "The agent is working.";
    if (waiting.has(session.id)) return "Your request is sent as soon as the agent is ready.";
    if (asksToStart) return "Answer the question above, so that the agent can start.";
    if (isStarting) return "The agent is starting. You can write your request now.";
    if (!isOpen) return "This session has ended. Send a request to go on with it.";
    if (!turn) return "Ready. Write what you want, then press Send.";
    if (card === "questions") return "Answer the questions above. You can also write your own answer here.";
    if (card === "design") return "The plan is above. Add it if you like it, or say here what to change.";
    if (card === "circuit")
      return "The wiring is above. See what it would change, or say here what should be different.";
    if (askedBack) return "The agent asked you something. Write your answer, then press Send.";
    if (turn.ended?.outcome === "completed")
      return "Your turn. Ask for a change, or say what to do next, then press Send.";
    return "Ready for your next request.";
  };

  return (
    <section
      id="panel-session"
      tabIndex={-1}
      aria-label="Chat"
      className="flex h-full min-h-0 flex-col gap-2 p-3 focus-visible:-outline-offset-2"
      // Whatever moves here, by palette or notice, lands on Deny while a question waits.
      onFocus={(e) => {
        if (e.target !== e.currentTarget) return;
        // The list may have been left at a later question.
        deny.current?.closest("section")?.scrollIntoView({ block: "start" });
        deny.current?.focus({ preventScroll: true });
      }}
    >
      {/* Above the conversation, where new words cannot move an answer under the pointer. */}
      {approvals.length > 0 && (
        <div className="grid max-h-[65%] shrink-0 gap-2 overflow-auto [@media(max-height:600px)]:max-h-none [@media(max-height:600px)]:overflow-visible">
          {approvals.map((approval, at) => (
            <ApprovalCard
              key={approval.id}
              approval={approval}
              at={at}
              {...(at === 0 && { denyRef: deny })}
              stopping={approval.sessionId !== undefined && stopping.has(approval.sessionId)}
              answering={answering.has(approval.id)}
              onAnswer={(decision) => void store.answer(approval.id, decision)}
            />
          ))}
        </div>
      )}
      <div className="flex flex-wrap items-center gap-2">
        {sessions.length > 0 && (
          <>
            <Label htmlFor="session" className="sr-only">
              Session
            </Label>
            <select
              id="session"
              className={`${select} min-w-28 flex-1`}
              value={session?.id}
              onChange={(e) => store.choose(e.target.value as AgentSession["id"])}
            >
              {sessions.map((s, at) => (
                <option key={s.id} value={s.id}>
                  {at + 1}. {providerName(s.provider)}
                  {s.model ? `, ${s.model}` : ""}
                </option>
              ))}
            </select>
          </>
        )}
        <Label htmlFor="provider" className="sr-only">
          Agent program
        </Label>
        <select
          id="provider"
          className={select}
          value={chosen?.provider ?? ""}
          onChange={(e) => {
            setPicked(e.target.value);
            keepProvider(e.target.value);
          }}
        >
          {!chosen && <option value="">{connections.list ? "None is set up" : "Looking…"}</option>}
          {connections.list?.map((c) => {
            const why = whyNot(c);
            return (
              <option key={c.provider} value={c.provider} disabled={why !== undefined}>
                {why ? `${providerName(c.provider)} (${why})` : providerName(c.provider)}
              </option>
            );
          })}
        </select>
        <Button
          variant="outline"
          disabled={busy || readOnly || !chosen}
          aria-describedby="start-note"
          onClick={() => void start()}
        >
          Start a session
        </Button>
        <Button variant="ghost" size="sm" onClick={connect}>
          AI connections
        </Button>
      </div>
      {/* The core's words for what an agent can do, so that they follow the core. */}
      <p id="start-note" className="text-xs text-muted-foreground">
        {chosen?.facts.at_start}
      </p>
      <Problem error={connections.problem} />
      {connections.problem && (
        <Button variant="outline" className="self-start" onClick={() => void connections.store?.read()}>
          Look for agent programs again
        </Button>
      )}
      <Problem error={problem} />
      {session?.trouble && (
        <p role="alert" className="text-status-warn">
          {visible(session.trouble)}
        </p>
      )}
      {problem && session && !running && (
        <Button
          variant="outline"
          className="self-start"
          disabled={busy}
          onClick={() => {
            void store.resume();
          }}
        >
          Resume this session
        </Button>
      )}
      <section
        ref={box}
        onScroll={onScroll}
        aria-label="Conversation"
        // biome-ignore lint/a11y/noNoninteractiveTabindex: a box that scrolls must be reachable by keyboard.
        tabIndex={0}
        className="min-h-16 flex-1 overflow-auto focus-visible:-outline-offset-2"
      >
        <div>
          {!session ? (
            <div className="grid max-w-prose gap-2 text-muted-foreground">
              <div className="text-foreground">
                <Speaker>
                  {idea
                    ? "I like it. Start a session and send your idea, and I'll ask you a few questions."
                    : "Hi. Tell me what you want to make, and I'll ask you a few questions."}
                </Speaker>
              </div>
              <p>No session yet. Start one to send a request to an agent.</p>
              <p>
                openform does not include an AI. It works with one that is on your computer.
                {connections.list && !chosen && " None is set up yet. Open AI connections to set one up."}
              </p>
            </div>
          ) : session.turns.length === 0 ? (
            <p className="text-muted-foreground">
              {isOpen
                ? `${name} is ready and waits for you. Write below what you want to make, then press Send.`
                : "Nothing has been asked in this session yet."}
            </p>
          ) : (
            <ol aria-label="Requests and replies">
              {earlier > 0 && (
                <li>
                  <Button variant="outline" size="sm" onClick={() => setAll(session.id)}>
                    Show {earlier} earlier requests
                  </Button>
                </li>
              )}
              {session.turns.slice(earlier).map((t) => (
                <TurnView
                  key={t.id}
                  store={store}
                  turn={t}
                  by={providerName(session.provider)}
                  onAnswer={t === turn && !running && !readOnly && !busy ? answer : undefined}
                />
              ))}
            </ol>
          )}
        </div>
      </section>
      {session && (
        <>
          {running && !approvals.some((a) => a.sessionId === session.id) && (
            <Silence session={session} turn={turn} {...(!halting && { onStop: () => void store.stop(session.id) })} />
          )}
          <form
            className="grid gap-1 rounded-2xl border border-input p-2 focus-within:border-ring"
            onSubmit={(e) => {
              e.preventDefault();
              send();
            }}
          >
            <Label htmlFor="prompt" className="sr-only">
              Request
            </Label>
            <Textarea
              id="prompt"
              ref={input}
              data-ring="outer"
              className="max-h-40 min-h-12 resize-none border-0 bg-transparent dark:bg-transparent"
              placeholder={
                !turn
                  ? "Say what you want to make"
                  : askedBack || card === "questions"
                    ? "Your answer"
                    : "Ask for a change, or say what is next"
              }
              value={draft}
              readOnly={readOnly}
              onChange={(e) => store.type(e.target.value)}
              // Enter sends, as in any chat. Shift and Enter makes a new line.
              onKeyDown={(e) => {
                if (e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing) return;
                e.preventDefault();
                send();
              }}
            />
            <div className="flex flex-wrap items-center justify-end gap-2">
              <p role="status" className="mr-auto text-muted-foreground">
                {next()}
              </p>
              {readOnly && <Status tone="locked">Read only</Status>}
              {running && (
                <Button
                  type="button"
                  variant="destructive"
                  disabled={halting}
                  onClick={() => void store.stop(session.id)}
                >
                  Stop
                </Button>
              )}
              <Button type="submit" disabled={busy || running || readOnly || waiting.has(session.id) || !draft.trim()}>
                Send
              </Button>
            </div>
          </form>
        </>
      )}
    </section>
  );
}

export default function SessionPanel() {
  const store = useContext(SessionsContext);
  return store ? <Sessions store={store} /> : null;
}
