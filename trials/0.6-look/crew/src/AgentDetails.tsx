import { AgentCharacter } from "./AgentCharacter.tsx";
import { activityOf, describe, list, type Crew } from "./events.ts";
import { disciplineLabel } from "./shapes.ts";
import { StatusMark } from "./StatusMark.tsx";

const clock = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", second: "2-digit", timeZone: "UTC" });

/** One agent up close. Every line comes from a recorded event. */
export function AgentDetails({ crew, agentId, partName }: { crew: Crew; agentId?: string; partName?(id: string): string }) {
  const nameOf = (id: string) => crew.agents.get(id)?.name ?? id;
  const a = agentId ? crew.agents.get(agentId) : undefined;
  if (!a) return <p className="crew crew-details crew-none">Choose an agent to see what it is doing.</p>;
  const log = crew.log.filter((e) => e.agent_id === a.id && e.kind !== "agent.joined").slice(-8).reverse();
  const rows: [string, string | undefined][] = [
    ["Task", a.task?.title],
    ["Now", activityOf(a, nameOf)],
    ["Why", a.approval?.reason],
    ["Pointing at", a.pointingAt && (partName?.(a.pointingAt) ?? a.pointingAt)],
    ["Files changed", a.files.length ? list(a.files) : undefined],
    ["Published", a.artifacts.length ? list(a.artifacts) : undefined],
    ["Reports to", a.reportsTo && nameOf(a.reportsTo)],
    ["Usage", "Not reported"],
  ];
  return (
    <section className="crew crew-details" aria-label={`${a.name} details`}>
      <header>
        <AgentCharacter discipline={a.discipline} tier={a.tier} status={a.status} size={84} />
        <div>
          <h2>{a.name}</h2>
          <p>{a.provider}{a.model && ` · ${a.model}`}</p>
          <p>{a.tier === "helper" ? `${disciplineLabel[a.discipline]} helper` : disciplineLabel[a.discipline]}</p>
        </div>
      </header>
      <StatusMark status={a.status} />
      <dl>
        {rows.map(([k, v]) => v && <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}
      </dl>
      <h3>Recent events</h3>
      <ol>
        {log.map((e) => (
          <li key={e.event_id}><time dateTime={e.timestamp}>{clock.format(new Date(e.timestamp))}</time><span>{describe(e, nameOf)}</span></li>
        ))}
        {!log.length && <li className="crew-none">Nothing yet</li>}
      </ol>
    </section>
  );
}
