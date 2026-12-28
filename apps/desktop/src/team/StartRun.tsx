// Before agents begin: who may work, how it is paid for, and where it ends.
// Pressing Start can be the user's yes to all of it, so it is all said here.

import type { CommandError, ConnectionSetup, NewRun } from "@openform/contracts";
import { disciplineLabel } from "@openform/crew";
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  Label,
} from "@openform/ui";
import { type ReactNode, useEffect, useId, useRef, useState } from "react";
import { useKept } from "../kept";
import { Problem } from "../Problem";
import type { Ask } from "../session";
import { canWork, type Plan, paidOf, plan, toRun, type Worker } from "./start";

export const select = "h-8 w-full min-w-0 rounded-lg border border-input bg-background px-2";
const states: Record<string, string> = {
  not_installed: "is not installed",
  off: "is turned off",
  signed_out: "needs you to sign in",
  broken: "does not work",
};

function Field({ label, children }: { label: string; children: (id: string) => ReactNode }) {
  const id = useId();
  return (
    <div className="grid min-w-0 content-start gap-1">
      <Label htmlFor={id}>{label}</Label>
      {children(id)}
    </div>
  );
}

export function StartRun({
  ask,
  projectName,
  onStart,
  onClose,
}: {
  ask: Ask;
  projectName: string;
  onStart: (run: NewRun) => Promise<CommandError | undefined>;
  onClose: () => void;
}) {
  const [setups, setSetups] = useState<ConnectionSetup[]>();
  const [form, setForm] = useKept<Plan | undefined>("team.start", undefined);
  const [failed, setFailed] = useState<CommandError>();
  const [wrong, setWrong] = useState<string[]>([]);
  const [starting, setStarting] = useState(false);
  const title = useRef<HTMLHeadingElement>(null);

  // biome-ignore lint/correctness/useExhaustiveDependencies: read once, when the window opens.
  useEffect(() => {
    let here = true;
    void ask({ command: "read_connections" }).then((reply) => {
      if (!here) return;
      if (reply.result === "failed") return setFailed(reply.error);
      if (reply.answer.answer !== "connections") return;
      const all = reply.answer.value.filter((s) => s.state !== "not_supported");
      setSetups(all);
      // With one to choose from there is no choice to make. Otherwise it stays with the user.
      const able = all.filter(canWork);
      const known = (provider: string) => able.some((s) => s.provider === provider);
      const only = able.length === 1 ? (able[0]?.provider ?? "") : "";
      setForm((old) =>
        old
          ? { ...old, workers: old.workers.map((w) => (known(w.provider) ? w : { ...w, provider: only })) }
          : plan(`Work on ${projectName}`, only),
      );
    });
    return () => {
      here = false;
    };
  }, []);

  const able = setups?.filter(canWork) ?? [];
  const not = setups?.filter((s) => !canWork(s)) ?? [];
  const change = (more: Partial<Plan>) => setForm((old) => old && { ...old, ...more });
  const worker = (key: number, more: Partial<Worker>) =>
    setForm((old) => old && { ...old, workers: old.workers.map((w) => (w.key === key ? { ...w, ...more } : w)) });
  const used = able.filter((s) => form?.workers.some((w) => w.provider === s.provider));
  const keys = used.filter((s) => paidOf(s) === "key");

  const start = async () => {
    if (!form || starting) return;
    const made = toRun(form, able);
    setFailed(undefined);
    if ("problems" in made) return setWrong(made.problems);
    setWrong([]);
    setStarting(true);
    const problem = await onStart(made.run);
    setStarting(false);
    if (problem) setFailed(problem);
    else onClose();
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-2xl" initialFocus={title}>
        <DialogHeader>
          <DialogTitle ref={title} tabIndex={-1} className="pr-8 outline-none!">
            Start work
          </DialogTitle>
          <DialogDescription>
            Agents do the tasks of this project, each in a copy of its own. Finished work comes into the project once
            its conditions are met.
          </DialogDescription>
        </DialogHeader>
        {!setups && !failed && <p className="text-muted-foreground">Looking for agents…</p>}
        {setups && able.length === 0 && (
          <p>No agent can work yet. Set one up in Settings, under AI connections, and come back.</p>
        )}
        {form && able.length > 0 && (
          <form
            id="start-run"
            className="grid gap-4"
            onSubmit={(e) => {
              e.preventDefault();
              void start();
            }}
          >
            <Field label="Name">
              {(id) => <Input id={id} value={form.name} onChange={(e) => change({ name: e.target.value })} />}
            </Field>
            <fieldset className="grid gap-3">
              <legend className="mb-1 font-medium">Who works</legend>
              {form.workers.map((w, at) => {
                const setup = able.find((s) => s.provider === w.provider);
                const paid = setup && paidOf(setup);
                return (
                  <fieldset key={w.key} className="grid gap-2 rounded-lg border p-3">
                    <legend className="sr-only">Agent {at + 1}</legend>
                    <div className="grid gap-2 sm:grid-cols-3">
                      <Field label="Agent">
                        {(id) => (
                          <select
                            id={id}
                            className={select}
                            value={w.provider}
                            onChange={(e) => worker(w.key, { provider: e.target.value })}
                          >
                            <option value="">Choose one</option>
                            {able.map((s) => (
                              <option key={s.provider} value={s.provider}>
                                {s.title}
                                {s.state === "not_checked" && " (not checked yet)"}
                                {s.state === "limited" && " (at its limit)"}
                              </option>
                            ))}
                          </select>
                        )}
                      </Field>
                      <Field label="Work">
                        {(id) => (
                          <select
                            id={id}
                            className={select}
                            value={w.work}
                            onChange={(e) => worker(w.key, { work: e.target.value as Worker["work"] })}
                          >
                            <option value="all">All work</option>
                            {Object.entries(disciplineLabel).map(([key, words]) => (
                              <option key={key} value={key}>
                                {words}
                              </option>
                            ))}
                          </select>
                        )}
                      </Field>
                      <Field label="Model (optional)">
                        {(id) => (
                          <Input id={id} value={w.model} onChange={(e) => worker(w.key, { model: e.target.value })} />
                        )}
                      </Field>
                    </div>
                    {setup && (
                      <p className="text-muted-foreground">
                        {paid === "plan"
                          ? "Paid by your plan. "
                          : paid === "key"
                            ? setup.facts.asks_who_pays
                              ? "Paid with your key: every prompt costs money. "
                              : "openform cannot tell how its models are paid for, so it counts every prompt as paid. "
                            : "You have not chosen yet how it is paid for. "}
                        {w.model.trim() === "" &&
                          `No model is named, so it uses the one that is set up in ${setup.title}. `}
                        {setup.facts.at_start}
                      </p>
                    )}
                    {paid === "key" && !form.withoutCap && (
                      <div className="sm:max-w-52">
                        <Field label={`At most per prompt (${form.currency || "currency"})`}>
                          {(id) => (
                            <Input
                              id={id}
                              inputMode="decimal"
                              value={w.most}
                              onChange={(e) => worker(w.key, { most: e.target.value })}
                            />
                          )}
                        </Field>
                      </div>
                    )}
                    {form.workers.length > 1 && (
                      <Button
                        size="sm"
                        variant="ghost"
                        className="justify-self-start"
                        onClick={() => {
                          change({ workers: form.workers.filter((x) => x.key !== w.key) });
                          title.current?.focus();
                        }}
                      >
                        Take agent {at + 1} away
                      </Button>
                    )}
                  </fieldset>
                );
              })}
              <Button
                size="sm"
                variant="outline"
                className="justify-self-start"
                onClick={() => {
                  const key = Math.max(0, ...form.workers.map((w) => w.key)) + 1;
                  change({ workers: [...form.workers, { key, work: "all", provider: "", model: "", most: "" }] });
                }}
              >
                Add an agent
              </Button>
              {form.workers.length > 1 && (
                <p className="text-muted-foreground">
                  Agents for the same work take over from each other in this order, when one reaches its limit.
                </p>
              )}
            </fieldset>
            <fieldset className="grid gap-2">
              <legend className="mb-1 font-medium">Limits</legend>
              <div className="grid gap-2 sm:grid-cols-3">
                <Field label="Agents at once">
                  {(id) => (
                    <Input
                      id={id}
                      inputMode="numeric"
                      value={form.atOnce}
                      onChange={(e) => change({ atOnce: e.target.value })}
                    />
                  )}
                </Field>
                <Field label="Minutes (none if empty)">
                  {(id) => (
                    <Input
                      id={id}
                      inputMode="numeric"
                      value={form.minutes}
                      onChange={(e) => change({ minutes: e.target.value })}
                    />
                  )}
                </Field>
                <Field label="Prompts (none if empty)">
                  {(id) => (
                    <Input
                      id={id}
                      inputMode="numeric"
                      value={form.prompts}
                      onChange={(e) => change({ prompts: e.target.value })}
                    />
                  )}
                </Field>
                {keys.length > 0 && !form.withoutCap && (
                  <>
                    <Field label="Money for the whole run">
                      {(id) => (
                        <Input
                          id={id}
                          inputMode="decimal"
                          value={form.money}
                          onChange={(e) => change({ money: e.target.value })}
                        />
                      )}
                    </Field>
                    <Field label="Currency">
                      {(id) => (
                        <Input
                          id={id}
                          maxLength={3}
                          value={form.currency}
                          onChange={(e) => change({ currency: e.target.value.toUpperCase() })}
                        />
                      )}
                    </Field>
                  </>
                )}
              </div>
              {keys.length > 0 && (
                <label className="flex items-start gap-2">
                  <input
                    type="checkbox"
                    className="mt-1"
                    checked={form.withoutCap}
                    onChange={(e) => change({ withoutCap: e.target.checked })}
                  />
                  <span>
                    No limit on money. {keys.map((s) => s.title).join(" and ")} can then spend as much as it takes.
                  </span>
                </label>
              )}
            </fieldset>
          </form>
        )}
        {not.length > 0 && (
          <p className="text-muted-foreground">
            {not.map((s) => `${s.title} ${states[s.state] ?? "cannot work now"}.`).join(" ")}
          </p>
        )}
        <div role="alert" className="empty:hidden">
          {wrong.length > 0 && (
            <ul className="rounded-lg bg-status-clash-soft px-3 py-2 text-status-clash">
              {wrong.map((w) => (
                <li key={w}>{w}</li>
              ))}
            </ul>
          )}
        </div>
        <Problem error={failed} />
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" form="start-run" disabled={!form || able.length === 0 || starting}>
            {starting ? "Starting…" : "Start"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
