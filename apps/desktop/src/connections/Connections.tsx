// The "AI connections" section of Settings: which programs openform can drive,
// whether each one works, and how it is paid for. Every choice is a press.

import type { Command, CommandError, ConnectionChoice, ConnectionSetup } from "@openform/contracts";
import { Button, Input, Status } from "@openform/ui";
import { useEffect, useRef, useState } from "react";
import type { OnBatch } from "../crew";
import { Details } from "../engines/Details";
import { Progress } from "../engines/Downloads";
import { link } from "../engines/manager";
import { useCommand, useEngines } from "../engines/use";
import { Problem } from "../Problem";
import type { Ask } from "../session";
import { ApprovalCard } from "../sessions/ApprovalCard";
import { visible } from "../sessions/visible";
import { AddAgent } from "./AddAgent";
import { type ConnectionsStore, useConnections } from "./store";
import { accounts, keyless, next, states, testCost, unpaid, when, works } from "./words";

function Facts({ of }: { of: ConnectionSetup }) {
  const { facts } = of;
  return (
    <details>
      <summary className="cursor-pointer text-muted-foreground">What it needs, costs and who sees your data</summary>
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

/** Fetches what is missing. All that the gate's question would show stands beside the
 * button, because the press is the user's yes (decision 0010). */
function Get({ of, onGet }: { of: ConnectionSetup; onGet: () => void }) {
  const { list } = useEngines();
  const { problem, run } = useCommand();
  const missing = list.filter((e) => of.gets.includes(e.id) && e.state !== "installed");
  if (!missing.length) return null;
  const downloading = missing.filter((e) => e.state === "downloading");
  // Claude Code itself is there, and only openform's own part is missing.
  const words = of.gets.includes(of.provider) ? `Get ${of.title}` : `Get what ${of.title} needs here`;
  const all = (act: (id: string) => Promise<void>, which = missing) =>
    void run(async () => {
      for (const { id } of which) await act(id);
    });
  return (
    <div className="grid gap-1.5">
      {missing.map((e) => (
        <div key={e.id} className="grid gap-1">
          <p className="font-medium">{e.name}</p>
          {e.state === "downloading" ? <Progress engine={e} /> : <Details engine={e} />}
          {e.problem && <p className="break-words text-status-warn">{visible(e.problem)}</p>}
        </div>
      ))}
      {problem && (
        <p role="alert" className="text-status-warn">
          {problem}
        </p>
      )}
      {/* One button for both, so that it keeps the focus. */}
      <Button
        variant={downloading.length ? "outline" : "default"}
        size="sm"
        className="justify-self-start"
        onClick={() => {
          if (downloading.length) return all(link.cancel, downloading);
          onGet();
          all(link.install);
        }}
      >
        {downloading.length ? "Stop downloading" : words}
      </Button>
    </div>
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
  const run = async (command: Command) => {
    setSending(true);
    setProblem(undefined);
    setProblem(await store.act(command));
    setPressed(undefined);
    setSending(false);
  };
  const { provider, facts, choice, check } = of;
  const shown = pressed ?? choice;
  const choose = (change: Partial<ConnectionChoice>) => {
    const next = { ...choice, ...change };
    setPressed(next);
    void run({ command: "choose_connection", args: { provider, choice: next } });
  };
  const plan = ["plan", "My plan", true] as const;
  const key = ["key", "An API key", facts.takes_key] as const;
  const ways = facts.plan_warning ? [key, plan] : [plan, key];
  const busy = sending || of.busy !== undefined;
  const supported = of.state !== "not_supported";
  const installed = supported && of.state !== "not_installed";
  // A connection that is off must not look ready.
  const [tone, state] = installed && !choice.on ? states.off : states[of.state];
  const button = (words: string, act: () => void, disabled = busy) => (
    <Button variant="outline" size="sm" disabled={disabled} aria-label={`${words}: ${of.title}`} onClick={act}>
      {words}
    </Button>
  );

  return (
    <li aria-label={of.title} className="grid gap-1.5 rounded-lg border p-3">
      <h4 className="flex flex-wrap items-center justify-between gap-2 font-medium">
        {of.title}
        <Status tone={tone}>{state}</Status>
      </h4>
      {of.says && (
        <p className={`break-words ${tone === "idle" ? "text-muted-foreground" : "text-status-warn"}`}>
          {visible(of.says)}
        </p>
      )}
      {check && (
        <p className="text-muted-foreground">
          Checked {when(check.at)}. {accounts[check.account]}
          {check.version &&
            ` Version ${visible(check.version)}${check.tested ? "" : ", which openform was not tested with"}.`}
        </p>
      )}
      {check?.reply && <p className="break-words">Its answer: {visible(check.reply)}</p>}
      {choice.on && of.gets.length > 0 && <Get of={of} onGet={() => setGot(true)} />}
      {supported && choice.on && (
        <>
          {facts.asks_who_pays ? (
            <fieldset className="grid gap-1">
              <legend className="sr-only">How {of.title} is paid for</legend>
              <div className="flex flex-wrap items-center gap-3">
                <span aria-hidden>Paid with</span>
                {ways.map(([pays, words, can]) => (
                  <label key={pays} className={`flex items-center gap-1.5 ${can ? "" : "text-muted-foreground"}`}>
                    <input
                      type="radio"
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
              {!shown.pays && !warned && <p className="text-status-warn">Choose how it is paid for.</p>}
              {!facts.takes_key && <p className="text-muted-foreground">openform cannot keep a key for it yet.</p>}
            </fieldset>
          ) : (
            <p className="text-muted-foreground">
              Each of its models has its own way of being paid for, which you set up in {of.title}.
            </p>
          )}
          {facts.keeps_key && shown.pays === "key" && !warned && <Key of={of} busy={sending} run={run} />}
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
          {installed && !facts.can_sign_in && <p className="text-muted-foreground">{facts.sign_in}</p>}
          {installed && <p className="text-muted-foreground">{testCost(of)}</p>}
        </>
      )}
      {/* A kept key can always be removed, also when the program is off or gone. */}
      {of.key_since && <p>openform keeps a key for it, since {when(of.key_since)}.</p>}
      {of.key_since && (
        <div>{button("Remove the key", () => void run({ command: "forget_key", args: { provider } }), sending)}</div>
      )}
      <div className="flex flex-wrap gap-2">
        {!installed && supported && button("Look again", () => void store.read())}
        {installed && choice.on && (
          <>
            {button(
              "Check",
              () => void run({ command: "check_connection", args: { provider, ask_ai: false } }),
              busy || unpaid(of) || keyless(of),
            )}
            {button(
              "Test with a short request",
              () => void run({ command: "check_connection", args: { provider, ask_ai: true } }),
              busy || unpaid(of) || keyless(of),
            )}
            {facts.can_sign_in &&
              choice.pays === "plan" &&
              check?.account !== "signed_in" &&
              button("Sign in", () => void run({ command: "sign_in", args: { provider } }))}
            {facts.can_sign_out && button("Sign out", () => void run({ command: "sign_out", args: { provider } }))}
          </>
        )}
        {/* Turning it off also ends a check or a sign-in that waits. */}
        {supported &&
          (choice.on
            ? button("Turn off", () => choose({ on: false }), sending)
            : button("Turn on", () => choose({ on: true }), sending))}
        {/* Only what the user added. What the program keeps itself stays. */}
        {provider.startsWith("other/") &&
          button("Remove", () => void run({ command: "remove_agent", args: { provider } }), sending)}
      </div>
      <p role="status" className="text-muted-foreground empty:hidden">
        {of.busy ? works[of.busy] : sending ? "Saving…" : got && !of.gets.length && choice.on ? next(of) : ""}
      </p>
      <Problem error={problem} />
      <Facts of={of} />
    </li>
  );
}

export default function Connections({ ask, onBatch }: { ask: Ask; onBatch: OnBatch }) {
  const { store, list, questions, answering, problem } = useConnections(ask, onBatch);
  const deny = useRef<HTMLButtonElement>(null);
  const first = questions[0]?.id;
  // A program is there, or gone, as soon as its engine is.
  const engines = useEngines()
    .list.filter((e) => e.state === "installed")
    .map((e) => e.id)
    .join(" ");
  const known = useRef(engines);
  useEffect(() => {
    if (known.current === engines) return;
    known.current = engines;
    void store?.read();
  }, [engines, store]);
  // The question blocks what was just pressed, so it takes the focus, on Deny,
  // and is shown from its top.
  useEffect(() => {
    if (!first) return;
    deny.current?.closest("section")?.scrollIntoView({ block: "start" });
    deny.current?.focus({ preventScroll: true });
  }, [first]);
  return (
    <section aria-labelledby="connections" className="border-t pt-4">
      <h3 id="connections" className="mb-1 font-medium">
        AI connections
      </h3>
      <p className="mb-2 text-muted-foreground">
        openform drives AI programs that you already use, and can fetch Codex and OpenCode for you. It never sees your
        password, and keeps a key only where you type one here.
      </p>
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
      {!list && !problem && <p role="status">Looking…</p>}
      {list && store && (
        <ul aria-label="Connections" className="grid gap-2">
          {list.map((c) => (
            <Card key={c.provider} of={c} store={store} />
          ))}
        </ul>
      )}
      {list && store && <AddAgent store={store} />}
    </section>
  );
}
