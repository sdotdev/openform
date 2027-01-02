// The first start: the box, then who helps. The press connects the chosen program, and
// signs in where openform can. Who pays and keys stay in the AI connections.

import type { Command, CommandError, ConnectionSetup } from "@openform/contracts";
import { Button } from "@openform/ui";
import { lazy, type ReactNode, Suspense, useCallback, useEffect, useRef, useState } from "react";
import { DownloadHere, Get, toDownload, useFollowEngines } from "../../connections/Get";
import { localModels, partsOf } from "../../connections/local";
import { type ConnectionsStore, useConnections } from "../../connections/store";
import { whyNot, works } from "../../connections/words";
import type { OnBatch } from "../../crew";
import { AI_PICKED, keep, PROVIDER, read } from "../../own";
import { Problem } from "../../Problem";
import { readRecent } from "../../recent";
import type { Ask } from "../../session";
import { ApprovalCard } from "../../sessions/ApprovalCard";
import { visible } from "../../sessions/visible";
import { Picker } from "./Picker";

// It brings the 3D library with it, so it loads only when the box is shown.
const Opening = lazy(() => import("../opening/Opening"));

const missing = (c: ConnectionSetup) => c.state === "not_installed";

/** Every program that can run on this computer and is not turned off. */
const listed = (list: ConnectionSetup[]) => list.filter((c) => c.choice.on && c.state !== "not_supported");

const atHand = (c: ConnectionSetup) => !missing(c) || c.gets.includes(c.provider);

/** Those that are on this computer, or that openform can get. */
const offered = (list: ConnectionSetup[]) => listed(list).filter(atHand);

/** Where nothing can be kept, "only once" would not be true, so the question is not asked. */
function remembers() {
  try {
    localStorage.getItem(AI_PICKED);
    return true;
  } catch {
    return false;
  }
}

/** Shows the question once, on a computer where no project was opened yet. */
export function FirstRun({
  ask,
  onBatch,
  onSetUp,
  status,
  replay,
  onReplayed,
  onAsking,
  children,
}: {
  /** openform's own question is on this screen, so no other line need lead to it. */
  onAsking: (asking: boolean) => void;
  onReplayed: () => void;
  /** Set when the user asks in Settings to see the opening again. */
  replay: boolean;
  ask: Ask;
  onBatch: OnBatch;
  onSetUp: () => void;
  /** Whether openform itself answers, which is said on this screen as on the next. */
  status: string;
  children: ReactNode;
}) {
  const [done, setDone] = useState(
    () => !replay && (!remembers() || read(AI_PICKED) !== "" || readRecent().length > 0),
  );
  const finish = () => {
    keep(AI_PICKED, "1");
    setDone(true);
    // Or closing the next project would show the box again.
    if (replay) onReplayed();
  };
  return done ? (
    children
  ) : (
    <ConnectAI
      replay={replay}
      ask={ask}
      onBatch={onBatch}
      onSetUp={onSetUp}
      onDone={finish}
      status={status}
      onAsking={onAsking}
    >
      {children}
    </ConnectAI>
  );
}

function ConnectAI({
  replay,
  ask,
  onBatch,
  onSetUp,
  onDone,
  status,
  onAsking,
  children,
}: {
  onAsking: (asking: boolean) => void;
  replay: boolean;
  ask: Ask;
  onBatch: OnBatch;
  onSetUp: () => void;
  onDone: () => void;
  status: string;
  children: ReactNode;
}) {
  const { store, list, questions, answering, problem } = useConnections(ask, onBatch);
  useFollowEngines(store);
  const [picked, setPicked] = useState<string>();
  // Decided by the first answer, so that the screen never changes under the user.
  const none = useRef<boolean>(undefined);
  if (none.current === undefined && (list || problem)) none.current = !list || offered(list).length === 0;
  // Only while the cards are on this screen: else the line that leads to them must stay.
  const asking = questions.length > 0 && list !== undefined && (replay || !none.current);
  useEffect(() => {
    onAsking(asking);
    return () => onAsking(false);
  }, [asking, onAsking]);
  // It takes the keyboard when it first appears.
  const title = useCallback((heading: HTMLHeadingElement | null) => heading?.focus(), []);
  // Asked for again, the box is shown whatever there is to connect.
  if (none.current && !replay) return children;
  const inBox = (asked: ReactNode) => (
    <Suspense fallback={null}>
      <Opening status={status} onSkip={onDone}>
        {asked}
      </Opening>
    </Suspense>
  );
  if (!list)
    return inBox(
      <div className="flex flex-col items-center gap-3 px-6 pb-8">
        <p>Looking for your AI programs…</p>
        <Button variant="outline" onClick={() => void store?.read()}>
          Look again
        </Button>
        <Button id="look-around" variant="link" className="text-muted-foreground" onClick={onDone}>
          Look around first, without an AI
        </Button>
        <p id="status" role="status" className="sr-only">
          {status}
        </p>
      </div>,
    );
  // Those at hand first.
  const programs = listed(list).sort((a, b) => Number(atHand(b)) - Number(atHand(a)));
  const local = localModels(programs).find((m) => m.value === picked);
  const chosen =
    programs.find((c) => c.provider === partsOf(picked ?? "")[0]) ??
    programs.find((c) => !whyNot(c)) ??
    programs.find((c) => !missing(c)) ??
    programs[0];
  return inBox(
    <div className="flex flex-col items-center gap-5 px-6 pb-8">
      <div className="grid gap-2 text-center">
        <h1 ref={title} tabIndex={-1} className="text-3xl font-semibold tracking-tight text-balance">
          Connect your first AI
        </h1>
        <p className="text-muted-foreground">
          {programs.length === 0
            ? "No AI program can be used here now. Settings has them under AI connections."
            : programs.some((c) => missing(c) && atHand(c))
              ? "openform can get the ones that are not on your computer yet."
              : "openform found these on your computer. Your crew works with it."}
        </p>
      </div>
      <div className="grid w-full max-w-[480px] grid-cols-[minmax(0,1fr)] gap-2">
        {questions.map((question, at) => (
          <ApprovalCard
            key={question.id}
            approval={question}
            at={at}
            stopping={false}
            answering={answering.has(question.id)}
            onAnswer={(decision) => void store?.answer(question.id, decision)}
          />
        ))}
        <Picker store={store} programs={programs} chosen={local?.value ?? chosen?.provider} onPick={setPicked}>
          {/* The press is the yes, so all that the question would show stands beside it. */}
          {chosen && atHand(chosen) && chosen.gets.length > 0 && (
            <Get of={chosen} onGet={() => setPicked(local?.value ?? chosen.provider)} />
          )}
          {chosen && toDownload(chosen) && !atHand(chosen) ? (
            <p className="text-center">
              <DownloadHere of={chosen} />
            </p>
          ) : null}
          {chosen && (!missing(chosen) || (!atHand(chosen) && !toDownload(chosen))) && whyNot(chosen) && (
            <Button size="lg" onClick={onSetUp}>
              Set up {chosen.title}
            </Button>
          )}
          {store && chosen && !whyNot(chosen) && (
            <Connect
              key={chosen.provider}
              of={chosen}
              asking={asking}
              store={store}
              name={local?.title ?? chosen.title}
              onContinue={() => {
                keep(PROVIDER, local?.value ?? chosen.provider);
                onDone();
              }}
            />
          )}
        </Picker>
        <Button id="look-around" variant="link" className="text-muted-foreground" onClick={onDone}>
          Look around first, without an AI
        </Button>
        <p id="status" role="status" className="sr-only">
          {status}
        </p>
      </div>
    </div>,
  );
}

/** Connects first, so that "Continue" is said only of a program that answered. */
function Connect({
  of,
  asking,
  store,
  name,
  onContinue,
}: {
  asking: boolean;
  of: ConnectionSetup;
  store: ConnectionsStore;
  name: string;
  onContinue: () => void;
}) {
  const [sending, setSending] = useState(false);
  const [problem, setProblem] = useState<CommandError>();
  const run = async (command: Command) => {
    setSending(true);
    setProblem(await store.act(command));
    setSending(false);
  };
  const { provider, state, check } = of;
  // A used-up limit comes back by itself, so it does not keep the user here.
  const connected = !of.busy && (state === "ready" || state === "limited");
  const signIn = state === "signed_out" && of.facts.can_sign_in && of.choice.pays !== "key";
  const checking = sending || of.busy === "checking";
  const said = of.busy
    ? works[of.busy]
    : of.says
      ? visible(of.says)
      : connected
        ? `${of.title} works.${check?.account === "signed_in" ? " Signed in." : ""}`
        : state === "signed_out"
          ? of.facts.sign_in
          : "";
  const [words, press] = connected
    ? [`Continue with ${name}`, onContinue]
    : asking
      ? ["Answer the question above", undefined]
      : of.busy === "signing_in"
        ? // An earlier try ends, so a closed browser tab is not the end of it.
          ["Open the sign-in again", () => void run({ command: "sign_in", args: { provider } })]
        : checking
          ? ["Connecting…", undefined]
          : signIn
            ? [`Sign in to ${of.title}`, () => void run({ command: "sign_in", args: { provider } })]
            : [
                check || of.says ? "Try again" : `Connect ${name}`,
                () => void run({ command: "check_connection", args: { provider, ask_ai: false } }),
              ];
  return (
    <>
      {/* One button through all of it, so that it keeps the focus. */}
      <Button size="lg" aria-disabled={!press} onClick={press}>
        {words}
      </Button>
      <p role="status" className="text-center text-sm break-words text-muted-foreground empty:hidden">
        {said}
      </p>
      <Problem error={problem} />
    </>
  );
}
