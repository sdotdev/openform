import type { AgentId } from "@openform/contracts";
import { Choose } from "@openform/ui/components/choose";
import type { Draw } from "@openform/ui/components/step";
import { useMemo } from "react";
import { TimedLine } from "./CrewLine";
import { type ArtifactName, type Crew, LOG_LIMIT, lineText, nameOf } from "./crew";

/**
 * What happened, newest first, for the whole crew or one agent. Every line is
 * from a recorded event, and an action has one line from its start to its end.
 */
export function CrewTimeline({
  crew,
  agentId,
  onAgent,
  artifactName,
  draw,
}: {
  crew: Crew;
  /** How Markdown is drawn. Without it, words are shown as they were written. */
  draw?: Draw | undefined;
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
            <TimedLine line={line} artifactName={artifactName} draw={draw} />
          </li>
        )),
    [crew.log, only, artifactName, draw],
  );
  return (
    <section className="crew crew-timeline" aria-label="Timeline">
      <div>
        <span aria-hidden>Show </span>
        <Choose
          aria-label="Show the events of"
          value={only ?? ""}
          onChange={(e) => onAgent(e.target.value || undefined)}
        >
          <option value="">Everyone</option>
          {[...crew.agents.keys()].map((id) => (
            <option key={id} value={id}>
              {nameOf(crew, id)}
            </option>
          ))}
        </Choose>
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
