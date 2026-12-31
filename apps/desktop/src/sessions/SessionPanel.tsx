// The chat with an agent: what was asked, the reply and its tools, the questions
// it waits on, and Stop.

import { Menu } from "@base-ui/react/menu";
import { Button, Label, Status } from "@openform/ui";
import { Cable, Plus } from "lucide-react";
import { useContext, useEffect, useEffectEvent, useMemo, useRef, useState, useSyncExternalStore } from "react";
import AIComposer from "@/components/kokonutui/ai-composer";
import EmptyState from "@/components/kokonutui/empty-state";
import { choiceOf, localModels, partsOf } from "../connections/local";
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
import { AUTO, autoPick, withLimits } from "./auto";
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
const select = "h-8 rounded-lg border border-input bg-background px-2";
const ITEM =
  "flex cursor-default items-center gap-2.5 rounded-xl px-2 py-1.5 outline-none select-none data-disabled:opacity-60 data-highlighted:bg-muted";

function Sessions({ store }: { store: SessionStore }) {
  const { opened, state } = useProject();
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
  const startable = connections.list?.filter((c) => !whyNot(c)) ?? [];
  const local = localModels(startable);
  // What is ticked and can still be started. None ticked is Auto, which is the default.
  const pool = (picked?.split("\n") ?? []).filter((choice) =>
    partsOf(choice)[1] ? local.some((m) => m.value === choice) : startable.some((c) => c.provider === choice),
  );
  const named = pool.length === 1 ? startable.find((c) => c.provider === partsOf(pool[0] as string)[0]) : undefined;
  const auto = named === undefined;
  const known = withLimits(connections.list ?? [], sessions, Date.now());
  const best = autoPick(pool.length > 1 ? known.filter((c) => pool.some((p) => partsOf(p)[0] === c.provider)) : known);
  const chosen = named ?? startable.find((c) => c.provider === best?.provider);
  /** The same as a choice, which may name a model on this computer. */
  const chosenChoice = chosen && (pool.find((p) => partsOf(p)[0] === chosen.provider) ?? chosen.provider);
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
  const asked =
    session && changed === session.id && sessionChoice && pool.length > 0 && !pool.includes(sessionChoice)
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
  const another = asked ?? atLimit;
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
  const send = async () => {
    if (readOnly || halting) return;
    // "/cad" and the like turn on expert mode for a field. What is written after it is sent.
    const command = expertCommand(draft);
    const words = command ? command.rest : draft;
    if (command) {
      setRole(command.role, command.on);
      store.type(words);
      if (!words) return;
    }
    // While the agent works, it waits in line.
    if (running) return void store.prompt();
    // With no session yet, sending starts one for the request.
    if (!session) await start();
    const made = store.current();
    // A start that needs something first, such as a download, goes on by itself.
    if (!session && !made && words.trim()) setDue(projectId, { ...due, words, tried: standing });
    // Only what was pressed for goes out: words added while the session started stay in the box.
    if (made && (session || store.getState().drafts[made.id] === words)) {
      setDue(projectId, undefined);
      void store.prompt();
    }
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
    if (waiting.has(session.id)) return { words: "Your request is sent as soon as the agent is ready.", seen: true };
    if (asksToStart) return { words: "Answer the question above, so that the agent can start.", seen: true };
    if (isStarting) return { words: "The agent is starting. You can write your request now.", seen: true };
    if (!isOpen) return { words: "This session has ended. Send a request to go on with it.", seen: true };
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
      {sessions.length > 1 && (
        <div className="flex items-center gap-2">
          <Label htmlFor="session" className="sr-only">
            Session
          </Label>
          <select
            id="session"
            className={`${select} min-w-0 flex-1`}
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
                    <p className="working justify-self-start">Starting the agent…</p>
                  </>
                ) : (
                  <Speaker>{made ? "What do you want to change?" : "What do you want to make?"}</Speaker>
                )}
              </div>
            )
          ) : waiting.has(session.id) || (busy && draft.trim()) ? (
            <>
              {/* Their words at once, while the agent's program is still starting. */}
              {draft.trim() && (
                <p className="ml-auto max-w-[85%] rounded-2xl rounded-br-sm bg-muted px-3 py-2 text-sm whitespace-pre-wrap break-words">
                  {draft}
                </p>
              )}
              {waiting.has(session.id) && (
                <div className="m-auto">
                  <Speaker>Starting {name}. Your request goes as soon as it is ready.</Speaker>
                </div>
              )}
            </>
          ) : // What was just sent is shown at once, and not an empty chat.
          forHere && due && !isOpen ? (
            <div className="grid content-start gap-2">
              <p className="ml-auto max-w-[85%] rounded-2xl rounded-br-sm bg-muted px-3.5 py-2 whitespace-pre-wrap">
                {due.words}
              </p>
              <p className="working justify-self-start">Starting {name}…</p>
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
      {/* By the box, where the hand is. The oldest is at the bottom, so that neither
          new words nor a new question moves its buttons. */}
      {approvals.length > 0 && (
        <div className="flex max-h-[65%] shrink-0 flex-col-reverse gap-2 overflow-auto p-px [@media(max-height:600px)]:max-h-none [@media(max-height:600px)]:overflow-visible">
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
        {session && sessionChoice && another && chosenChoice && chosenChoice !== sessionChoice && (
          <div className="grid gap-1 rounded-xl border px-3 py-2 text-xs">
            <p>
              {asked
                ? `What you write here goes to ${nameOf(sessionChoice)}. ${nameOf(chosenChoice)} needs a new session.`
                : `${nameOf(sessionChoice)} is at its limit. ${nameOf(chosenChoice)} can go on in a new session, which does not know this conversation.`}
            </p>
            <p className="text-muted-foreground">{another.facts.at_start}</p>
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
        <div className="relative isolate">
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
              }}
              readOnly={readOnly || listening || hearing !== ""}
              tools={<VoiceButtons voice={voice} disabled={readOnly} calls />}
              sources={parts}
              canAttach={false}
              // The store empties the box when the request is on its way.
              keepOnSubmit
              sendWhileBusy
              disabled={
                readOnly ||
                listening ||
                hearing !== "" ||
                !draft.trim() ||
                // What is typed while the agent works waits in line, whatever else goes on.
                (running ? halting : busy || (session ? waiting.has(session.id) : chosen === undefined))
              }
              status={running ? "streaming" : "ready"}
              stopping={halting}
              onStop={() => session && void store.stop(session.id)}
              onSubmit={() => void send()}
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
                auto && best && (!session || sessionChoice === best.provider || pool.includes(sessionChoice ?? ""))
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
                  {session && (
                    <Menu.Item className={ITEM} disabled={cannotStart} onClick={() => void start()}>
                      <Plus aria-hidden className="size-4 shrink-0" />
                      <span className="min-w-0">
                        <span className="block text-xs">
                          Start a new session{chosenChoice && ` with ${nameOf(chosenChoice)}`}
                        </span>
                        {/* The core's words for what an agent can do, so that they follow the core. */}
                        {/* Said again only for a program whose words were not under the box. */}
                        {chosen && chosenChoice !== sessionChoice && (
                          <span className="block text-[11px] text-muted-foreground">{chosen.facts.at_start}</span>
                        )}
                      </span>
                    </Menu.Item>
                  )}
                  <Menu.Item className={ITEM} onClick={connect}>
                    <Cable aria-hidden className="size-4 shrink-0" />
                    <span className="text-xs">Set up AI</span>
                  </Menu.Item>
                </div>
              }
            />
          )}
        </div>
        {/* One line until it is asked for: the whole text is long. */}
        {!session && hasBox && chosen && (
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
