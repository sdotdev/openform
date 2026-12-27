import type { AgentId, PartId } from "@openform/contracts";
import { AgentCharacter } from "./AgentCharacter";
import { activityOf, type Crew, list, nameOf } from "./crew";
import type { Names } from "./grow";
import { StatusMark } from "./StatusMark";
import { disciplineLabel } from "./shapes";

/** In the time zone of this computer. */
const clock = new Intl.DateTimeFormat("en-GB", {
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
});

/** An agent can change hundreds of files, so only the newest are named. */
const few = (names: Names) =>
  names.size > 6 ? `${names.newest(5).join(", ")} and ${names.size - 5} more` : list(names.newest(6));

/** One agent up close. Every line comes from a recorded event. */
export function AgentDetails({
  crew,
  agentId,
  partName,
}: {
  crew: Crew;
  agentId?: AgentId | undefined;
  partName?(id: PartId): string;
}) {
  const a = agentId ? crew.agents.get(agentId) : undefined;
  if (!a) return <p className="crew crew-details crew-none">Choose an agent to see what it is doing.</p>;
  const log = crew.log
    .filter((line) => line.agentId === a.id)
    .slice(-8)
    .reverse();
  const rows: [string, string | undefined][] = [
    ["Task", a.task?.title],
    ["Now", activityOf(crew, a)],
    ["Why", a.questions[0]?.reason ?? a.task?.reason],
    ["Pointing at", a.pointingAt && (partName?.(a.pointingAt) ?? a.pointingAt)],
    ["Files changed", a.files.size ? few(a.files) : undefined],
    ["Published", a.artifacts.size ? few(a.artifacts) : undefined],
    ["Reports to", a.reportsTo && nameOf(crew, a.reportsTo)],
    ["Usage", "Not reported"],
  ];
  return (
    <section className="crew crew-details" aria-label={`${a.name} details`}>
      <header>
        <AgentCharacter discipline={a.discipline} tier={a.tier} status={a.status} size={84} />
        <div>
          <h2>{a.name}</h2>
          <p>
            {a.provider}
            {a.model && ` · ${a.model}`}
          </p>
          <p>{a.tier === "helper" ? `${disciplineLabel[a.discipline]} helper` : disciplineLabel[a.discipline]}</p>
        </div>
      </header>
      <StatusMark status={a.status} />
      <dl>
        {rows.map(
          ([k, v]) =>
            v && (
              <div key={k}>
                <dt>{k}</dt>
                <dd>{v}</dd>
              </div>
            ),
        )}
      </dl>
      <h3>Recent events</h3>
      <ol>
        {log.map((line) => (
          <li key={line.id}>
            <time dateTime={line.at}>{clock.format(new Date(line.at))}</time>
            <span>{line.text}</span>
          </li>
        ))}
        {!log.length && <li className="crew-none">Nothing yet</li>}
      </ol>
    </section>
  );
}
