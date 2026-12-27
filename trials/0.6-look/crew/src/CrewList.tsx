import { AgentCharacter } from "./AgentCharacter.tsx";
import { activityOf, latestHandoffs, type Agent, type Crew } from "./events.ts";
import { StatusMark } from "./StatusMark.tsx";

/** Lead first, then each discipline with its helpers underneath. */
export function inOrder(crew: Crew): { agent: Agent; depth: number }[] {
  const all = [...crew.agents.values()];
  const out: { agent: Agent; depth: number }[] = [];
  const seen = new Set<string>();
  const visit = (agent: Agent, depth: number) => {
    if (seen.has(agent.id)) return;
    seen.add(agent.id);
    out.push({ agent, depth });
    all.filter((a) => a.reportsTo === agent.id).forEach((a) => visit(a, depth + 1));
  };
  all.filter((a) => !a.reportsTo || !crew.agents.has(a.reportsTo)).forEach((a) => visit(a, 0));
  all.forEach((a) => visit(a, 0));
  return out;
}

/** Everything the map shows, as a table. */
export function CrewList({ crew, selectedId, onSelect }: { crew: Crew; selectedId?: string; onSelect(id: string): void }) {
  const nameOf = (id: string) => crew.agents.get(id)?.name ?? id;
  return (
    <div className="crew crew-list" tabIndex={0} role="region" aria-label="Agent list">
      <table>
        <thead>
          <tr><th scope="col">Agent</th><th scope="col">Status</th><th scope="col">Doing now</th><th scope="col">Task</th><th scope="col">Handed over</th></tr>
        </thead>
        <tbody>
          {inOrder(crew).map(({ agent: a, depth }) => {
            const sent = latestHandoffs(crew).filter((h) => h.from === a.id);
            const said = crew.message?.agentId === a.id ? crew.message : undefined;
            return (
              <tr key={a.id} data-row={a.id} data-selected={a.id === selectedId}>
                <th scope="row">
                  <button type="button" aria-pressed={a.id === selectedId} onClick={() => onSelect(a.id)} style={{ paddingInlineStart: 8 + depth * 26 }}>
                    <AgentCharacter discipline={a.discipline} tier={a.tier} status={a.status} size={a.tier === "helper" ? 28 : 36} />
                    <span className="crew-list-name">
                      <span>{a.name}</span>
                      <small>{a.model ?? a.provider}{a.reportsTo && <span className="crew-sr">, reports to {nameOf(a.reportsTo)}</span>}</small>
                    </span>
                  </button>
                </th>
                <td><StatusMark status={a.status} /></td>
                <td>{activityOf(a, nameOf)}{said && <small>Says{said.to && ` to ${nameOf(said.to)}`}: <q>{said.text}</q></small>}</td>
                <td>{a.task ? <>{a.task.title}<small>From {a.task.from === "you" ? "you" : nameOf(a.task.from)}</small></> : <span className="crew-none">None</span>}</td>
                <td>{sent.length ? <ul>{sent.map((h) => <li key={h.id}>{h.artifact} to {nameOf(h.to)}</li>)}</ul> : <span className="crew-none">None</span>}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
