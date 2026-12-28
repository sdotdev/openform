// The first start: who helps. It chooses only which program a session starts
// with. Who pays, keys and sign-ins stay in the AI connections, as the user's
// own presses, and nothing is started here.

import type { ConnectionSetup } from "@openform/contracts";
import { Button } from "@openform/ui";
import { Check } from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { useConnections } from "../../connections/store";
import { accounts, states, whyNot } from "../../connections/words";
import type { OnBatch } from "../../crew";
import { AI_PICKED, keep, PROVIDER, read } from "../../own";
import { readRecent } from "../../recent";
import type { Ask } from "../../session";

/** Programs that are on this computer and not turned off. */
const found = (list: ConnectionSetup[]) =>
  list.filter((c) => c.choice.on && c.state !== "not_installed" && c.state !== "not_supported");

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
  children,
}: {
  ask: Ask;
  onBatch: OnBatch;
  onSetUp: () => void;
  children: ReactNode;
}) {
  const [done, setDone] = useState(() => !remembers() || read(AI_PICKED) !== "" || readRecent().length > 0);
  const finish = () => {
    keep(AI_PICKED, "1");
    setDone(true);
  };
  return done ? (
    children
  ) : (
    <ConnectAI ask={ask} onBatch={onBatch} onSetUp={onSetUp} onDone={finish}>
      {children}
    </ConnectAI>
  );
}

function ConnectAI({
  ask,
  onBatch,
  onSetUp,
  onDone,
  children,
}: {
  ask: Ask;
  onBatch: OnBatch;
  onSetUp: () => void;
  onDone: () => void;
  children: ReactNode;
}) {
  const { list, problem } = useConnections(ask, onBatch);
  const [picked, setPicked] = useState<string>();
  // Decided by the first answer, so that the screen never changes under the user.
  const none = useRef<boolean>(undefined);
  if (none.current === undefined && (list || problem)) none.current = !list || found(list).length === 0;
  const title = useRef<HTMLHeadingElement>(null);
  const shown = none.current === false;
  useEffect(() => {
    if (shown) title.current?.focus();
  }, [shown]);
  if (none.current) return children;
  if (!list) return null;
  const programs = found(list);
  const chosen = programs.find((c) => c.provider === picked) ?? programs.find((c) => !whyNot(c)) ?? programs[0];
  const box = "rounded-xl border bg-card px-3 py-2 text-center";
  const boxes = [
    [chosen?.title ?? "", "AI program"],
    ["openform", "asks before commands"],
    ["Your folder", "plain files"],
  ];
  return (
    <div className="paper flex min-h-full flex-col items-center justify-center gap-6 px-6 py-8">
      <div className="grid gap-2 text-center">
        <h1 ref={title} tabIndex={-1} className="text-3xl font-semibold tracking-tight text-balance">
          Pick who helps you make things
        </h1>
        <p className="text-muted-foreground">openform found these on your computer. You only do this once.</p>
      </div>
      <ol aria-label="How it goes together" className="flex w-full max-w-[480px] items-center">
        {boxes.map(([name, what], at) => (
          <li key={what} className="flex flex-1 items-center">
            {at > 0 && <span aria-hidden="true" className="w-8 shrink-0 border-t border-dashed border-primary" />}
            <span className={`${box} min-w-0 flex-1 ${at === 1 ? "border-primary" : ""}`}>
              <span className="block truncate text-sm font-medium">{name}</span>
              <span className="block text-xs text-muted-foreground">{what}</span>
            </span>
          </li>
        ))}
      </ol>
      <div className="grid w-full max-w-[480px] gap-2">
        <fieldset className="grid gap-2">
          <legend className="sr-only">AI program</legend>
          {programs.map((c) => (
            <Button
              key={c.provider}
              variant="outline"
              aria-pressed={c === chosen}
              className="h-auto justify-between rounded-2xl bg-card px-4 py-3 text-left aria-pressed:border-primary dark:bg-card"
              onClick={() => setPicked(c.provider)}
            >
              <span className="grid min-w-0">
                <span className="font-medium">{c.title}</span>
                <span className="text-xs font-normal text-muted-foreground">
                  {states[c.state][1]}
                  {c.check && ` · ${accounts[c.check.account]}`}
                </span>
              </span>
              {c === chosen && <Check aria-hidden className="text-primary-ink" />}
            </Button>
          ))}
        </fieldset>
        {chosen && whyNot(chosen) ? (
          <Button size="lg" onClick={onSetUp}>
            Set up {chosen.title}
          </Button>
        ) : (
          <Button
            size="lg"
            onClick={() => {
              if (chosen) keep(PROVIDER, chosen.provider);
              onDone();
            }}
          >
            Continue with {chosen?.title}
          </Button>
        )}
        <Button variant="link" className="text-muted-foreground" onClick={onDone}>
          Look around first, without an AI
        </Button>
      </div>
    </div>
  );
}
