// The "AI connections" section of Settings: which programs openform can drive,
// whether each one works, and how it is paid for. Every choice is a press.

import { Button, Status } from "@openform/ui";
import { useEffect, useState } from "react";
import { type Choice, type Connection, link } from "./core";
import { accounts, states, when } from "./words";

function Facts({ of }: { of: Connection }) {
  return (
    <details>
      <summary className="cursor-pointer text-muted-foreground">What it needs, costs and who sees your data</summary>
      <dl className="mt-1 grid gap-1">
        {[
          ["Needs", of.needs],
          ["Costs", of.costs],
          ["Who sees your data", of.data],
          ["Signing out", of.signOut],
          ["Terms", of.termsRead ? `Read on ${of.termsRead}.` : "openform's makers have not read them."],
          ["Pages", of.links.join("\n")],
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

function Card({ of, changed }: { of: Connection; changed: (next: Connection) => void }) {
  const [doing, setDoing] = useState<string>();
  const [problem, setProblem] = useState<string>();
  const run = async (what: string, call: () => Promise<Connection>) => {
    setDoing(what);
    setProblem(undefined);
    try {
      changed(await call());
    } catch (error) {
      setProblem(error instanceof Error ? error.message : String(error));
    }
    setDoing(undefined);
  };
  const choose = (change: Partial<Choice>) =>
    run("Saving…", () =>
      link.choose(of.provider, { on: of.on, access: of.access, crewPlan: of.crew?.plan ?? false, ...change }),
    );
  const busy = doing !== undefined;
  // A connection that is off must not look ready.
  const [tone, state] = of.on ? states[of.state] : (["idle", "Off"] as const);
  const button = (words: string, act: () => void) => (
    <Button variant="outline" size="sm" disabled={busy} aria-label={`${words}: ${of.title}`} onClick={act}>
      {words}
    </Button>
  );

  return (
    <li aria-label={of.title} className="grid gap-1.5 rounded-lg border p-3">
      <h4 className="flex flex-wrap items-center justify-between gap-2 font-medium">
        {of.title}
        <Status tone={tone}>{state}</Status>
      </h4>
      {!of.on && of.offWhy && <p className="text-muted-foreground">{of.offWhy}</p>}
      {of.on && (
        <>
          <p className="text-muted-foreground">
            {of.checkedAt ? `Checked ${when(of.checkedAt)}. ` : ""}
            {of.state === "not_installed" ? "" : accounts[of.account]}
            {of.version && ` Version ${of.version}${of.tested ? "" : ", which openform was not tested with"}.`}
          </p>
          {of.says && <p className="break-words text-status-warn">{of.says}</p>}
          {of.reply && <p className="break-words">Its answer: {of.reply}</p>}
          <fieldset className="flex flex-wrap items-center gap-3">
            <legend className="sr-only">How {of.title} is paid for</legend>
            <span aria-hidden>Paid with</span>
            {(
              [
                ["account", "My plan"],
                ["key", "An API key"],
              ] as const
            ).map(([access, words]) => (
              <label key={access} className="flex items-center gap-1.5">
                <input
                  type="radio"
                  name={`access-${of.provider}`}
                  checked={of.access === access}
                  disabled={busy}
                  onChange={() => void choose({ access })}
                />
                {words}
              </label>
            ))}
          </fieldset>
          {of.crew && (
            <label className="flex items-start gap-1.5">
              <input
                type="checkbox"
                className="mt-1"
                checked={of.crew.plan}
                disabled={busy}
                onChange={(e) => void choose({ crewPlan: e.target.checked })}
              />
              <span>
                A crew may use my plan.
                <span className="block text-muted-foreground">{of.crew.why}</span>
              </span>
            </label>
          )}
        </>
      )}
      <div className="flex flex-wrap gap-2">
        {of.on ? (
          <>
            {button("Check", () => void run("Checking…", () => link.check(of.provider, false)))}
            {of.state !== "not_installed" &&
              button("Test with a short request", () => void run("Testing…", () => link.check(of.provider, true)))}
            {of.canSignIn &&
              of.state !== "not_installed" &&
              (of.account === "signed_in"
                ? button("Sign out", () => void run("Signing out…", () => link.signOut(of.provider)))
                : button("Sign in", () => void run("Signing in in its own window…", () => link.signIn(of.provider))))}
            {button("Turn off", () => void choose({ on: false }))}
          </>
        ) : (
          button("Turn on", () => void choose({ on: true }))
        )}
      </div>
      <p role="status" className="text-muted-foreground empty:hidden">
        {doing}
      </p>
      {problem && (
        <p role="alert" className="text-status-warn">
          {problem}
        </p>
      )}
      <Facts of={of} />
    </li>
  );
}

export default function Connections() {
  const [list, setList] = useState<Connection[]>();
  const [problem, setProblem] = useState<string>();
  useEffect(() => {
    link.read().then(setList, (error: unknown) => setProblem(error instanceof Error ? error.message : String(error)));
  }, []);
  const changed = (next: Connection) => setList((now) => now?.map((c) => (c.provider === next.provider ? next : c)));
  return (
    <section aria-labelledby="connections">
      <h3 id="connections" className="mb-1 font-medium">
        AI connections
      </h3>
      <p className="mb-2 text-muted-foreground">
        openform drives AI programs that you already use. It never sees your password.
      </p>
      {problem && (
        <p role="alert" className="text-status-warn">
          {problem}
        </p>
      )}
      {!list && !problem && <p role="status">Looking…</p>}
      {list && (
        <ul aria-label="Connections" className="grid gap-2">
          {list.map((c) => (
            <Card key={c.provider} of={c} changed={changed} />
          ))}
        </ul>
      )}
    </section>
  );
}
