// The first start: the box, then who helps. It chooses only which program a session starts
// with. Who pays, keys and sign-ins stay in the AI connections, as the user's
// own presses, and nothing is started here.

import type { ConnectionSetup } from "@openform/contracts";
import { Button } from "@openform/ui";
import { lazy, type ReactNode, Suspense, useCallback, useRef, useState } from "react";
import { Get, useFollowEngines } from "../../connections/Get";
import { localModels, partsOf } from "../../connections/local";
import { useConnections } from "../../connections/store";
import { whyNot } from "../../connections/words";
import type { OnBatch } from "../../crew";
import { AI_PICKED, keep, PROVIDER, read } from "../../own";
import { readRecent } from "../../recent";
import type { Ask } from "../../session";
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
  children,
}: {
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
    <ConnectAI replay={replay} ask={ask} onBatch={onBatch} onSetUp={onSetUp} onDone={finish} status={status}>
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
  children,
}: {
  replay: boolean;
  ask: Ask;
  onBatch: OnBatch;
  onSetUp: () => void;
  onDone: () => void;
  status: string;
  children: ReactNode;
}) {
  const { store, list, problem } = useConnections(ask, onBatch);
  useFollowEngines(store);
  const [picked, setPicked] = useState<string>();
  // Decided by the first answer, so that the screen never changes under the user.
  const none = useRef<boolean>(undefined);
  if (none.current === undefined && (list || problem)) none.current = !list || offered(list).length === 0;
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
      <div className="grid w-full max-w-[480px] gap-2">
        <Picker store={store} programs={programs} chosen={local?.value ?? chosen?.provider} onPick={setPicked}>
          {/* The press is the yes, so all that the question would show stands beside it. */}
          {chosen && atHand(chosen) && chosen.gets.length > 0 && (
            <Get of={chosen} onGet={() => setPicked(local?.value ?? chosen.provider)} />
          )}
          {chosen && (!missing(chosen) || !atHand(chosen)) && whyNot(chosen) && (
            <Button size="lg" onClick={onSetUp}>
              Set up {chosen.title}
            </Button>
          )}
          {chosen && !whyNot(chosen) && (
            <Button
              size="lg"
              onClick={() => {
                keep(PROVIDER, local?.value ?? chosen.provider);
                onDone();
              }}
            >
              Continue with {local?.title ?? chosen.title}
            </Button>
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
