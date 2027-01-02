// The chat with an agent: what was asked, the reply and its tools, the questions
// it waits on, and Stop.

import { Menu } from "@base-ui/react/menu";
import { Button, Label, Status } from "@openform/ui";
import { Choose } from "@openform/ui/components/choose";
import { Bot, Plus } from "@openform/ui/icons";
import { useContext, useEffect, useEffectEvent, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { ThinkingLoader } from "@/components/affectui/thinking-loader";
import AIComposer from "@/components/kokonutui/ai-composer";
import EmptyState from "@/components/kokonutui/empty-state";
import { asked } from "@/guide/briefing";
import { choiceOf, fits, partsOf } from "../connections/local";
import { OpenConnections } from "../connections/open";
import { useConnections } from "../connections/store";
import { unpaid, whyNot } from "../connections/words";
import { useProject } from "../context";
import { dueFor, onDue, setDue } from "../due";
import { useEngines } from "../engines/use";
import { Conversation } from "../features/chat/Conversation";
import { readParts } from "../guide/blocks";
import { Speaker } from "../guide/Guide";
import { PROVIDER } from "../own";
import { Problem } from "../Problem";
import { expertCommand, setRole } from "../roles";
import { hearSaid } from "../said";
import { CallGlow, callState } from "../voice/Call";
import { useVoice, VoiceBar, VoiceButtons } from "../voice/Voice";
import { ApprovalCard } from "./ApprovalCard";
import { attach, MOST_ATTACHED } from "./attach";
import { AUTO, resolve } from "./auto";
import { SessionsContext, useSessions } from "./context";
import { Expert } from "./Expert";
import { Lined } from "./Lined";
import { Silence } from "./Silence";
import type { AgentSession, SessionStore } from "./store";
import { visible } from "./visible";
import { asksBack, providerName } from "./words";

/** Drawing every turn of a long session makes each new word slow. */
const SHOWN = 50;
/** The program chosen last, or Auto, so that nobody has to choose it again each time. */
const lastProvider = () => {
  try {
    return localStorage.getItem(PROVIDER);
  } catch {
    // Storage is refused, so nothing is remembered.
    return null;
  }
};
const keepProvider = (provider: string) => {
  try {
    localStorage.setItem(PROVIDER, provider);
  } catch {
    // As above.
  }
};
/** The programs that take more words while they work. */
const TAKES_WORDS = ["codex", "claude"];
const select = "h-8";
const ITEM =
  "flex cursor-default items-center gap-2.5 rounded-xl px-2 py-1.5 outline-none select-none data-disabled:opacity-60 data-highlighted:bg-muted";

/** A chat goes by the first thing asked in it. */
function chatName({ turns, provider }: AgentSession) {
  const first = asked(turns[0]?.prompt ?? "").words.split("\n")[0];
  return first ? `${first.slice(0, 60)} (${providerName(provider)})` : "New chat";
}

function Sessions({ store }: { store: SessionStore }) {
  const { opened, state, session: core } = useProject();
  const idea = state.brief.text.trim();
  const {
    loaded,
    approvals,
    sessions,
    drafts,
    unsent,
    stopping,
    starting,
    open,
    waiting,
    queued,
    answering,
    busy,
    problem,
  } = useSessions(store);
  const [picked, setPicked] = useState(lastProvider);
  const connections = useConnections(store.ask, store.batches);
  const connect = useContext(OpenConnections);
  const {
    startable,
    local,
    pool,
    auto,
    known,
    best,
    chosen,
    choice: chosenChoice,
  } = resolve(picked, connections.list ?? [], sessions);
  /** The session in which other programs were ticked while it is open. */
  const [changed, setChanged] = useState<string>();
  const deny = useRef<HTMLButtonElement>(null);
  /** The session whose earlier turns the user asked to see. */
  const [all, setAll] = useState<string>();
  const readOnly = opened.access.mode === "read_only";
  /** The project holds a product already, such as the example, so the question is what to change. */
  const made = opened.project.parts.length > 0;
  const session: AgentSession | undefined = store.current();
  // An idea typed to make the project waits in the box. A written brief does not.
  const waitingIdea = sessions.length === 0 && idea.length <= 600 && !/^#/m.test(idea) ? idea : "";
  const draft = session ? (drafts[session.id] ?? "") : (unsent ?? waitingIdea);
  const cannotStart = busy || readOnly || !chosen;
  const turn = session?.turns.at(-1);
  const earlier = session && all !== session.id ? Math.max(0, session.turns.length - SHOWN) : 0;
  const running = turn !== undefined && turn.ended === undefined;
  /** A chat where nothing was asked yet, such as one started ahead of the first request. */
  const blank = session !== undefined && session.turns.length === 0;
  /** The agent ended with a question to the user. */
  const askedBack = turn?.ended?.outcome === "completed" && asksBack(turn.items);
  const last = turn?.ended ? turn.items.at(-1) : undefined;
  /** What the last answer holds for the user to press, if anything. The last of several is what comes next. */
  const card = useMemo(
    () =>
      last?.kind === "reply"
        ? readParts(last.text.replace(/\r\n/g, "\n")).findLast((part) => part.block)?.block?.kind
        : undefined,
    [last],
  );
  const sessionChoice = session && choiceOf(session.provider, session.model);
  // A program not among the ticked ones takes a new session.
  const switched =
    session && !blank && changed === session.id && sessionChoice && pool.length > 0 && !pool.includes(sessionChoice)
      ? chosen
      : undefined;
  /** With Auto, the program to go on with while the session's own is at its limit. */
  const atLimit =
    auto &&
    session &&
    known.find((c) => c.provider === session.provider)?.state === "limited" &&
    best?.state !== "limited"
      ? chosen
      : undefined;
  const another = switched ?? atLimit;
  const nameOf = (choice: string) => local.find((m) => m.value === choice)?.title ?? providerName(partsOf(choice)[0]);
  /** The programs to pick from. With a session, its own comes with its model, whatever its state. */
  const listed = (connections.list ?? []).map((c) => ({ provider: c.provider, why: whyNot(c) }));
  if (session && !listed.some((c) => c.provider === session.provider))
    listed.push({ provider: session.provider, why: undefined });
  const halting = session !== undefined && stopping.has(session.id);
  const start = async (choice = chosenChoice) => {
    if (!choice) return;
    await store.start(choice, idea);
  };
  const projectId = opened.project.manifest.id;
  const due = useSyncExternalStore(onDue, () => dueFor(projectId));
  const installed = useEngines()
    .list.filter((e) => e.state === "installed")
    .map((e) => e.id)
    .join(" ");
  /** What a try depends on: the program, how it stands, and what is downloaded. */
  const standing = `${chosen?.provider} ${chosen?.state} ${installed}`;
  const send = async (typed = draft) => {
    if (readOnly || halting) return;
    // "/cad" and the like turn on expert mode for a field. What is written after it is sent.
    const command = expertCommand(typed);
    const words = command ? command.rest : typed;
    if (command) {
      setRole(command.role, command.on);
      store.type(words, session?.id);
      if (!words) return;
    }
    // While the agent works, it waits in line.
    if (running) return void store.prompt(session?.id);
    await store.warmed();
    // Another chat was opened meanwhile. The request still goes to the one it was written in.
    if (session && store.current()?.id !== session.id) return void store.prompt(session.id);
    // With no session yet, sending starts one for the request. So it does when the AI
    // was changed in an empty one.
    const at = store.current();
    if (!at || (!at.turns.length && chosenChoice && !fits(at, chosenChoice))) await start();
    const made = store.current();
    // A start that needs something first, such as a download, goes on by itself.
    if (!session && !made && words.trim()) setDue(projectId, { ...due, words, tried: standing });
    // Only what was pressed for goes out: words added while the session started stay in the box.
    if (made && (session || store.getState().drafts[made.id] === words)) {
      setDue(projectId, undefined);
      void store.prompt(made.id);
    }
  };
  const [copying, setCopying] = useState(false);
  /** Sends the words with the files. False keeps the files in the box, to press Send again. */
  const sendWith = async (files: File[]) => {
    if (!files.length) return send();
    setCopying(true);
    const copied = await attach(core, projectId, files);
    setCopying(false);
    if (copied.error) {
      store.tell(copied.error);
      return false;
    }
    const words = [draft.trim(), copied.lines].filter(Boolean).join("\n\n");
    store.type(words, session?.id);
    await send(words);
  };
  const answer = (answers: string) => {
    store.type(draft.trim() ? `${answers}\n\n${draft}` : answers);
    void store.prompt();
  };
  const isOpen = session !== undefined && open.has(session.id);
  const isStarting = session !== undefined && starting.has(session.id);
  const asksToStart = approvals.some((a) => a.sessionId === session?.id && a.askedBy === "openform");
  const name = session ? providerName(session.provider) : "";
  const input = useRef<HTMLTextAreaElement>(null);
  // Words said in the command menu wait in the box, after what is there.
  const hear = useRef((_: string) => {});
  hear.current = (words: string) => {
    setDue(projectId, undefined);
    store.type(draft.trim() ? `${draft}\n\n${words}` : words);
    // Once the words are in the box, and a dialog that said them has closed.
    setTimeout(() => input.current?.focus());
  };
  useEffect(() => hearSaid((words) => hear.current(words)), []);
  /** Words spoken on a call: sent at once, and what is typed in the box stays there. */
  const sendSpoken = async (words: string) => {
    if (readOnly || halting) return;
    await store.warmed();
    if (!store.current()) await start();
    const at = store.current();
    if (!at) return;
    const line = await store.say(words);
    // While the agent works, it gets them now if it takes words, as a voice call does.
    if (line !== undefined && TAKES_WORDS.includes(at.provider)) void store.add(at.id, line);
  };
  const voice = useVoice({
    box: "prompt",
    draft,
    type: (words) => {
      setDue(projectId, undefined);
      store.type(words);
    },
    focus: () => input.current?.focus(),
    send: (words) => void sendSpoken(words),
    turn,
    running,
    asks: approvals.some((a) => a.sessionId === session?.id),
  });
  const listening = voice.mode === "dictating" || voice.mode === "finishing";
  const inCall = voice.mode === "call";
  /** On a call the words being said stand in the empty box. */
  const hearing = inCall && !draft ? voice.words : "";
  // With no AI to send to, the chat offers to connect one, and nothing to type into.
  const noAi = !session && connections.list !== undefined && !chosen;
  // Words already sent stand in the box until an AI can take them, and then go.
  // Those from "@" also go to a chat that is there, once it has been read.
  const forHere = due && (due.into ? loaded : !session);
  const typed = session ? drafts[session.id] : unsent;
  useEffect(() => {
    if (!forHere) return;
    if (!due.into) {
      if (unsent === undefined) store.type(due.words);
    } else if (typed?.trim() && typed !== due.words) {
      // Something else was left in that box. Neither is lost, and both wait for a press.
      setDue(projectId, undefined);
      store.type(`${typed}\n\n${due.words}`);
    } else if (draft !== due.words) store.type(due.words);
  }, [forHere, due, draft, typed, unsent, store, projectId]);
  useEffect(() => {
    if (due && noAi && !due.waited) setDue(projectId, { ...due, waited: true });
  }, [due, noAi, projectId]);
  // One that was connected while they waited has to work first: a sign-in may be left to do.
  // A chat that is there has its own program.
  const able =
    session !== undefined ||
    (chosen !== undefined &&
      (!due?.waited || chosen.state === "ready" || (chosen.state === "not_checked" && !chosen.facts.can_sign_in)));
  const sendDue = useEffectEvent(() => {
    if (!forHere || draft !== due.words || due.tried === standing) return;
    // While the agent is at work there, they stay in the box for a press.
    if (running) return setDue(projectId, undefined);
    setDue(projectId, { ...due, tried: standing });
    void send();
  });
  // biome-ignore lint/correctness/useExhaustiveDependencies: the effect event reads the rest.
  useEffect(() => {
    if (able && !busy && !readOnly) sendDue();
  }, [able, busy, readOnly, forHere, due, draft, standing]);
  /** The program that only has to be told who pays. */
  // Asked only when words wait for it. Otherwise the chat leads to the AI connections.
  const payer =
    noAi && due
      ? connections.list
          ?.filter((c) => c.choice.on && c.state !== "not_installed" && c.state !== "not_supported" && unpaid(c))
          .toSorted((a) => (a.provider === picked ? -1 : 0))[0]
      : undefined;
  const payByPlan = async () => {
    if (!payer) return;
    const { provider, choice } = payer;
    const refused = await connections.store?.act({
      command: "choose_connection",
      args: { provider, choice: { ...choice, pays: "plan", accepts_plan_risk: false } },
    });
    // It costs nothing, and says whether anything is left to do.
    if (!refused) await connections.store?.act({ command: "check_connection", args: { provider, ask_ai: false } });
  };
  const hasBox = session !== undefined || (!noAi && connections.list !== undefined) || !!unsent;
  // A project opens ready to type. What the user has moved to since is left alone.
  useEffect(() => {
    const at = document.activeElement;
    if (hasBox && !readOnly && (at === document.body || at?.tagName === "H1"))
      input.current?.focus({ preventScroll: true });
  }, [hasBox, readOnly]);
  // What @ can point at. The words go to the agent as they are written.
  const parts = useMemo(() => {
    const { parts, instances, joints } = opened.project;
    const item = (id: string, label: string, detail: string) => ({ id, label, kind: "doc" as const, detail });
    return [
      ...parts.map((p) => item(p.id, p.name, "Part")),
      // A piece with the name of its part is already there.
      ...instances
        .filter((i) => !parts.some((p) => p.name === i.name))
        .map((i) => item(`piece ${i.id}`, i.name, "Piece")),
      ...joints.map((j) => item(`joint ${j.id}`, j.name, "Joint")),
    ];
  }, [opened.project]);
  // The button that was pressed to allow the start is gone, so nothing has the focus.
  useEffect(() => {
    if (isOpen && !running && document.activeElement === document.body) input.current?.focus();
  }, [isOpen, running]);
  /** Said in sight only when it tells the user something the screen does not show.
   * The rest is for a screen reader alone. */
  const plain = next();
  function next() {
    if (!session || readOnly) return { words: "", seen: false };
    if (halting) return { words: "Stopping…", seen: true };
    if (running) return { words: "The agent is working.", seen: false };
    // In an empty chat the loader under the request says it already.
    if (waiting.has(session.id))
      return { words: "Your request is sent as soon as the agent is ready.", seen: turn !== undefined };
    if (asksToStart) return { words: "Answer the question above, so that the agent can start.", seen: true };
    if (isStarting) return { words: "The agent is starting. You can write your request now.", seen: !blank };
    if (!isOpen && !blank) return { words: "This session has ended. Send a request to go on with it.", seen: true };
    return { words: after(), seen: false };
  }
  function after() {
    if (!turn) return "Ready. Write what you want, then press Send.";
    if (card === "questions") return "Answer the questions above. You can also write your own answer here.";
    if (card === "design") return "The plan is in your Brief. Say here what to change.";
    if (card === "circuit")
      return "The wiring is above. See what it would change, or say here what should be different.";
    if (card === "build") return "The sketch is above. Build it, or say here what to change.";
    if (askedBack) return "The agent asked you something. Write your answer, then press Send.";
    if (turn.ended?.outcome === "completed")
      return "Your turn. Ask for a change, or say what to do next, then press Send.";
    return "Ready for your next request.";
  }

  return (
    <section
      id="panel-session"
      tabIndex={-1}
      aria-label="Chat"
      className="flex h-full min-h-0 flex-col gap-2 p-3 focus-visible:-outline-offset-2"
      // As in a terminal. A menu or a list that is open takes Escape for itself first.
      onKeyDown={(e) => {
        if (e.key !== "Escape" || e.defaultPrevented || !session || !running || halting) return;
        e.preventDefault();
        void store.stop(session.id);
      }}
      // Whatever moves here, by palette or notice, lands on Deny while a question waits.
      onFocus={(e) => {
        if (e.target !== e.currentTarget) return;
        // The list may have been left at a later question.
        deny.current?.closest("section")?.scrollIntoView({ block: "start" });
        deny.current?.focus({ preventScroll: true });
      }}
    >
      {sessions.some((s) => s.turns.length) && (
        <div className="flex items-center gap-2">
          <Label htmlFor="session" className="sr-only">
            Chat
          </Label>
          <Choose
            id="session"
            className={`${select} min-w-0 flex-1`}
            value={session?.id}
            onChange={(e) => store.choose(e.target.value as AgentSession["id"])}
          >
            {sessions
              .filter((s) => s.turns.length || s.id === session?.id)
              .toReversed()
              .map((s) => (
                <option key={s.id} value={s.id}>
                  {chatName(s)}
                </option>
              ))}
          </Choose>
          <Button
            variant="secondary"
            size="sm"
            disabled={cannotStart || blank}
            onClick={() => chosenChoice && void store.newChat(chosenChoice)}
          >
            <Plus aria-hidden className="size-4" />
            New chat
          </Button>
        </div>
      )}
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
            payer && !payer.facts.plan_warning ? (
              <EmptyState
                className="m-auto max-w-sm border-0 bg-transparent [&>div:first-child]:hidden"
                label="AI"
                title={`Who pays for ${payer.title}?`}
                description="Asked once. You can change it in AI connections."
                actions={
                  <div className="flex flex-wrap justify-center gap-2">
                    <Button onClick={() => void payByPlan()}>My plan</Button>
                    <Button variant="outline" onClick={connect}>
                      An API key
                    </Button>
                  </div>
                }
              />
            ) : noAi ? (
              <EmptyState
                className="m-auto max-w-sm border-0 bg-transparent [&>div:first-child]:hidden"
                label="AI"
                title="No AI yet"
                description="openform works with one on your computer."
                actions={<Button onClick={connect}>Connect an AI</Button>}
              />
            ) : (
              // Words already sent stand as said, not as a question still to answer.
              <div className={forHere && due ? "grid content-start gap-2" : "m-auto"}>
                {forHere && due ? (
                  <>
                    <p className="ml-auto max-w-[85%] rounded-2xl rounded-br-sm bg-muted px-3 py-2 text-sm whitespace-pre-wrap break-words">
                      {due.words}
                    </p>
                    <ThinkingLoader label="Starting the agent…" />
                  </>
                ) : (
                  <Speaker>{made ? "What do you want to change?" : "What do you want to make?"}</Speaker>
                )}
              </div>
            )
          ) : waiting.has(session.id) || (busy && draft.trim()) ? (
            // As it will look once it has gone: their words, and under them what is
            // being done, where "Thinking" follows.
            <div className="grid content-start gap-2">
              {draft.trim() && (
                <p className="ml-auto max-w-[85%] rounded-2xl rounded-br-sm bg-muted px-3 py-2 text-sm whitespace-pre-wrap break-words">
                  {draft}
                </p>
              )}
              {waiting.has(session.id) && <ThinkingLoader label={`Starting ${name}…`} />}
            </div>
          ) : // What was just sent is shown at once, and not an empty chat.
          forHere && due && !isOpen ? (
            <div className="grid content-start gap-2">
              <p className="ml-auto max-w-[85%] rounded-2xl rounded-br-sm bg-muted px-3.5 py-2 whitespace-pre-wrap">
                {due.words}
              </p>
              <ThinkingLoader label={`Starting ${name}…`} />
            </div>
          ) : (
            <div className="m-auto">
              <Speaker>{made ? "What do you want to change?" : "What do you want to make?"}</Speaker>
            </div>
          )
        }
      />
      {/* By the box, where the hand is. The oldest is at the bottom, so that neither
          new words nor a new question moves its buttons. */}
      {approvals.length > 0 && (
        <div className="flex max-h-[65%] min-h-24 flex-col-reverse gap-2 overflow-auto p-px [@media(max-height:600px)]:max-h-none [@media(max-height:600px)]:overflow-visible">
          {approvals.map((approval, at) => (
            <ApprovalCard
              key={approval.id}
              approval={approval}
              at={at}
              folder={opened.folder}
              {...(at === 0 && { denyRef: deny })}
              stopping={approval.sessionId !== undefined && stopping.has(approval.sessionId)}
              answering={answering.has(approval.id)}
              onAnswer={(decision) => void store.answer(approval.id, decision)}
            />
          ))}
        </div>
      )}
      {session && running && !approvals.some((a) => a.sessionId === session.id) && (
        <Silence session={session} turn={turn} {...(!halting && { onStop: () => void store.stop(session.id) })} />
      )}
      <div className="grid gap-1">
        <div className="flex flex-wrap items-center gap-2 px-1 empty:hidden">
          <p role="status" className={plain.seen ? "mr-auto text-xs text-muted-foreground" : "sr-only"}>
            {plain.words}
          </p>
          {readOnly && <Status tone="locked">Read only</Status>}
        </div>
        {session && !blank && sessionChoice && another && chosenChoice && chosenChoice !== sessionChoice && (
          <div className="grid gap-1 rounded-xl border px-3 py-2 text-xs">
            <p>
              {switched
                ? `What you write here goes to ${nameOf(sessionChoice)}. ${nameOf(chosenChoice)} needs a new session.`
                : `${nameOf(sessionChoice)} is at its limit. ${nameOf(chosenChoice)} can go on in a new session, which does not know this conversation.`}
            </p>
            {/* Shut until asked for: the core's words are long. */}
            <details className="text-muted-foreground">
              <summary className="cursor-pointer">What {providerName(another.provider)} can do here</summary>
              <p className="max-h-32 overflow-auto pt-1">{another.facts.at_start}</p>
            </details>
            <Button
              variant="secondary"
              size="sm"
              className="justify-self-start"
              disabled={cannotStart}
              onClick={() => void start(chosenChoice)}
            >
              Start a new session with {nameOf(chosenChoice)}
            </Button>
          </div>
        )}
        {session && (
          <Lined
            queued={queued[session.id] ?? []}
            onSend={
              running && !halting && TAKES_WORDS.includes(session.provider)
                ? (id) => void store.add(session.id, id)
                : undefined
            }
            onTakeBack={(id) => store.takeBack(session.id, id)}
          />
        )}
        {hasBox && !readOnly && (
          <Expert
            draft={draft}
            pick={(role) => {
              setRole(role, true);
              store.type("");
              input.current?.focus();
            }}
          />
        )}
        {hasBox && !readOnly && <VoiceBar voice={voice} />}
        <div className="relative isolate min-w-0">
          <CallGlow voice={voice} />
          {hasBox && (
            <AIComposer
              // Grey while the words may still change.
              className={`max-w-none py-0 ${listening || hearing ? "[&_.text-foreground]:text-muted-foreground" : ""} ${inCall ? "[&_textarea]:placeholder:italic [&_.text-foreground]:italic" : ""}`}
              label={`Request for ${opened.project.manifest.name}`}
              inputId="prompt"
              inputRef={input}
              placeholder={
                inCall
                  ? callState(voice, running)
                  : running
                    ? "Add something for the agent"
                    : !turn && !made
                      ? "Say what you want to make"
                      : askedBack || card === "questions"
                        ? "Your answer"
                        : "Ask for a change, or say what is next"
              }
              value={hearing || draft}
              onValueChange={(text) => {
                // Changed words were not sent, so they wait for a press.
                if (due && text !== due.words) setDue(projectId, undefined);
                store.type(text);
                // The agent starts while the request is written.
                const ready = chosen?.state === "ready" || chosen?.state === "not_checked";
                if (text.trim() && !running) store.warm(ready ? chosenChoice : undefined);
              }}
              readOnly={readOnly || listening || copying || hearing !== ""}
              tools={<VoiceButtons voice={voice} disabled={readOnly} calls />}
              sources={parts}
              maxFiles={10}
              maxFileSize={MOST_ATTACHED}
              // The store empties the box when the request is on its way.
              keepOnSubmit
              sendWhileBusy
              disabled={
                readOnly ||
                listening ||
                hearing !== "" ||
                copying ||
                // What is typed while the agent works waits in line, whatever else goes on.
                (running ? halting : busy || (session && !blank ? waiting.has(session.id) : chosen === undefined))
              }
              status={running ? "streaming" : "ready"}
              stopping={halting}
              onStop={() => session && void store.stop(session.id)}
              onSubmit={(message) => sendWith(message.files)}
              models={[
                // Only what can be picked. The rest is set up under AI connections.
                { value: AUTO, name: "Auto", disabled: !best },
                ...listed
                  .filter(({ provider, why }) => !why || provider === session?.provider)
                  .map(({ provider }) => {
                    const model = provider === sessionChoice && session?.model ? `, ${visible(session.model)}` : "";
                    const disabled = !startable.some((c) => c.provider === provider);
                    return { value: provider, name: `${providerName(provider)}${model}`, disabled };
                  }),
                ...local.map((m) => ({ value: m.value, name: `${m.title}, on this computer` })),
              ]}
              // With a session, this is who gets the text.
              model={
                blank && chosenChoice
                  ? auto
                    ? AUTO
                    : chosenChoice
                  : auto && best && (!session || sessionChoice === best.provider || pool.includes(sessionChoice ?? ""))
                    ? pool.length > 1
                      ? (sessionChoice ?? chosenChoice ?? "")
                      : AUTO
                    : (sessionChoice ?? chosenChoice ?? "")
              }
              picked={pool}
              onPickedChange={(next) => {
                const kept = next.join("\n") || AUTO;
                setPicked(kept);
                keepProvider(kept);
                setChanged(session?.id);
              }}
              modelLabel="AI"
              modelEmpty={connections.list ? "None is set up" : "Looking…"}
              modelExtra={
                <div className="mt-1 border-t pt-1">
                  <Menu.Item className={ITEM} onClick={connect}>
                    <Bot aria-hidden className="size-4 shrink-0" />
                    <span className="text-xs">Set up AI</span>
                  </Menu.Item>
                </div>
              }
            />
          )}
        </div>
        {/* One line until it is asked for: the whole text is long. */}
        {(!session || blank) && approvals.length === 0 && hasBox && chosen && (
          <details className="px-1 text-xs text-muted-foreground">
            <summary className="cursor-pointer">What {providerName(chosen.provider)} can do here</summary>
            <p className="max-h-32 overflow-auto pt-1">{chosen.facts.at_start}</p>
          </details>
        )}
      </div>
    </section>
  );
}

export default function SessionPanel() {
  const store = useContext(SessionsContext);
  return store ? <Sessions store={store} /> : null;
}
