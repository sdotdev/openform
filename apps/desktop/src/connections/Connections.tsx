// The "AI connections" section of Settings: which programs openform can drive,
// whether each one works, and how it is paid for. Every choice is a press.

import type { Command, CommandError, ConnectionChoice, ConnectionSetup } from "@openform/contracts";
import { Button, Input, PixelLoader, Status } from "@openform/ui";
import { ChevronDown as ChevronDownIcon } from "@openform/ui/icons";
import { useEffect, useRef, useState } from "react";
import { useRemember } from "@/components/openform/remembered";
import { ConnectionRowsSkeleton } from "@/components/openform/skeletons";
import type { OnBatch } from "../crew";
import { Problem } from "../Problem";
import type { Ask } from "../session";
import { ApprovalCard } from "../sessions/ApprovalCard";
import { visible } from "../sessions/visible";
import { Limits, limits } from "../usage/Usage";
import { AddAgent } from "./AddAgent";
import { DownloadHere, Get, toDownload, useFollowEngines } from "./Get";
import { Logo } from "./Logo";
import { type ConnectionsStore, useConnections } from "./store";
import { accounts, keyless, next, states, stateWords, testCost, unpaid, when, works } from "./words";

function Facts({ of }: { of: ConnectionSetup }) {
  const { facts } = of;
  return (
    <details>
      <summary className="min-h-6 cursor-pointer text-muted-foreground">
        What it needs, costs and who sees your data
      </summary>
      <dl className="mt-1 grid gap-1">
        {[
          ["Needs", facts.needs],
          ["Costs", facts.costs],
          ["Who sees your data", facts.data],
          ["What an agent can do", facts.at_start],
          ["Signing out", facts.sign_out],
          ["Terms", facts.terms_read ? `Read on ${facts.terms_read}.` : "openform's makers have not read them."],
          ["Pages", facts.links.join("\n")],
        ].map(([name, text]) => (
          <div key={name}>
            <dt className="font-medium">{name}</dt>
            <dd className="break-words whitespace-pre-line text-muted-foreground">{text}</dd>
          </div>
        ))}
      </dl>
    </details>
  );
}

/** The user's key goes from this field to the core, and is kept nowhere here: not in
 * the page's own state, and not in its store. It is never shown again. */
function Key({ of, busy, run }: { of: ConnectionSetup; busy: boolean; run: (command: Command) => Promise<void> }) {
  const { provider, title } = of;
  const field = useRef<HTMLInputElement>(null);
  const keep = async () => {
    const key = field.current?.value ?? "";
    if (field.current) field.current.value = "";
    await run({ command: "keep_key", args: { provider, key } });
  };
  return (
    <form
      className="grid gap-1.5"
      autoComplete="off"
      onSubmit={(e) => {
        e.preventDefault();
        // A key typed while the choice before it is still being saved counts too.
        if (!busy || field.current?.value) void keep();
      }}
    >
      <label htmlFor={`typed-key-${provider}`}>{of.key_since ? "Another key" : "Your API key"}</label>
      <Input
        id={`typed-key-${provider}`}
        ref={field}
        type="password"
        autoComplete="off"
        spellCheck={false}
        aria-describedby={`key-${provider}`}
      />
      <p id={`key-${provider}`} className="text-muted-foreground">
        It is kept in your system's own keychain and given only to {title}. It is not shown again, and not tried until
        you press Check.
      </p>
      <Button type="submit" variant="outline" size="sm" className="justify-self-start">
        {of.key_since ? "Replace the key" : "Keep the key"}
      </Button>
    </form>
  );
}

/** Which of the account's models openform may use. One that is off is used by no chat and no agent. */
function Models({
  of,
  sending,
  run,
}: {
  of: ConnectionSetup;
  sending: boolean;
  run: (command: Command) => Promise<void>;
}) {
  const { provider, models } = of;
  if (!models?.length) return <p className="text-muted-foreground">Press Check to choose which models it may use.</p>;
  return (
    <fieldset className="grid gap-1">
      <legend className="mb-1">Models openform may use</legend>
      <div className="flex flex-wrap gap-x-5 gap-y-1">
        {models.map((m) => (
          <label key={m.id} className="flex min-h-6 items-center gap-2">
            <input
              type="checkbox"
              className="size-4 accent-primary"
              checked={m.on}
              disabled={sending}
              onChange={(e) =>
                void run({ command: "switch_model", args: { provider, model: m.id, on: e.target.checked } })
              }
            />
            {visible(m.name)}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

function Card({ of, store }: { of: ConnectionSetup; store: ConnectionsStore }) {
  const [sending, setSending] = useState(false);
  const [problem, setProblem] = useState<CommandError>();
  /** The choice just pressed, shown until the core's answer has been read. */
  const [pressed, setPressed] = useState<ConnectionChoice>();
  /** The warning about the plan is on screen, and not answered. */
  const [warned, setWarned] = useState(false);
  /** The program was just fetched here, so what comes next is said. */
  const [got, setGot] = useState(false);
  const [opened, setOpened] = useState(false);
  /** One after the other, and a failure ends it. */
  const run = async (...commands: Command[]) => {
    setSending(true);
    setProblem(undefined);
    let error: CommandError | undefined;
    for (const command of commands) {
      error = await store.act(command);
      if (error) break;
    }
    setProblem(error);
    setPressed(undefined);
    setSending(false);
  };
  const { provider, facts, choice, check } = of;
  const shown = pressed ?? choice;
  const choose = (change: Partial<ConnectionChoice>) => {
    const next = { ...choice, ...change };
    setPressed(next);
    const chose: Command = { command: "choose_connection", args: { provider, choice: next } };
    // Saying who pays, or turning it on, is asking to connect, so the check follows by itself.
    const connects =
      (change.pays !== undefined || change.on) &&
      next.on &&
      !unpaid({ ...of, choice: next }) &&
      !keyless({ ...of, choice: next }) &&
      supported &&
      of.state !== "not_installed";
    void (connects ? run(chose, { command: "check_connection", args: { provider, ask_ai: false } }) : run(chose));
  };
  const plan = ["plan", "My plan", true] as const;
  const key = ["key", "An API key", facts.takes_key] as const;
  const ways = facts.plan_warning ? [key, plan] : [plan, key];
  const busy = sending || of.busy !== undefined;
  /** It is waiting, or something went wrong, so its row does not stay shut. */
  const asked = of.busy !== undefined || warned || got || problem !== undefined;
  const supported = of.state !== "not_supported";
  const installed = supported && of.state !== "not_installed";
  // A connection that is off must not look ready.
  const [tone, state] = installed && !choice.on ? states.off : stateWords(of);
  const unchosen = facts.asks_who_pays && installed && choice.on && !choice.pays;
  const check_ = () => void run({ command: "check_connection", args: { provider, ask_ai: false } });
  const signIn = () => void run({ command: "sign_in", args: { provider } });
  const setUp = () => setOpened(true);
  /** Only its maker has it, so the row offers that page and says no more. */
  const fetched = toDownload(of) && !of.gets.length;
  /** The one next step, on the row itself. */
  const step: [string, () => void] | undefined =
    !supported || busy || fetched
      ? undefined
      : !choice.on
        ? ["Turn on", () => choose({ on: true })]
        : !installed
          ? of.gets.length
            ? opened || asked
              ? undefined
              : ["Set up", setUp]
            : ["Look again", () => void store.read()]
          : unpaid(of) || keyless(of)
            ? opened || asked
              ? undefined
              : ["Set up", setUp]
            : of.state === "ready" || (of.state === "not_checked" && of.connected)
              ? undefined
              : of.state === "signed_out" && facts.can_sign_in && choice.pays !== "key"
                ? ["Sign in", signIn]
                : ["Connect", check_];
  const line = of.busy
    ? works[of.busy]
    : of.gets.length && (choice.on || of.state === "not_installed")
      ? "Needs a download first"
      : fetched
        ? ""
        : of.says
          ? visible(of.says)
          : check
            ? accounts[check.account]
            : unchosen
              ? "Choose how it is paid for."
              : "";
  const button = (words: string, act: () => void, disabled = false) => (
    <Button variant="outline" size="sm" disabled={disabled} aria-label={`${words}: ${of.title}`} onClick={act}>
      {words}
    </Button>
  );

  return (
    <li aria-label={of.title} className="relative">
      {/* One line a program, with its next step. What needs the user is open by itself. */}
      <details className="group" open={opened || asked} onToggle={(e) => setOpened(e.currentTarget.open)}>
        <summary className="flex min-h-19 cursor-pointer list-none items-center gap-3 py-4 pr-28 [&::-webkit-details-marker]:hidden">
          <Logo of={of.provider} className={`size-9 ${installed && choice.on ? "" : "opacity-60"}`} />
          <span className="min-w-0 flex-1">
            <span className="block font-semibold">{of.title}</span>
            <span
              className={`flex items-center gap-2 break-words ${line === of.says && tone !== "idle" ? "text-status-warn" : "text-muted-foreground"}`}
            >
              {of.busy && <PixelLoader />}
              {line}
            </span>
          </span>
          <Status tone={tone}>{state}</Status>
          <ChevronDownIcon
            aria-hidden
            className="size-4 shrink-0 text-muted-foreground group-open:rotate-180 motion-safe:transition-transform"
          />
        </summary>
        <div className="grid gap-3 pb-4">
          {choice.on && of.gets.length > 0 && <Get of={of} onGet={() => setGot(true)} />}
          {supported && choice.on && (
            <>
              {facts.asks_who_pays && (
                <fieldset className="grid gap-1">
                  <legend className="sr-only">How {of.title} is paid for</legend>
                  <div className="flex flex-wrap items-center gap-x-5 gap-y-1">
                    <span aria-hidden>Paid with</span>
                    {ways.map(([pays, words, can]) => (
                      <label key={pays} className={`flex min-h-6 items-center gap-2 ${can ? "" : "hidden"}`}>
                        <input
                          type="radio"
                          className="size-4 accent-primary"
                          name={`pays-${provider}`}
                          checked={(warned ? "plan" : shown.pays) === pays}
                          disabled={sending || !can}
                          onChange={() => {
                            // The plan is chosen only by the button under its warning.
                            if (pays === "plan" && facts.plan_warning) return setWarned(true);
                            setWarned(false);
                            if (shown.pays !== pays) choose({ pays, accepts_plan_risk: false });
                          }}
                        />
                        {words}
                      </label>
                    ))}
                  </div>
                  {!shown.pays && !warned && of.says && <p className="text-status-warn">Choose how it is paid for.</p>}
                  {warned && (
                    <div role="alert" className="grid gap-1.5 text-status-warn">
                      <p>{facts.plan_warning}</p>
                      <div className="flex flex-wrap gap-2">
                        {button("Use my plan all the same", () => {
                          setWarned(false);
                          choose({ pays: "plan", accepts_plan_risk: true });
                        })}
                        {button("Do not use it", () => setWarned(false))}
                      </div>
                    </div>
                  )}
                </fieldset>
              )}
              {facts.keeps_key && shown.pays === "key" && !warned && <Key of={of} busy={sending} run={run} />}
              {installed && !facts.can_sign_in && of.state === "signed_out" && (
                <p className="text-muted-foreground">{facts.sign_in}</p>
              )}
            </>
          )}
          <p role="status" className="text-muted-foreground empty:hidden">
            {of.busy ? works[of.busy] : sending ? "Saving…" : got && !of.gets.length && choice.on ? next(of) : ""}
          </p>
          <Problem error={problem} />
          {/* Everything that is not needed to connect. */}
          <details>
            <summary className="min-h-6 cursor-pointer text-muted-foreground">
              More
              {installed && of.models?.length
                ? ` · ${of.models.filter((m) => m.on).length} of ${of.models.length} models on`
                : ""}
            </summary>
            <div className="mt-2 grid gap-2">
              {check && (
                <p className="text-muted-foreground">
                  Checked {when(check.at)}. {accounts[check.account]}
                  {check.version &&
                    ` Version ${visible(check.version)}${check.tested ? "" : ", which openform was not tested with"}.`}
                </p>
              )}
              {check?.reply && <p className="break-words">Its answer: {visible(check.reply)}</p>}
              {supported && choice.on && (
                <>
                  {!facts.asks_who_pays && (
                    <p className="text-muted-foreground">
                      Each of its models has its own way of being paid for, which you set up in {of.title}.
                    </p>
                  )}
                  {facts.asks_who_pays && !facts.takes_key && (
                    <p className="text-muted-foreground">openform cannot keep a key for it yet.</p>
                  )}
                  {facts.crew_warning && shown.pays !== "key" && (
                    <label className="flex items-start gap-1.5">
                      <input
                        type="checkbox"
                        className="mt-1"
                        checked={shown.crew_on_plan}
                        disabled={sending}
                        onChange={(e) => choose({ crew_on_plan: e.target.checked })}
                      />
                      <span>
                        A crew may use my plan.
                        <span className="block text-muted-foreground">{facts.crew_warning}</span>
                      </span>
                    </label>
                  )}
                  {installed && <Models of={of} sending={sending} run={run} />}
                  {installed && !facts.can_sign_in && of.state !== "signed_out" && (
                    <p className="text-muted-foreground">{facts.sign_in}</p>
                  )}
                  {installed && <p className="text-muted-foreground">{testCost(of)}</p>}
                </>
              )}
              {/* A kept key can always be removed, also when the program is off or gone. */}
              {of.key_since && <p>openform keeps a key for it, since {when(of.key_since)}.</p>}
              <div className="flex flex-wrap gap-2 empty:hidden">
                {fetched && button("Look again", () => void store.read())}
                {of.key_since &&
                  button("Remove the key", () => void run({ command: "forget_key", args: { provider } }), sending)}
                {installed && choice.on && !busy && !unpaid(of) && !keyless(of) && (
                  <>
                    {button("Check", check_)}
                    {button(
                      "Test with a short request",
                      () => void run({ command: "check_connection", args: { provider, ask_ai: true } }),
                    )}
                  </>
                )}
                {installed && choice.on && !busy && (
                  <>
                    {facts.can_sign_in &&
                      choice.pays === "plan" &&
                      check?.account !== "signed_in" &&
                      step?.[0] !== "Sign in" &&
                      button("Sign in", signIn)}
                    {facts.can_sign_out &&
                      button("Sign out", () => void run({ command: "sign_out", args: { provider } }))}
                  </>
                )}
                {/* Turning it off also ends a check or a sign-in that waits. */}
                {supported && choice.on && button("Turn off", () => choose({ on: false }), sending)}
                {/* Only what the user added. What the program keeps itself stays. */}
                {provider.startsWith("other/") &&
                  button("Remove", () => void run({ command: "remove_agent", args: { provider } }), sending)}
              </div>
              <Facts of={of} />
            </div>
          </details>
        </div>
      </details>
      {fetched && (
        <span className="absolute top-6 right-0 text-right">
          <DownloadHere of={of} />
        </span>
      )}
      {step && (
        <Button
          size="sm"
          variant={step[0] === "Turn on" ? "outline" : "default"}
          className="absolute top-6 right-0"
          aria-label={`${step[0]}: ${of.title}`}
          onClick={step[1]}
        >
          {step[0]}
        </Button>
      )}
    </li>
  );
}

const ASKING = [
  [false, "Auto"],
  [true, "Manual"],
] as const;

/** When openform asks, for all agents. */
function AskMe({ ask }: { ask: Ask }) {
  const [every, setEvery] = useState<boolean>();
  const [problem, setProblem] = useState<CommandError>();
  useEffect(() => {
    void ask({ command: "read_asking" }).then((reply) => {
      if (reply.result === "failed") setProblem(reply.error);
      else if (reply.answer.answer === "asking") setEvery(reply.answer.value);
    });
  }, [ask]);
  const choose = async (every_change: boolean) => {
    const reply = await ask({ command: "set_asking", args: { every_change } });
    setProblem(reply.result === "failed" ? reply.error : undefined);
    if (reply.result !== "failed") setEvery(every_change);
  };
  return (
    <div className="mb-4 grid gap-1.5">
      <div className="flex flex-wrap items-center gap-3">
        <span aria-hidden className="font-semibold">
          Approvals
        </span>
        <fieldset className="flex flex-wrap gap-0.5 rounded-full bg-muted p-0.5">
          <legend className="sr-only">Approvals</legend>
          {ASKING.map(([value, label]) => (
            <Button
              key={label}
              size="sm"
              variant={every === value ? "inverse" : "ghost"}
              aria-pressed={every === value}
              disabled={every === undefined}
              onClick={() => void choose(value)}
            >
              {label}
            </Button>
          ))}
        </fieldset>
      </div>
      {every !== undefined && (
        <p className="text-muted-foreground">
          {every
            ? "openform asks before every change and every command."
            : "Claude Code and Codex use their own auto mode, so you will rarely be asked. For other AIs, openform asks when a step could delete your work, leave the project, install or publish."}
        </p>
      )}
      <Problem error={problem} />
    </div>
  );
}

export default function Connections({ ask, onBatch }: { ask: Ask; onBatch: OnBatch }) {
  const { store, list, questions, answering, problem } = useConnections(ask, onBatch);
  const deny = useRef<HTMLButtonElement>(null);
  const first = questions[0]?.id;
  useFollowEngines(store);
  const remember = useRemember("app:connections");
  // The question blocks what was just pressed, so it takes the focus, on Deny,
  // and is shown from its top.
  useEffect(() => {
    if (!first) return;
    deny.current?.closest("section")?.scrollIntoView({ block: "start" });
    deny.current?.focus({ preventScroll: true });
  }, [first]);
  return (
    <section aria-labelledby="connections">
      <h2 id="connections" className="font-semibold text-base">
        AI connections
      </h2>
      <p className="mt-1 mb-5 text-muted-foreground">
        openform uses AI programs you already have. It never sees your password.
      </p>
      <AskMe ask={ask} />
      {limits(list).length > 0 && (
        <section aria-label="Usage left" className="pixel-card mb-2 grid gap-3 rounded-2xl bg-card p-5">
          <h3 className="font-medium">Usage left</h3>
          <Limits of={limits(list)} />
        </section>
      )}
      <div ref={remember}>
        {questions.length > 0 && (
          <div className="mb-2 grid gap-2">
            {questions.map((question, at) => (
              <ApprovalCard
                key={question.id}
                approval={question}
                at={at}
                {...(at === 0 && { denyRef: deny })}
                stopping={false}
                answering={answering.has(question.id)}
                onAnswer={(decision) => void store?.answer(question.id, decision)}
              />
            ))}
          </div>
        )}
        <Problem error={problem} />
        {problem && (
          <Button variant="outline" size="sm" className="mb-2" onClick={() => void store?.read()}>
            Look again
          </Button>
        )}
        {!list && !problem && <ConnectionRowsSkeleton />}
        {list && store && (
          <ul aria-label="Connections" className="pixel-card divide-y divide-border rounded-2xl bg-card px-5">
            {list.map((c) => (
              <Card key={c.provider} of={c} store={store} />
            ))}
          </ul>
        )}
        {list && store && <AddAgent store={store} />}
      </div>
    </section>
  );
}
