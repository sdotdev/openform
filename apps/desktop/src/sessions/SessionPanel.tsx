// The chat with an agent: what was asked, the reply and its tools, the questions
// it waits on, and Stop.

import { Menu } from "@base-ui/react/menu";
import type { CommandError } from "@openform/contracts";
import { Button, Label, Status } from "@openform/ui";
import { Cable, Check, Plus, Users } from "lucide-react";
import { useContext, useEffect, useEffectEvent, useMemo, useRef, useState, useSyncExternalStore } from "react";
import AIComposer from "@/components/kokonutui/ai-composer";
import EmptyState from "@/components/kokonutui/empty-state";
import { OpenConnections } from "../connections/open";
import { useConnections } from "../connections/store";
import { unpaid, whyNot } from "../connections/words";
import { useProject } from "../context";
import { dueFor, onDue, setDue } from "../due";
import { useEngines } from "../engines/use";
import { Conversation } from "../features/chat/Conversation";
import { readParts } from "../guide/blocks";
import { Speaker } from "../guide/Guide";
import { keep, PROVIDER, read, SPLIT as SPLIT_KEPT } from "../own";
import { Problem } from "../Problem";
import { hearSaid } from "../said";
import { SplitStory } from "../team/Split";
import { isBig, SPLIT, splitRun, splitTasks } from "../team/splitting";
import { ApprovalCard } from "./ApprovalCard";
import { AUTO, autoName, autoPick, withLimits } from "./auto";
import { SessionsContext, useSessions } from "./context";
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
  const startable = connections.list?.filter((c) => !whyNot(c)) ?? [];
  // The one picked before, while it can still be started. Else Auto, which is the default.
  const named = startable.find((c) => c.provider === picked);
  const auto = named === undefined;
  const known = withLimits(connections.list ?? [], sessions, Date.now());
  const best = autoPick(known);
  const chosen = named ?? startable.find((c) => c.provider === best?.provider);
  /** Another program, picked while a session is open. It takes a new session. */
  const [other, setOther] = useState<{ session: string; provider: string }>();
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
  const asked =
    other && other.session === session?.id ? startable.find((c) => c.provider === other.provider) : undefined;
  /** With Auto, the program to go on with while the session's own is at its limit. */
  const atLimit =
    auto &&
    session &&
    known.find((c) => c.provider === session.provider)?.state === "limited" &&
    best?.state !== "limited"
      ? chosen
      : undefined;
  const another = asked ?? atLimit;
  /** What a new session would start with. */
  const fresh = another ?? chosen;
  /** The programs to pick from. With a session, its own comes with its model, whatever its state. */
  const listed = (connections.list ?? []).map((c) => ({ provider: c.provider, why: whyNot(c) }));
  if (session && !listed.some((c) => c.provider === session.provider))
    listed.push({ provider: session.provider, why: undefined });
  const halting = session !== undefined && stopping.has(session.id);
  const start = async (provider = fresh?.provider) => {
    if (!provider) return;
    await store.start(provider, idea);
  };
  const projectId = opened.project.manifest.id;
  const due = useSyncExternalStore(onDue, () => dueFor(projectId));
  const installed = useEngines()
    .list.filter((e) => e.state === "installed")
    .map((e) => e.id)
    .join(" ");
  /** What a try depends on: the program, how it stands, and what is downloaded. */
  const standing = `${chosen?.provider} ${chosen?.state} ${installed}`;
  // A first big request is shared between agents, unless the user turned that off.
  const [splitOn, setSplitOn] = useState(() => read(SPLIT_KEPT) !== "off");
  const [splitting, setSplitting] = useState(false);
  const [refused, setRefused] = useState<CommandError>();
  const mine = opened.project.tasks.filter((t) => t.id.startsWith(SPLIT));
  const run =
    splitOn && !session && isBig(draft, opened.project) ? splitRun(connections.list ?? [], named?.provider) : undefined;
  /** Told in the chat until it is done, also beside another conversation. */
  const sharing = mine.length > 0 && (!session || mine.some((t) => !["accepted", "cancelled"].includes(t.state)));
  const split = async (ready: NonNullable<typeof run>) => {
    setSplitting(true);
    setRefused(undefined);
    const tasks = splitTasks(draft);
    const only = tasks.map((t) => t.id);
    let problem = await core.write(tasks.map((value) => ({ record: "task" as const, value })));
    if (!problem) {
      const reply = await core.ask({ command: "start_run", args: { project_id: projectId, run: { ...ready, only } } });
      if (reply.result === "failed") {
        problem = reply.error;
        // Tasks that nobody will do must not stay behind.
        await core.remove(only.map((id) => ({ record: "task" as const, id })));
      }
    }
    setSplitting(false);
    setRefused(problem);
    // Where agents cannot start, the words go to the chat, and the user sees why.
    if (problem) return send(true);
    setDue(projectId, undefined);
    store.type("");
  };
  const send = async (alone = false): Promise<void> => {
    if (readOnly || halting || splitting) return;
    // While the agent works, it waits in line.
    if (running) return void store.prompt();
    if (!alone && run) return split(run);
    // With no session yet, sending starts one for the request.
    if (!session) await start();
    const made = store.current();
    // A start that needs something first, such as a download, goes on by itself.
    if (!session && !made && draft.trim()) setDue(projectId, { ...due, words: draft, tried: standing });
    // Only what was pressed for goes out: words added while the session started stay in the box.
    if (made && (session || store.getState().drafts[made.id] === draft)) {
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
  const parts = useMemo(
    () => opened.project.parts.map((p) => ({ id: p.id, label: p.name, kind: "doc" as const, detail: "Part" })),
    [opened.project.parts],
  );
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
      <Problem error={refused} />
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
      {sharing && (
        // biome-ignore lint/a11y/noNoninteractiveTabindex: a box that scrolls must be reachable by keyboard.
        <div tabIndex={0} className={`overflow-auto ${session ? "max-h-[45%] shrink-0" : "min-h-0 flex-1"}`}>
          <SplitStory tasks={mine} ask={core.ask} projectId={projectId} />
        </div>
      )}
      {!(sharing && !session) && (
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
                <div className="m-auto">
                  <Speaker>{made ? "What do you want to change?" : "What do you want to make?"}</Speaker>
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
            ) : (
              <p className="text-muted-foreground">
                {isOpen
                  ? `${name} is ready and waits for you. Write below what you want to make, then press Send.`
                  : "Nothing has been asked in this session yet."}
              </p>
            )
          }
        />
      )}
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
        {session && another && another.provider !== session.provider && (
          <div className="grid gap-1 rounded-xl border px-3 py-2 text-xs">
            <p>
              {asked
                ? `What you write here goes to ${providerName(session.provider)}. ${providerName(another.provider)} needs a new session.`
                : `${providerName(session.provider)} is at its limit. ${providerName(another.provider)} can go on in a new session, which does not know this conversation.`}
            </p>
            <p className="text-muted-foreground">{another.facts.at_start}</p>
            <Button
              variant="secondary"
              size="sm"
              className="justify-self-start"
              disabled={cannotStart}
              onClick={() => void start(another.provider)}
            >
              Start a new session with {providerName(another.provider)}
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
        {hasBox && (
          <AIComposer
            className="max-w-none py-0"
            label={`Request for ${opened.project.manifest.name}`}
            inputId="prompt"
            inputRef={input}
            placeholder={
              running
                ? "Add something for the agent"
                : !turn && !made
                  ? "Say what you want to make"
                  : askedBack || card === "questions"
                    ? "Your answer"
                    : "Ask for a change, or say what is next"
            }
            value={draft}
            onValueChange={(text) => {
              // Changed words were not sent, so they wait for a press.
              if (due && text !== due.words) setDue(projectId, undefined);
              store.type(text);
            }}
            readOnly={readOnly}
            sources={parts}
            canAttach={false}
            // The store empties the box when the request is on its way.
            keepOnSubmit
            sendWhileBusy
            disabled={
              readOnly ||
              !draft.trim() ||
              // What is typed while the agent works waits in line, whatever else goes on.
              (running ? halting : busy || (session ? waiting.has(session.id) : chosen === undefined))
            }
            status={running ? "streaming" : "ready"}
            stopping={halting}
            onStop={() => session && void store.stop(session.id)}
            onSubmit={() => void send()}
            models={[
              // With a session, Auto's line says who gets the text while that is its choice.
              ...(connections.list
                ? [
                    {
                      value: AUTO,
                      name: autoName(best, best ? providerName(best.provider) : ""),
                      disabled: !best,
                    },
                  ]
                : []),
              ...listed.map(({ provider, why }) => {
                const own = provider === session?.provider;
                const model = own && session?.model ? `, ${visible(session.model)}` : "";
                return {
                  value: provider,
                  name: `${providerName(provider)}${model}${why && !own ? ` (${why})` : ""}`,
                  disabled: why !== undefined && !own,
                };
              }),
            ]}
            // With a session, this is who gets the text.
            model={
              auto && best && (!session || session.provider === best.provider)
                ? AUTO
                : session
                  ? session.provider
                  : (chosen?.provider ?? "")
            }
            onModelChange={(provider) => {
              setPicked(provider);
              keepProvider(provider);
              if (session)
                setOther(
                  provider === AUTO || provider === session.provider ? undefined : { session: session.id, provider },
                );
            }}
            modelLabel="Agent program"
            modelEmpty={connections.list ? "None is set up" : "Looking…"}
            modelExtra={
              <div className="mt-1 border-t pt-1">
                {session && (
                  <Menu.Item className={ITEM} disabled={cannotStart} onClick={() => void start()}>
                    <Plus aria-hidden className="size-4 shrink-0" />
                    <span className="min-w-0">
                      <span className="block text-xs">
                        Start a new session{fresh && ` with ${providerName(fresh.provider)}`}
                      </span>
                      {/* The core's words for what an agent can do, so that they follow the core. */}
                      <span className="block text-[11px] text-muted-foreground">{fresh?.facts.at_start}</span>
                    </span>
                  </Menu.Item>
                )}
                <Menu.CheckboxItem
                  className={ITEM}
                  checked={splitOn}
                  onCheckedChange={(on) => {
                    setSplitOn(on);
                    keep(SPLIT_KEPT, on ? "" : "off");
                  }}
                >
                  <Users aria-hidden className="size-4 shrink-0" />
                  <span className="mr-auto text-xs">Split big requests between agents</span>
                  <Menu.CheckboxItemIndicator>
                    <Check aria-hidden className="size-4 shrink-0" />
                  </Menu.CheckboxItemIndicator>
                </Menu.CheckboxItem>
                <Menu.Item className={ITEM} onClick={connect}>
                  <Cable aria-hidden className="size-4 shrink-0" />
                  <span className="text-xs">AI connections</span>
                </Menu.Item>
              </div>
            }
          />
        )}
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
