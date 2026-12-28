import type { AgentId, Asker } from "@openform/contracts";
import { useRef, useState } from "react";
import { AgentCharacter } from "./AgentCharacter";
import { type Agent, type ArtifactName, activityOf, artifactWords, type Crew, nameOf, oneLine } from "./crew";
import { StatusMark } from "./StatusMark";

/** Lead first, then each discipline with its helpers underneath. */
export function inOrder(crew: Crew): { agent: Agent; depth: number }[] {
  const all = [...crew.agents.values()];
  const out: { agent: Agent; depth: number }[] = [];
  const seen = new Set<string>();
  const visit = (agent: Agent, depth: number) => {
    if (seen.has(agent.id)) return;
    seen.add(agent.id);
    out.push({ agent, depth });
    for (const a of all) if (a.reportsTo === agent.id) visit(a, depth + 1);
  };
  for (const a of all) if (!a.reportsTo || !crew.agents.has(a.reportsTo)) visit(a, 0);
  // Two agents that report to each other would otherwise be left out.
  for (const a of all) visit(a, 0);
  return out;
}

type Row = { agent: Agent; depth: number };

/** As `inOrder`, with those who wait for the user moved to the top. */
export function waitingFirst(crew: Crew): Row[] {
  const all = inOrder(crew);
  return [...all.filter((r) => r.agent.status === "waiting"), ...all.filter((r) => r.agent.status !== "waiting")];
}

/**
 * How far each row is set in. A row is set in only under its own lead. One that
 * stands elsewhere is not, and `apart` says so, so that its lead can be named.
 */
export function indented(rows: Row[]): (Row & { apart: boolean })[] {
  // The rows that the next one may be set in under: a lead, and theirs above it.
  const above: { id: string; depth: number }[] = [];
  return rows.map(({ agent }) => {
    while (above.length && above.at(-1)?.id !== agent.reportsTo) above.pop();
    const lead = above.at(-1);
    const depth = lead ? lead.depth + 1 : 0;
    above.push({ id: agent.id, depth });
    return { agent, depth, apart: !lead && agent.reportsTo !== undefined };
  });
}

/** Everything the map shows, as a table. */
export function CrewList({
  crew,
  selectedId,
  onSelect,
  artifactName,
}: {
  crew: Crew;
  selectedId?: AgentId | undefined;
  onSelect(id: string): void;
  artifactName?: ArtifactName | undefined;
}) {
  const name = (id: AgentId) => nameOf(crew, id);
  // The order stays put while the pointer or the focus is in the list, so that
  // no row moves from under a click.
  const [pointed, setPointed] = useState(false);
  const [focused, setFocused] = useState(false);
  const held = useRef<string[]>([]);
  const fresh = waitingFirst(crew);
  if (!pointed && !focused) held.current = [];
  // Whoever joins while the order is held goes to the end, and keeps that place.
  for (const { agent } of fresh) if (!held.current.includes(agent.id)) held.current.push(agent.id);
  const place = (r: Row) => held.current.indexOf(r.agent.id);
  const rows = indented([...fresh].sort((a, b) => place(a) - place(b)));
  const waiting = fresh.filter((r) => r.agent.status === "waiting").length;
  const who = (asker: Asker) => (asker.who === "user" ? "you" : name(asker.agent_id));
  return (
    <section
      className="crew crew-list"
      // biome-ignore lint/a11y/noNoninteractiveTabindex: it scrolls, so the keyboard must reach it.
      tabIndex={0}
      aria-label="Agent list"
      onPointerEnter={() => setPointed(true)}
      onPointerLeave={() => setPointed(false)}
      onFocus={() => setFocused(true)}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) setFocused(false);
      }}
    >
      {/* Its line is always kept, so that the rows below never move. */}
      <p className="crew-waiting" role="status">
        {waiting > 0 && `${waiting} ${waiting === 1 ? "waits" : "wait"} for you`}
      </p>
      <table>
        <thead>
          <tr>
            <th scope="col">Agent</th>
            <th scope="col">Status</th>
            <th scope="col">Doing now</th>
            <th scope="col">Task</th>
            <th scope="col">Handed over</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(({ agent: a, depth, apart }) => {
            const sent = crew.handoffs.filter((h) => h.from === a.id);
            const said = crew.message?.agentId === a.id ? crew.message : undefined;
            return (
              <tr key={a.id} data-row={a.id} data-selected={a.id === selectedId}>
                <th scope="row">
                  <button
                    type="button"
                    aria-pressed={a.id === selectedId}
                    onClick={() => onSelect(a.id)}
                    style={{ paddingInlineStart: 8 + depth * 26 }}
                  >
                    <AgentCharacter
                      discipline={a.discipline}
                      tier={a.tier}
                      status={a.status}
                      size={a.tier === "helper" ? 28 : 36}
                    />
                    <span className="crew-list-name">
                      <span>{a.name}</span>
                      <small>
                        {a.model ?? a.provider}
                        {!apart && a.reportsTo && <span className="crew-sr">, reports to {name(a.reportsTo)}</span>}
                      </small>
                      {apart && a.reportsTo && <em className="crew-list-lead">reports to {name(a.reportsTo)}</em>}
                    </span>
                  </button>
                </th>
                <td>
                  <StatusMark status={a.status} />
                </td>
                <td>
                  {activityOf(crew, a)}
                  {said && oneLine(said.text) && (
                    <small>
                      Says{said.to && ` to ${who(said.to)}`}: <q>{oneLine(said.text)}</q>
                    </small>
                  )}
                </td>
                <td>
                  {a.task ? (
                    <>
                      {a.task.title}
                      <small>From {who(a.task.from)}</small>
                    </>
                  ) : (
                    <span className="crew-none">None</span>
                  )}
                </td>
                <td>
                  {sent.length ? (
                    <ul>
                      {sent.map((h) => (
                        <li key={h.id}>
                          {artifactWords(h.artifact, artifactName)} to {name(h.to)}
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <span className="crew-none">None</span>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </section>
  );
}
