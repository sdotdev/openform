// Adds an AI program that openform does not know: from the public list, or by its
// path. Reading about one and adding it are two steps, and only the second is a yes.

import type { AgentFrom, AgentList, Command, CommandError, DescribedAgent, ListedAgent } from "@openform/contracts";
import { Button, Input, Textarea } from "@openform/ui";
import { useEffect, useRef, useState } from "react";
import { Problem } from "../Problem";
import { visible } from "../sessions/visible";
import type { ConnectionsStore } from "./store";
import { when } from "./words";

/** What openform can start comes before what it can only describe. */
export const from = (agent: ListedAgent): AgentFrom | undefined => {
  const way = agent.ways.find((w) => w !== "archive") ?? agent.ways[0];
  return way && { from: "list", id: agent.id, way };
};

/** All that the yes is for. */
export function Described({
  agent,
  busy,
  onAdd,
  onLeave,
}: {
  agent: DescribedAgent;
  busy: boolean;
  onAdd: () => void;
  onLeave: () => void;
}) {
  const leave = useRef<HTMLButtonElement>(null);
  // Without scrolling: what the yes is for starts at the top.
  useEffect(() => leave.current?.focus({ preventScroll: true }), []);
  const settings = Object.entries(agent.settings).map(([name, value]) => `${name}=${value}`);
  const rows: [string, string | undefined][] = [
    ["Version", agent.version],
    ["Publisher", agent.publishers.join(", ")],
    ["Licence", agent.licence],
    ["Download", agent.download],
    ["Starts with", agent.command.join("\n")],
    ["Settings", settings.join("\n")],
    ["SHA-256", agent.sha256],
  ];
  return (
    <section aria-label={`About ${visible(agent.name)}`} className="grid gap-2 rounded-lg border p-3">
      <h4 className="break-words font-medium">{visible(agent.name)}</h4>
      <ul className="grid list-disc gap-1 pl-5 text-status-warn">
        {agent.warnings.map((words) => (
          <li key={words} className="break-words">
            {visible(words)}
          </li>
        ))}
      </ul>
      {agent.changes.length > 0 && (
        <div>
          <p className="font-medium">What is different from the one that you added</p>
          <ul className="list-disc pl-5">
            {agent.changes.map((words) => (
              <li key={words} className="break-all">
                {visible(words)}
              </li>
            ))}
          </ul>
        </div>
      )}
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
        {rows.map(
          ([name, value]) =>
            value && (
              <div key={name} className="contents">
                <dt className="text-muted-foreground">{name}</dt>
                <dd className="break-all whitespace-pre-wrap">{visible(value)}</dd>
              </div>
            ),
        )}
      </dl>
      {agent.cannot_add && <p className="break-words">{visible(agent.cannot_add)}</p>}
      <div className="flex flex-wrap gap-2">
        <Button ref={leave} variant="outline" size="sm" onClick={onLeave}>
          Do not add it
        </Button>
        {!agent.cannot_add && (
          <Button variant="outline" size="sm" disabled={busy} onClick={onAdd}>
            Add {visible(agent.name)}
          </Button>
        )}
      </div>
    </section>
  );
}

export function ByPath({
  busy,
  name,
  onRead,
}: {
  busy: boolean;
  /** What the user already typed to look for it. */
  name?: string;
  onRead: (agent: AgentFrom) => void;
}) {
  return (
    <form
      aria-label="A program on this computer"
      className="grid gap-1.5"
      onSubmit={(e) => {
        e.preventDefault();
        const given = new FormData(e.currentTarget);
        const text = (name: string) => String(given.get(name) ?? "");
        const args = text("args")
          .split(/\r?\n/)
          .filter((line) => line !== "");
        // Windows copies a path with quotes around it.
        const path = text("path")
          .trim()
          .replace(/^"(.*)"$/, "$1");
        onRead({ from: "program", name: text("name").trim(), path, args });
      }}
    >
      <p className="font-medium">A program on this computer</p>
      <label htmlFor="agent-name">Its name</label>
      <Input id="agent-name" name="name" required autoComplete="off" defaultValue={name} />
      <label htmlFor="agent-path">The whole path of its program</label>
      <Input id="agent-path" name="path" required autoComplete="off" spellCheck={false} />
      <label htmlFor="agent-args">What follows it, one on each line</label>
      <Textarea id="agent-args" name="args" rows={2} spellCheck={false} aria-describedby="agent-args-note" />
      <p id="agent-args-note" className="text-muted-foreground">
        Its maker says what makes it speak ACP, often “acp” or “--acp”. Never put a key or a password here: openform
        shows and keeps these words as they are.
      </p>
      <Button type="submit" variant="outline" size="sm" className="justify-self-start" disabled={busy}>
        Read about it
      </Button>
    </form>
  );
}

/** By their ids in the public list. These stand at its top. */
const WELL_KNOWN = [
  "cursor",
  "github-copilot-cli",
  "qwen-code",
  "goose",
  "cline",
  "factory-droid",
  "kiro",
  "kimi-code",
  "mistral-vibe",
  "auggie",
  "amp-acp",
  "pi-acp",
];

function List({
  list,
  busy,
  onRead,
  onRefresh,
}: {
  list: AgentList;
  busy: boolean;
  onRead: (agent: AgentFrom) => void;
  onRefresh: () => void;
}) {
  const [search, setSearch] = useState("");
  const wanted = search.trim().toLowerCase();
  const rank = (id: string) => (WELL_KNOWN.indexOf(id) + 1 || WELL_KNOWN.length + 1) - 1;
  const found = list.agents
    .filter((a) => `${a.name} ${a.about} ${a.publishers}`.toLowerCase().includes(wanted))
    .sort((a, b) => rank(a.id) - rank(b.id));
  return (
    <div className="grid gap-1.5">
      <p className="break-words text-muted-foreground">
        From {visible(list.source)}
        {list.fetched && `, fetched ${when(list.fetched)}`}. Its publishers wrote it, and openform has checked none of
        them.
      </p>
      <div className="flex gap-2">
        <Input
          type="search"
          aria-label="Search the list"
          placeholder="Search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <Button variant="outline" size="sm" disabled={busy} onClick={onRefresh}>
          Refresh
        </Button>
      </div>
      <ul aria-label="Public list" className="grid max-h-72 gap-2 overflow-y-auto">
        {found.map((agent) => {
          const one = from(agent);
          return (
            <li key={agent.id} className="grid gap-1 border-b pb-2">
              <span className="break-words">
                {visible(agent.name)}{" "}
                <span className="text-muted-foreground">
                  {[agent.version, agent.publishers.join(", "), agent.licence || "no licence named"]
                    .filter(Boolean)
                    .map(visible)
                    .join(", ")}
                </span>
              </span>
              <span className="break-words text-muted-foreground">{visible(agent.about)}</span>
              {one ? (
                <Button
                  variant="outline"
                  size="sm"
                  className="justify-self-start"
                  disabled={busy}
                  aria-label={`Read about ${visible(agent.name)}`}
                  onClick={() => onRead(one)}
                >
                  {agent.added ? "Added. Read about it again" : "Read about it"}
                </Button>
              ) : (
                <span className="text-muted-foreground">It does not come for this computer.</span>
              )}
            </li>
          );
        })}
        {!found.length && <li>Nothing in the list has these words.</li>}
      </ul>
      {list.left_out.length > 0 && (
        <details>
          <summary className="cursor-pointer text-muted-foreground">
            {list.left_out.length} left out, because openform cannot use them
          </summary>
          <ul className="list-disc pl-5">
            {list.left_out.map((words) => (
              <li key={words} className="break-words">
                {visible(words)}
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}

/** Fetching the list, reading about one agent and adding it, for wherever that is offered. */
export function useAddAgent(store: ConnectionsStore | undefined, onAdded?: () => void) {
  const [list, setList] = useState<AgentList>();
  const [read, setRead] = useState<{ agent: AgentFrom; told: DescribedAgent }>();
  const [doing, setDoing] = useState("");
  const [done, setDone] = useState("");
  const [problem, setProblem] = useState<CommandError>();
  const begun = useRef<HTMLElement | null>(null);

  const send = async (words: string, command: Command) => {
    setDoing(words);
    setDone("");
    setProblem(undefined);
    if (!store) return undefined;
    const reply = await store.send(command);
    setDoing("");
    if (reply.result === "done") return reply.answer;
    setProblem(reply.error);
    return undefined;
  };
  const fetchList = async (refresh: boolean) => {
    const answer = await send("Fetching the list…", { command: "read_agent_list", args: { refresh } });
    if (answer?.answer !== "agent_list") return;
    // It is fetched when there is none yet. Else the user sees how old it is.
    if (!answer.value.fetched && !refresh) return fetchList(true);
    setList(answer.value);
  };
  const describe = async (agent: AgentFrom) => {
    begun.current = document.activeElement as HTMLElement | null;
    const answer = await send("Reading…", { command: "describe_agent", args: { agent } });
    if (answer?.answer === "agent") setRead({ agent, told: answer.value });
  };
  const leave = () => {
    setProblem(undefined);
    setRead(undefined);
    requestAnimationFrame(() => begun.current?.focus());
  };
  const add = async () => {
    if (!read || !store) return;
    const { fingerprint, name } = read.told;
    const args = { agent: read.agent, fingerprint, keys: [] };
    const answer = await send("Adding…", { command: "add_agent", args });
    if (!answer) return;
    await store.read();
    leave();
    setDone(`${visible(name)} is added, and stands in the list above. Press Check there to see whether it works.`);
    onAdded?.();
    if (list) {
      const again = await store.send({ command: "read_agent_list", args: { refresh: false } });
      if (again.result === "done" && again.answer.answer === "agent_list") setList(again.answer.value);
    }
  };
  return { list, read, doing, done, problem, fetchList, describe, leave, add };
}

export function AddAgent({ store }: { store: ConnectionsStore }) {
  const { list, read, doing, done, problem, fetchList, describe, leave, add } = useAddAgent(store);
  const busy = doing !== "";
  return (
    <details className="mt-3 rounded-2xl bg-card px-5 py-4">
      <summary className="cursor-pointer font-medium">Add another AI: Cursor, Copilot, Qwen and more</summary>
      <div className="mt-2 grid gap-3">
        <p className="text-muted-foreground">
          openform can drive any AI program that speaks ACP. It promises less for one that it does not know, and tells
          you what before you add it.
        </p>
        {read && (
          <Described
            key={read.told.fingerprint}
            agent={read.told}
            busy={busy}
            onAdd={() => void add()}
            onLeave={leave}
          />
        )}
        {/* Hidden and not gone, so that what was typed and searched stays. */}
        <div hidden={read !== undefined} className={read ? undefined : "grid gap-3"}>
          {list ? (
            <List
              list={list}
              busy={busy}
              onRead={(agent) => void describe(agent)}
              onRefresh={() => void fetchList(true)}
            />
          ) : (
            <Button
              variant="outline"
              size="sm"
              className="justify-self-start"
              disabled={busy}
              onClick={() => void fetchList(false)}
            >
              Open the public list
            </Button>
          )}
          <ByPath busy={busy} onRead={(agent) => void describe(agent)} />
        </div>
        <Problem error={problem} />
        <p role="status" aria-label="Adding a program" className="empty:hidden">
          {doing || done}
        </p>
      </div>
    </details>
  );
}
