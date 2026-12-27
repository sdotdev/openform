// Send a request to an agent, watch the reply and its tools, and stop it.

import { Button, Label, Status, Textarea } from "@openform/ui";
import { memo, useContext, useRef, useState } from "react";
import { useProject } from "../context";
import { Problem } from "../Problem";
import { ApprovalCard } from "./ApprovalCard";
import { SessionsContext, useSessions } from "./context";
import { Silence } from "./Silence";
import type { AgentSession, SessionStore, Turn } from "./store";
import { visible } from "./visible";
import { providerName, providers, toolState, turnEndText } from "./words";

/** Drawing every turn of a long session makes each new word slow. */
const SHOWN = 50;
/** The program chosen last, so that nobody has to choose it again each time. */
const PROVIDER_KEY = "openform.provider";
const lastProvider = () => {
  try {
    const saved = localStorage.getItem(PROVIDER_KEY);
    if (saved !== null && Object.hasOwn(providers, saved)) return saved;
  } catch {
    // Storage is refused, so nothing is remembered.
  }
  return "codex";
};
const keepProvider = (provider: string) => {
  try {
    localStorage.setItem(PROVIDER_KEY, provider);
  } catch {
    // As above.
  }
};
const select = "h-8 rounded-lg border border-input bg-background px-2";

/** Only a turn that changed is drawn again. */
const TurnView = memo(function TurnView({ store, turn }: { store: SessionStore; turn: Turn }) {
  const end = turn.ended && turnEndText(turn.ended);
  return (
    // Off screen, a turn is not laid out, so that streaming stays cheap.
    <li className="border-b py-2 [contain-intrinsic-size:auto_6rem] [content-visibility:auto]">
      <p className="font-medium whitespace-pre-wrap">
        <span className="text-muted-foreground">Asked: </span>
        {visible(turn.prompt)}
      </p>
      {turn.items.map((item) =>
        item.kind === "reply" ? (
          <p key={`r-${item.block}`} className="my-1 whitespace-pre-wrap">
            {visible(store.shown(turn.id, "reply", item.block, item.text, item.lastPiece))}
          </p>
        ) : (
          <div key={`t-${item.call}`} className="my-1 rounded-md border px-2 py-1">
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
    </li>
  );
});

function Sessions({ store }: { store: SessionStore }) {
  const { opened } = useProject();
  const { approvals, sessions, drafts, stopping, answering, busy, problem } = useSessions(store);
  const [provider, setProvider] = useState(lastProvider);
  const deny = useRef<HTMLButtonElement>(null);
  /** The session whose earlier turns the user asked to see. */
  const [all, setAll] = useState<string>();
  const readOnly = opened.access.mode === "read_only";
  const session: AgentSession | undefined = store.current();
  const draft = (session && drafts[session.id]) ?? "";
  const turn = session?.turns.at(-1);
  const earlier = session && all !== session.id ? Math.max(0, session.turns.length - SHOWN) : 0;
  const running = turn !== undefined && turn.ended === undefined;
  const halting = session !== undefined && stopping.has(session.id);

  return (
    <section
      id="panel-session"
      tabIndex={-1}
      aria-label="Session"
      className="flex h-full flex-col gap-2 overflow-auto bg-background p-3 focus-visible:-outline-offset-2"
      // Whatever moves here, by palette or notice, lands on Deny while a question waits.
      onFocus={(e) => {
        if (e.target === e.currentTarget) deny.current?.focus();
      }}
    >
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
      <div className="flex flex-wrap items-end gap-2">
        {sessions.length > 0 && (
          <div className="grid gap-1.5">
            <Label htmlFor="session">Session</Label>
            <select
              id="session"
              className={select}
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
          </div>
        )}
        <div className="grid gap-1.5">
          <Label htmlFor="provider">Agent program</Label>
          <select
            id="provider"
            className={select}
            value={provider}
            onChange={(e) => {
              setProvider(e.target.value);
              keepProvider(e.target.value);
            }}
          >
            {Object.entries(providers).map(([key, name]) => (
              <option key={key} value={key}>
                {name}
              </option>
            ))}
          </select>
        </div>
        <Button variant="outline" disabled={busy || readOnly} onClick={() => void store.start(provider)}>
          Start a session
        </Button>
      </div>
      <Problem error={problem} />
      {session?.trouble && (
        <p role="alert" className="text-status-warn">
          {visible(session.trouble)}
        </p>
      )}
      {problem && session && !running && (
        <Button variant="outline" className="self-start" disabled={busy} onClick={() => void store.resume()}>
          Resume this session
        </Button>
      )}
      {session ? (
        <>
          {session.turns.length === 0 ? (
            <p className="text-muted-foreground">Nothing has been asked in this session yet.</p>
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
                <TurnView key={t.id} store={store} turn={t} />
              ))}
            </ol>
          )}
          {running && !approvals.some((a) => a.sessionId === session.id) && (
            <Silence session={session} turn={turn} {...(!halting && { onStop: () => void store.stop(session.id) })} />
          )}
          <form
            className="mt-auto grid gap-1.5"
            onSubmit={(e) => {
              e.preventDefault();
              if (!running && !readOnly) void store.prompt();
            }}
          >
            <Label htmlFor="prompt">Request</Label>
            <Textarea
              id="prompt"
              className="min-h-16"
              value={draft}
              readOnly={readOnly}
              onChange={(e) => store.type(e.target.value)}
            />
            <div className="flex flex-wrap items-center gap-2">
              <Button type="submit" disabled={busy || running || readOnly || !draft.trim()}>
                Send
              </Button>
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
              <p role="status" className="text-muted-foreground">
                {halting ? "Stopping…" : running ? "The agent is working." : ""}
              </p>
              {readOnly && <Status tone="locked">Read only</Status>}
            </div>
          </form>
        </>
      ) : (
        <div className="grid max-w-prose gap-2 text-muted-foreground">
          <p>No session yet. Start one to send a request to an agent.</p>
          <p>
            openform does not include an AI. It works with one you already use: {Object.values(providers).join(", ")}.
            If you have none of these, install one and sign in to it first.
          </p>
        </div>
      )}
    </section>
  );
}

export default function SessionPanel() {
  const store = useContext(SessionsContext);
  return store ? <Sessions store={store} /> : null;
}
