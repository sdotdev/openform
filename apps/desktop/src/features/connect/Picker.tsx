// The AI programs to start with, as one list that stays its size however many there
// are: a search, what openform knows first, and the public list of ACP agents after.

import type { ConnectionSetup } from "@openform/contracts";
import { Button, Input } from "@openform/ui";
import { Check, Plus } from "@openform/ui/icons";
import { type ReactNode, useState } from "react";
import { ByPath, Described, from, useAddAgent } from "../../connections/AddAgent";
import { Logo } from "../../connections/Logo";
import { localModels, partsOf } from "../../connections/local";
import type { ConnectionsStore } from "../../connections/store";
import { accounts, states } from "../../connections/words";
import { Problem } from "../../Problem";
import { visible } from "../../sessions/visible";

const row =
  "h-auto w-full shrink-0 justify-between gap-3 rounded-lg px-3 py-2 text-left font-normal aria-pressed:bg-muted";

export function Picker({
  store,
  programs,
  chosen,
  onPick,
  children,
}: {
  store: ConnectionsStore | undefined;
  programs: ConnectionSetup[];
  /** A program, or a model on this computer. See `connections/local`. */
  chosen: string | undefined;
  onPick: (choice: string) => void;
  /** What can be done with the chosen one. Not shown while another is being read about. */
  children: ReactNode;
}) {
  const [search, setSearch] = useState("");
  /** The form for a program of the user's own is shown. */
  const [own, setOwn] = useState(false);
  // The programs there were before one was added: the other one is the new one, whatever it is called.
  const [before, setBefore] = useState<string[]>();
  const agents = useAddAgent(store, () => {
    setBefore(programs.map((c) => c.provider));
    setOwn(false);
  });
  // Picked once the list has it.
  const fresh = before && programs.find((c) => !before.includes(c.provider));
  if (fresh) {
    setBefore(undefined);
    onPick(fresh.provider);
  }
  const wanted = search.trim().toLowerCase();
  const known = programs.filter((c) => c.title.toLowerCase().includes(wanted));
  const more = (agents.list?.agents ?? []).filter(
    (a) => !a.added && from(a) && `${a.name} ${a.publishers}`.toLowerCase().includes(wanted),
  );
  const local = localModels(programs).filter((m) =>
    `${m.title} ${m.through} local on this computer`.toLowerCase().includes(wanted),
  );
  const askedLocal = /local|ollama|lm ?studio/.test(wanted);
  // Asked for by the user, so that the first start reaches out to nobody by itself.
  const open = () => {
    if (!agents.list && !agents.doing) void agents.fetchList(false);
  };
  const of = programs.find((c) => c.provider === partsOf(chosen ?? "")[0]);
  if (agents.read)
    return (
      <div className="max-h-72 overflow-y-auto text-sm">
        <Described
          key={agents.read.told.fingerprint}
          agent={agents.read.told}
          busy={agents.doing !== ""}
          onAdd={() => void agents.add()}
          onLeave={agents.leave}
        />
        <Problem error={agents.problem} />
        {agents.read.told.cannot_add && (
          <Button
            variant="link"
            onClick={() => {
              agents.leave();
              setOwn(true);
            }}
          >
            Add it by its path instead
          </Button>
        )}
      </div>
    );
  if (own)
    return (
      <div className="max-h-72 overflow-y-auto rounded-2xl bg-card p-3 text-sm">
        <ByPath busy={agents.doing !== ""} name={search.trim()} onRead={(a) => void agents.describe(a)} />
        <Problem error={agents.problem} />
        <Button variant="link" onClick={() => setOwn(false)}>
          Back to the list
        </Button>
      </div>
    );
  return (
    <>
      <div className="grid gap-1 rounded-2xl bg-card p-2">
        <Input
          type="search"
          aria-label="Search AI programs"
          placeholder="Search AI programs"
          value={search}
          onChange={(e) => {
            setSearch(e.target.value);
            open();
          }}
        />
        {/* Shorter while there is a download to say yes to, so that both fit. */}
        <fieldset
          className={`flex min-w-0 ${of?.gets.includes(of.provider) ? "h-32" : "h-52"} flex-col gap-0.5 overflow-y-auto`}
        >
          <legend className="sr-only">AI program</legend>
          {local.map((m) => (
            <Button
              key={m.value}
              variant="ghost"
              aria-pressed={m.value === chosen}
              className={row}
              onClick={() => onPick(m.value)}
            >
              <span className="min-w-0 truncate font-medium">{m.title}</span>
              <span className="flex min-w-0 items-center gap-2 text-xs text-muted-foreground">
                <span className="truncate">On this computer, through {m.through}</span>
                <Check aria-hidden className={m.value === chosen ? "text-primary-ink" : "invisible"} />
              </span>
            </Button>
          ))}
          {known.map((c) => (
            <Button
              key={c.provider}
              variant="ghost"
              aria-pressed={c.provider === chosen}
              className={row}
              onClick={() => onPick(c.provider)}
            >
              <span className="flex max-w-[60%] shrink-0 items-center gap-2">
                <Logo of={c.provider} />
                <span className="truncate font-medium">{c.title}</span>
              </span>
              <span className="flex min-w-0 items-center gap-2 text-xs text-muted-foreground">
                <span className="truncate">
                  {states[c.state][1]}
                  {c.check && ` · ${accounts[c.check.account]}`}
                </span>
                <Check aria-hidden className={c.provider === chosen ? "text-primary-ink" : "invisible"} />
              </span>
            </Button>
          ))}
          {more.map((a) => (
            <Button
              key={a.id}
              variant="ghost"
              className={row}
              disabled={agents.doing !== ""}
              onClick={() => {
                const one = from(a);
                if (one) void agents.describe(one);
              }}
            >
              <span className="min-w-0 truncate font-medium">{visible(a.name)}</span>
              <span className="flex min-w-0 items-center gap-2 text-xs text-muted-foreground">
                <span className="truncate">
                  {a.ways.every((w) => w === "archive")
                    ? "Install it yourself first"
                    : visible(a.publishers.join(", "))}
                </span>
                <Plus aria-hidden />
              </span>
            </Button>
          ))}
          {!agents.list && (
            <Button variant="ghost" className={`${row} justify-center`} disabled={agents.doing !== ""} onClick={open}>
              {agents.doing || "Show all AI programs"}
            </Button>
          )}
          {agents.list && !known.length && !more.length && !local.length && (
            <p className="px-3 py-2 text-sm text-muted-foreground">No AI program has these words.</p>
          )}
          {askedLocal && !local.length && (
            <div className="px-3 py-2 text-sm text-muted-foreground">
              <p>
                openform found no model on this computer. Start Ollama or LM Studio with a model that can use tools.
              </p>
              <Button variant="link" className="h-auto p-0" onClick={() => void store?.read()}>
                Look again
              </Button>
            </div>
          )}
        </fieldset>
        <Button variant="ghost" className={`${row} border-t`} onClick={() => setOwn(true)}>
          <span className="min-w-0 truncate font-medium">Add your own program</span>
          <Plus aria-hidden className="text-muted-foreground" />
        </Button>
        <Problem error={agents.problem} />
      </div>
      {children}
    </>
  );
}
