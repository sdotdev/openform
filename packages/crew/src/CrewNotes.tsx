import type { Source, TurnOutcome } from "@openform/contracts";
import {
  CloudDownload,
  Copy,
  FileQuestion,
  FlaskConical,
  History,
  OctagonPause,
  TriangleAlert,
  Unlink,
} from "@openform/ui/icons";
import { type Crew, knownSource } from "./crew";
import type { CrewFeedState } from "./feed";

const words: Record<Exclude<Source, "live">, [text: string, Icon: typeof History]> = {
  replay: ["Replay of recorded events", History],
  sample: ["Sample data, no agents are running", FlaskConical],
  test: ["Test data, no agents are running", FlaskConical],
  other: ["Not known to be live", FileQuestion],
};

const ends: Partial<Record<TurnOutcome | "interrupted", string>> = {
  interrupted: "This run was interrupted.",
  stopped: "You stopped this run.",
  failed: "This run failed.",
};

export interface CrewNotesProps {
  crew: Crew;
  /** From `CrewFeedState`. Leave them out for a crew that no feed keeps up to date. */
  catchingUp?: CrewFeedState["catchingUp"];
  problem?: CrewFeedState["problem"];
  noticed?: CrewFeedState["noticed"];
  onRetry?(): void;
}

/**
 * Says when the crew on screen is not live, not complete, or not fully
 * understood. Put it beside every view of the crew. It is empty when there is
 * nothing to warn about.
 */
export function CrewNotes({ crew, catchingUp, problem, noticed, onRetry }: CrewNotesProps) {
  // Only the exact word "live" may go without a note.
  const note = crew.source && crew.source !== "live" ? words[knownSource(crew.source) as "other"] : undefined;
  const Icon = note?.[1];
  const ended = crew.runEnded && ends[crew.runEnded.outcome];
  return (
    <div className="crew crew-notes">
      {note && Icon && (
        <span className="crew-source" data-kind="source">
          <Icon size={14} aria-hidden />
          {note[0]}
        </span>
      )}
      {ended && (
        <span className="crew-source" data-kind="ended">
          <OctagonPause size={14} aria-hidden />
          <span>
            {ended} {crew.runEnded?.message}
          </span>
        </span>
      )}
      <span role="status">
        {catchingUp && !problem && (
          <span className="crew-source" data-kind="behind">
            <CloudDownload size={14} aria-hidden />
            Catching up. What you see may be out of date.
          </span>
        )}
      </span>
      {problem && (
        <span className="crew-source" data-kind="behind" role="alert">
          <TriangleAlert size={14} aria-hidden />
          <span>
            This may be out of date. {problem.message} {problem.next_step}
          </span>
          {onRetry && (
            <button type="button" onClick={onRetry}>
              Try again
            </button>
          )}
        </span>
      )}
      {noticed && noticed.repeated > 0 && (
        <span className="crew-source" data-kind="repeated">
          <Copy size={14} aria-hidden />
          {noticed.repeated === 1 ? "1 event is" : `${noticed.repeated} events are`} in the history twice, and counted
          once
        </span>
      )}
      {noticed && noticed.reused > 0 && (
        <span className="crew-source" data-kind="reused">
          <History size={14} aria-hidden />
          The history was changed while it was open, so openform read it again
        </span>
      )}
      {crew.unreadable > 0 && (
        <span className="crew-source" data-kind="unreadable">
          <FileQuestion size={14} aria-hidden />
          {crew.unreadable === 1 ? "1 event" : `${crew.unreadable} events`} this version of openform cannot read
        </span>
      )}
      {crew.unmatched > 0 && (
        <span className="crew-source" data-kind="unmatched">
          <Unlink size={14} aria-hidden />
          {crew.unmatched === 1 ? "1 event" : `${crew.unmatched} events`} could not be matched to an agent
        </span>
      )}
    </div>
  );
}
