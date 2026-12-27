import type { AgentId, Asker } from "@openform/contracts";
import { AgentCharacter } from "./AgentCharacter";
import { type Agent, type ArtifactName, activityOf, artifactWords, type Crew, nameOf } from "./crew";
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

/** As `inOrder`, with those who wait for the user moved to the top. */
export function waitingFirst(crew: Crew): { agent: Agent; depth: number }[] {
  const all = inOrder(crew);
  const waiting = all.filter((r) => r.agent.status === "waiting").map((r) => ({ agent: r.agent, depth: 0 }));
  return [...waiting, ...all.filter((r) => r.agent.status !== "waiting")];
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
  const who = (asker: Asker) => (asker.who === "user" ? "you" : name(asker.agent_id));
  return (
    // biome-ignore lint/a11y/noNoninteractiveTabindex: it scrolls, so the keyboard must reach it.
    <section className="crew crew-list" tabIndex={0} aria-label="Agent list">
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
          {waitingFirst(crew).map(({ agent: a, depth }) => {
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
                        {a.reportsTo && <span className="crew-sr">, reports to {name(a.reportsTo)}</span>}
                      </small>
                    </span>
                  </button>
                </th>
                <td>
                  <StatusMark status={a.status} />
                </td>
                <td>
                  {activityOf(crew, a)}
                  {said && (
                    <small>
                      Says{said.to && ` to ${who(said.to)}`}: <q>{said.text}</q>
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
