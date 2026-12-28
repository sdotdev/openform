// The chat with an agent: what was asked, the reply and its tools, the questions
// it waits on, and Stop.

import { Button, Label, Status } from "@openform/ui";
import { useContext, useEffect, useMemo, useRef, useState } from "react";
import AIComposer from "@/components/kokonutui/ai-composer";
import { OpenConnections } from "../connections/open";
import { useConnections } from "../connections/store";
import { whyNot } from "../connections/words";
import { useProject } from "../context";
import { Conversation } from "../features/chat/Conversation";
import { readReply } from "../guide/blocks";
import { Speaker } from "../guide/Guide";
import { Problem } from "../Problem";
import { ApprovalCard } from "./ApprovalCard";
import { SessionsContext, useSessions } from "./context";
import { Silence } from "./Silence";
import type { AgentSession, SessionStore } from "./store";
import { visible } from "./visible";
import { asksBack, providerName } from "./words";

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
    void store.prompt();
  };
  const answer = (answers: string) => {
    store.type(draft.trim() ? `${answers}\n\n${draft}` : answers);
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
  // What @ can point at. The words go to the agent as they are written.
  const parts = useMemo(
    () => opened.project.parts.map((p) => ({ id: p.id, label: p.name, kind: "doc" as const, detail: "Part" })),
    [opened.project.parts],
  );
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
        <div className="grid max-h-[65%] shrink-0 gap-2 overflow-auto p-px [@media(max-height:600px)]:max-h-none [@media(max-height:600px)]:overflow-visible">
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
      <Conversation
        // Another session is another conversation, read from its end.
        key={session?.id}
        store={store}
        turns={session ? session.turns.slice(earlier) : []}
        by={session ? providerName(session.provider) : ""}
        earlier={earlier}
        onEarlier={() => setAll(session?.id)}
        running={running}
        onAnswer={turn && !running && !readOnly && !busy ? { turn: turn.id, send: answer } : undefined}
        empty={
          !session ? (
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
          ) : (
            <p className="text-muted-foreground">
              {isOpen
                ? `${name} is ready and waits for you. Write below what you want to make, then press Send.`
                : "Nothing has been asked in this session yet."}
            </p>
          )
        }
      />
      {session && (
        <>
          {running && !approvals.some((a) => a.sessionId === session.id) && (
            <Silence session={session} turn={turn} {...(!halting && { onStop: () => void store.stop(session.id) })} />
          )}
          <div className="grid gap-1">
            <div className="flex flex-wrap items-center gap-2 px-1">
              <p role="status" className="mr-auto text-xs text-muted-foreground">
                {next()}
              </p>
              {readOnly && <Status tone="locked">Read only</Status>}
            </div>
            <AIComposer
              className="max-w-none py-0"
              label="Request"
              inputRef={input}
              placeholder={
                !turn
                  ? "Say what you want to make"
                  : askedBack || card === "questions"
                    ? "Your answer"
                    : "Ask for a change, or say what is next"
              }
              value={draft}
              onValueChange={(text) => store.type(text)}
              readOnly={readOnly}
              sources={parts}
              canAttach={false}
              // The store empties the box when the request is on its way.
              keepOnSubmit
              disabled={busy || running || readOnly || waiting.has(session.id) || !draft.trim()}
              status={running ? "streaming" : "ready"}
              stopping={halting}
              onStop={() => void store.stop(session.id)}
              onSubmit={send}
            />
          </div>
        </>
      )}
    </section>
  );
}

export default function SessionPanel() {
  const store = useContext(SessionsContext);
  return store ? <Sessions store={store} /> : null;
}
