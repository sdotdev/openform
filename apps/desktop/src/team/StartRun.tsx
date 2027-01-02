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
  Textarea,
} from "@openform/ui";
import { Choose } from "@openform/ui/components/choose";
import { type ReactNode, useEffect, useId, useRef, useState } from "react";
import { useKept } from "../kept";
import { Problem } from "../Problem";
import type { Ask } from "../session";
import { AUTO, autoModels, canWork, limitsText, type Plan, paidOf, plan, toRun, type Worker } from "./start";

export const select = "h-8 w-full min-w-0";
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

function Text({
  label,
  number,
  value,
  onChange,
}: {
  label: string;
  number?: boolean;
  value: string;
  onChange: (typed: string) => void;
}) {
  return (
    <Field label={label}>
      {(id) => (
        <Input
          id={id}
          inputMode={number ? "numeric" : undefined}
          value={value}
          onChange={(e) => onChange(e.target.value)}
        />
      )}
    </Field>
  );
}

export function StartRun({
  ask,
  projectName,
  planning,
  bare,
  planned,
  onStart,
  onClose,
}: {
  ask: Ask;
  projectName: string;
  /** One agent proposes tasks, and does nothing else. */
  planning: boolean;
  /** Neither a brief nor a requirement is there to plan from. */
  bare: boolean;
  /** Shown to the user, because the agent reads it. */
  planned: string | undefined;
  onStart: (run: NewRun, wish: string) => Promise<CommandError | undefined>;
  onClose: () => void;
}) {
  const [setups, setSetups] = useState<ConnectionSetup[]>();
  const [form, setForm] = useKept<Plan | undefined>(planning ? "team.plan" : "team.start", undefined);
  const [wish, setWish] = useKept<string | undefined>("team.wish", undefined);
  const [failed, setFailed] = useState<CommandError>();
  const [wrong, setWrong] = useState<string[]>([]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: what was wrong says nothing about what stands there now.
  useEffect(() => setWrong([]), [form]);
  const told = wish ?? planned ?? "";
  const [starting, setStarting] = useState(false);
  const [more, setMore] = useState(false);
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
      // Auto is the default. One that was chosen before stays, while it can work.
      const able = all.filter(canWork);
      const known = (provider: string) => provider === AUTO || able.some((s) => s.provider === provider);
      setForm((old) =>
        old
          ? { ...old, workers: old.workers.map((w) => (known(w.provider) ? w : { ...w, provider: AUTO })) }
          : {
              ...plan(planning ? "Plan the work" : `Work on ${projectName}`, AUTO),
              ...(planning && { atOnce: "1" }),
            },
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
  const auto = autoModels(able);
  const picked = (s: ConnectionSetup) =>
    form?.workers.some((w) => w.provider === s.provider || (w.provider === AUTO && auto.some((a) => a.setup === s)));
  const used = able.filter(picked);
  /** What "Auto" may use, for the user to read before they allow it. */
  const autoList = [...new Set(auto.map((a) => a.setup))]
    .map((setup) => {
      const models = auto.filter((a) => a.setup === setup && a.model).map((a) => a.model);
      return models.length ? `${setup.title} (${models.join(", ")})` : setup.title;
    })
    .join(", ");
  const keys = used.filter((s) => paidOf(s) === "key");

  const start = async () => {
    if (!form || starting) return;
    const made = toRun(form, able);
    setFailed(undefined);
    if ("problems" in made) {
      if (made.folded) setMore(true);
      return setWrong(made.problems);
    }
    setWrong([]);
    setStarting(true);
    const problem = await onStart(made.run, told.trim());
    setStarting(false);
    if (problem) setFailed(problem);
    else {
      if (planning) setWish(undefined);
      onClose();
    }
  };

  const addAgent = form && !planning && (
    <Button
      size="sm"
      variant="outline"
      className="justify-self-start"
      onClick={() => {
        const key = Math.max(0, ...form.workers.map((w) => w.key)) + 1;
        change({ workers: [...form.workers, { key, work: "all", provider: AUTO, model: "", most: "" }] });
      }}
    >
      Add an agent
    </Button>
  );

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-2xl" initialFocus={title}>
        <DialogHeader>
          <DialogTitle ref={title} tabIndex={-1} className="pr-8 outline-none!">
            {planning ? "Plan the work" : "Start work"}
          </DialogTitle>
          <DialogDescription>
            {planning
              ? "One agent reads the brief and the requirements, and proposes tasks. It changes nothing, and no task is added before you say which ones you want."
              : "Agents do the tasks of this project, each in a copy of its own. Finished work comes into the project once its conditions are met."}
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
            {planning && (
              <>
                {bare && (
                  <p className="rounded-lg bg-status-warn-soft px-3 py-2 text-status-warn">
                    The brief is empty and there are no requirements, so an agent can only guess. Write in the tab Brief
                    what the product must be.
                  </p>
                )}
                <Field label="What it should think of (optional)">
                  {(id) => <Textarea id={id} value={told} onChange={(e) => setWish(e.target.value)} />}
                </Field>
              </>
            )}
            <fieldset className="grid gap-3">
              <legend className="mb-1 font-medium">Who works</legend>
              {form.workers.map((w, at) => {
                const setup = able.find((s) => s.provider === w.provider);
                const paid = setup && paidOf(setup);
                return (
                  <fieldset key={w.key} className="grid gap-2 rounded-lg border p-3">
                    <legend className="sr-only">Agent {at + 1}</legend>
                    <div className="grid gap-2 sm:grid-cols-2">
                      <Field label="Agent">
                        {(id) => (
                          <Choose
                            id={id}
                            className={select}
                            value={w.provider}
                            onChange={(e) => worker(w.key, { provider: e.target.value })}
                          >
                            <option value={AUTO}>Auto</option>
                            {able.map((s) => (
                              <option key={s.provider} value={s.provider}>
                                {s.title}
                                {s.state === "not_checked" && " (not checked yet)"}
                                {s.state === "limited" && " (at its limit)"}
                              </option>
                            ))}
                          </Choose>
                        )}
                      </Field>
                      {!planning && (
                        <Field label="Work">
                          {(id) => (
                            <Choose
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
                            </Choose>
                          )}
                        </Field>
                      )}
                    </div>
                    {w.provider === AUTO && (
                      <p className="text-muted-foreground">
                        {auto.length === 0
                          ? "Auto finds no agent that may work. Allow one in Settings, under AI connections."
                          : `openform picks for each task from ${autoList}. ${
                              auto.every((a) => paidOf(a.setup) === "plan")
                                ? "All paid by your plans."
                                : "Every prompt with a key costs money."
                            } ${[...new Set(auto.map((a) => a.setup.facts.at_start))].join(" ")}`}
                      </p>
                    )}
                    {setup && (
                      <p className="text-muted-foreground">
                        {paid === "plan"
                          ? "Paid by your plan. "
                          : paid === "key"
                            ? setup.facts.asks_who_pays
                              ? "Paid with your key: every prompt costs money. "
                              : "openform cannot tell how its models are paid for, so it counts every prompt as paid. "
                            : "You have not chosen yet how it is paid for. "}
                        {w.model.trim() === ""
                          ? `No model is named, so it uses the one that is set up in ${setup.title}. `
                          : `It uses the model ${w.model.trim()}. `}
                        {setup.facts.at_start}
                      </p>
                    )}
                    {(paid === "key" || (w.provider === AUTO && auto.some((a) => paidOf(a.setup) === "key"))) &&
                      !form.withoutCap && (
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
              {able.length > 1 && addAgent}
              {form.workers.length > 1 && (
                <p className="text-muted-foreground">
                  Agents for the same work take over from each other in this order, when one reaches its limit.
                </p>
              )}
            </fieldset>
            {keys.length > 0 && (
              <fieldset className="grid gap-2">
                <legend className="mb-1 font-medium">Money</legend>
                {!form.withoutCap && (
                  <div className="sm:max-w-52">
                    <Field label={`For the whole run (${form.currency || "currency"})`}>
                      {(id) => (
                        <Input
                          id={id}
                          inputMode="decimal"
                          value={form.money}
                          onChange={(e) => change({ money: e.target.value })}
                        />
                      )}
                    </Field>
                  </div>
                )}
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
              </fieldset>
            )}
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <Button size="sm" variant="outline" aria-expanded={more} onClick={() => setMore(!more)}>
                  {more ? "Fewer choices" : "More choices"}
                </Button>
                <span className="text-muted-foreground">{limitsText(form, planning)}</span>
              </div>
              <div hidden={!more}>
                <div className="mt-2 grid gap-2 sm:grid-cols-3">
                  {!planning && <Text label="Name" value={form.name} onChange={(name) => change({ name })} />}
                  {form.workers.map((w, at) =>
                    w.provider === AUTO ? null : (
                      <Text
                        key={w.key}
                        label={form.workers.length > 1 ? `Model of agent ${at + 1} (optional)` : "Model (optional)"}
                        value={w.model}
                        onChange={(model) => worker(w.key, { model })}
                      />
                    ),
                  )}
                  {!planning && (
                    <Text label="Agents at once" number value={form.atOnce} onChange={(atOnce) => change({ atOnce })} />
                  )}
                  <Text
                    label="Minutes (none if empty)"
                    number
                    value={form.minutes}
                    onChange={(minutes) => change({ minutes })}
                  />
                  <Text
                    label="Prompts (none if empty)"
                    number
                    value={form.prompts}
                    onChange={(prompts) => change({ prompts })}
                  />
                  {keys.length > 0 && !form.withoutCap && (
                    <Text
                      label="Currency"
                      value={form.currency}
                      onChange={(typed) => change({ currency: typed.toUpperCase().slice(0, 3) })}
                    />
                  )}
                </div>
                {able.length === 1 && <div className="mt-2">{addAgent}</div>}
              </div>
            </div>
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
            {starting ? "Starting…" : planning ? "Start planning" : "Start"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
