// The "AI connections" section of Settings: which programs openform can drive,
// whether each one works, and how it is paid for. Every choice is a press.

import type { Command, CommandError, ConnectionChoice, ConnectionSetup } from "@openform/contracts";
import { Button, Status } from "@openform/ui";
import { useEffect, useRef, useState } from "react";
import type { OnBatch } from "../crew";
import { Problem } from "../Problem";
import type { Ask } from "../session";
import { ApprovalCard } from "../sessions/ApprovalCard";
import { visible } from "../sessions/visible";
import { type ConnectionsStore, useConnections } from "./store";
import { accounts, states, testCost, unpaid, when, works } from "./words";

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

function Card({ of, store }: { of: ConnectionSetup; store: ConnectionsStore }) {
  const [sending, setSending] = useState(false);
  const [problem, setProblem] = useState<CommandError>();
  /** The choice just pressed, shown until the core's answer has been read. */
  const [pressed, setPressed] = useState<ConnectionChoice>();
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
      {supported && choice.on && (
        <>
          {facts.asks_who_pays ? (
            <fieldset className="grid gap-1">
              <legend className="sr-only">How {of.title} is paid for</legend>
              <div className="flex flex-wrap items-center gap-3">
                <span aria-hidden>Paid with</span>
                {(
                  [
                    ["plan", "My plan", true],
                    ["key", "An API key", facts.takes_key],
                  ] as const
                ).map(([pays, words, can]) => (
                  <label key={pays} className={`flex items-center gap-1.5 ${can ? "" : "text-muted-foreground"}`}>
                    <input
                      type="radio"
                      name={`pays-${provider}`}
                      checked={shown.pays === pays}
                      disabled={sending || !can}
                      onChange={() => choose({ pays })}
                    />
                    {words}
                  </label>
                ))}
              </div>
              {!shown.pays && <p className="text-status-warn">Choose how it is paid for.</p>}
              {!facts.takes_key && <p className="text-muted-foreground">openform cannot keep a key for it yet.</p>}
            </fieldset>
          ) : (
            <p className="text-muted-foreground">
              Each of its models has its own way of being paid for, which you set up in {of.title}.
            </p>
          )}
          {facts.crew_warning && (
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
      <div className="flex flex-wrap gap-2">
        {!installed && supported && button("Look again", () => void store.read())}
        {installed && choice.on && (
          <>
            {button(
              "Check",
              () => void run({ command: "check_connection", args: { provider, ask_ai: false } }),
              busy || unpaid(of),
            )}
            {button(
              "Test with a short request",
              () => void run({ command: "check_connection", args: { provider, ask_ai: true } }),
              busy || unpaid(of),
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
      </div>
      <p role="status" className="text-muted-foreground empty:hidden">
        {of.busy ? works[of.busy] : sending ? "Saving…" : ""}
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
        openform drives AI programs that you already use. It never sees your password.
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
    </section>
  );
}
