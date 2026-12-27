import type { AgentId, ArtifactRef, Cost, PartId, Tokens } from "@openform/contracts";
import { AgentCharacter } from "./AgentCharacter";
import { type ArtifactName, activityOf, artifactWords, type Crew, lineText, list, nameOf } from "./crew";
import type { Grow } from "./grow";
import { StatusMark } from "./StatusMark";
import { disciplineLabel } from "./shapes";

/** In the time zone of this computer. */
const clock = new Intl.DateTimeFormat("en-GB", {
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
});

/** An agent can change hundreds of files, so only the newest are named. */
const few = <V,>(names: Grow<string, V>, words: (key: string) => string = (key) => key) =>
  names.size > 6
    ? `${names.newest(5).map(words).join(", ")} and ${names.size - 5} more`
    : list(names.newest(6).map(words));

const amount = new Intl.NumberFormat("en-GB", { minimumFractionDigits: 2, maximumFractionDigits: 6 });
const count = new Intl.NumberFormat("en-GB");
/** What the provider said, and never a guess. Unknown is not nothing. */
function usageWords({ cost, tokens }: { cost: Cost; tokens: Tokens }): string {
  const paid =
    cost.state === "known"
      ? `${amount.format(cost.money.millionths / 1e6)} ${cost.money.currency}`
      : cost.state === "included"
        ? "Included in the plan"
        : `Cost unknown: ${cost.reason}`;
  const used = [
    tokens.input !== undefined && `${count.format(tokens.input)} tokens in`,
    tokens.output !== undefined && `${count.format(tokens.output)} tokens out`,
  ].filter((words) => words !== false);
  return [paid, ...used].join(", ");
}

/** One agent up close. Every line comes from a recorded event. */
export function AgentDetails({
  crew,
  agentId,
  partName,
  artifactName,
}: {
  crew: Crew;
  agentId?: AgentId | undefined;
  partName?(id: PartId): string;
  artifactName?: ArtifactName | undefined;
}) {
  const a = agentId ? crew.agents.get(agentId) : undefined;
  if (!a) return <p className="crew crew-details crew-none">Choose an agent to see what it is doing.</p>;
  const log = crew.log
    .filter((line) => line.agentId === a.id)
    .slice(-8)
    .reverse();
  // The narrow list leaves these two out, so they must be whole here.
  const from = a.task && (a.task.from.who === "user" ? "you" : nameOf(crew, a.task.from.agent_id));
  const sent = crew.handoffs
    .filter((h) => h.from === a.id)
    .map((h) => `${artifactWords(h.artifact, artifactName)} to ${nameOf(crew, h.to)}`);
  const rows: [string, string | undefined][] = [
    ["Task", a.task?.title],
    ["From", from],
    ["Now", activityOf(crew, a)],
    ["Why", a.questions[0]?.reason ?? a.task?.reason],
    ["Pointing at", a.pointingAt && (partName?.(a.pointingAt) ?? a.pointingAt)],
    ["Files changed", a.files.size ? few(a.files) : undefined],
    [
      "Published",
      a.artifacts.size
        ? few(a.artifacts, (key) => artifactWords(a.artifacts.get(key) as ArtifactRef, artifactName))
        : undefined,
    ],
    ["Handed over", sent.length ? list(sent) : undefined],
    ["Reports to", a.reportsTo && nameOf(crew, a.reportsTo)],
    ["Usage", a.usage ? usageWords(a.usage) : "Not reported"],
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
            <span>{lineText(line, artifactName)}</span>
          </li>
        ))}
        {!log.length && <li className="crew-none">Nothing yet</li>}
      </ol>
    </section>
  );
}
