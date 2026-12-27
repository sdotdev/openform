import type { AgentId } from "@openform/contracts";
import { useMemo } from "react";
import { type ArtifactName, type Crew, clock, LOG_LIMIT, lineText, nameOf } from "./crew";

/**
 * What happened, newest first, for the whole crew or one agent. Every line is
 * one recorded event.
 */
export function CrewTimeline({
  crew,
  agentId,
  onAgent,
  artifactName,
}: {
  crew: Crew;
  /** Shows only this agent's events. */
  agentId?: AgentId | undefined;
  /** Called with nothing for the whole crew. */
  onAgent(id: AgentId | undefined): void;
  artifactName?: ArtifactName | undefined;
}) {
  const only = agentId && crew.agents.has(agentId) ? agentId : undefined;
  // Most events add no line, and then the list does not have to be made again.
  // biome-ignore lint/correctness/useExhaustiveDependencies: an agent never changes its discipline without a line of its own.
  const lines = useMemo(
    () =>
      crew.log
        .filter((line) => !only || line.agentId === only)
        .reverse()
        .map((line) => (
          <li key={line.id} data-discipline={line.agentId && crew.agents.get(line.agentId)?.discipline}>
            <time dateTime={line.at}>{clock.format(new Date(line.at))}</time>
            <span>{lineText(line, artifactName)}</span>
          </li>
        )),
    [crew.log, only, artifactName],
  );
  return (
    <section className="crew crew-timeline" aria-label="Timeline">
      <div>
        <span aria-hidden>Show </span>
        <select
          aria-label="Show the events of"
          value={only ?? ""}
          onChange={(e) => onAgent(e.currentTarget.value || undefined)}
        >
          <option value="">Everyone</option>
          {[...crew.agents.keys()].map((id) => (
            <option key={id} value={id}>
              {nameOf(crew, id)}
            </option>
          ))}
        </select>
      </div>
      {/* biome-ignore lint/a11y/noNoninteractiveTabindex: it scrolls, so the keyboard must reach it. */}
      <ol className="crew-lines" tabIndex={0} aria-label="Events, newest first">
        {lines}
        {!lines.length && <li className="crew-none">Nothing yet</li>}
      </ol>
      {crew.log.length >= LOG_LIMIT && (
        <p className="crew-none">Only the last {LOG_LIMIT} are listed. openform keeps all of them.</p>
      )}
    </section>
  );
}

/**
 * Reads out the few events a person would want to be told of: questions,
 * handovers, test results and trouble. Put it once beside the views. It says
 * nothing about what happened before the crew was opened.
 */
export function CrewNews({ crew, artifactName }: { crew: Crew; artifactName?: ArtifactName | undefined }) {
  const line = crew.log.findLast((l) => l.news);
  return (
    <p className="crew crew-sr" role="status">
      {line && line.sequence > crew.history ? lineText(line, artifactName) : ""}
    </p>
  );
}
