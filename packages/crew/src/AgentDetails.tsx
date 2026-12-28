import type {
  AgentId,
  ArtifactRef,
  CommandError,
  Cost,
  FileChange,
  PartId,
  SessionId,
  Tokens,
} from "@openform/contracts";
import type { Draw } from "@openform/ui/components/step";
import { type ReactNode, useMemo, useState } from "react";
import { AgentCharacter } from "./AgentCharacter";
import { TimedLine } from "./CrewLine";
import {
  type Agent,
  type ArtifactName,
  activityOf,
  artifactWords,
  type Crew,
  list,
  nameOf,
  openSessions,
  type PartOfFile,
  partAt,
  type Spent,
  statusLabel,
  waitingOn,
  waitingWords,
} from "./crew";
import type { Grow } from "./grow";
import { StatusMark } from "./StatusMark";
import { disciplineLabel } from "./shapes";

/** An agent can publish many results, so only the newest are named. */
const few = <V,>(names: Grow<string, V>, words: (key: string) => string) =>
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

const tries = (n: number) => (n === 1 ? "1 attempt" : `${n} attempts`);
/** Every part of the sum is named, so an unknown cost can never pass for nothing. */
function spentWords({ known, included, unknown }: Spent): string | undefined {
  const parts = Object.entries(known).map(([currency, sum]) => `${amount.format(sum / 1e6)} ${currency}`);
  if (included) parts.push(`${tries(included)} included in a plan`);
  if (unknown) parts.push(`${tries(unknown)} at a cost nobody reported`);
  return parts.length ? list(parts) : undefined;
}

const answers = { allowed: "allowed it", refused: "refused it", withdrawn: "" };

export interface AgentDetailsProps {
  crew: Crew;
  agentId?: AgentId | undefined;
  partName?(id: PartId): string;
  /** How Markdown is drawn in the recent events. */
  draw?: Draw | undefined;
  artifactName?: ArtifactName | undefined;
  /** From `partOfFileIn`. Without it, only events that name a part say where the agent is. */
  partOfFile?: PartOfFile | undefined;
  /** Sends Stop for each session, and gives back what went wrong. Without it, there is no Stop button. */
  onStop?(sessions: readonly SessionId[]): Promise<CommandError | undefined>;
  /** `readChange` of the feed. Without it, changed files are only named. */
  readChange?(sequence: number, path: string): Promise<FileChange | CommandError>;
}

/** One agent up close: its task, changes, approvals and cost. Every line comes from a recorded event. */
export function AgentDetails(props: AgentDetailsProps) {
  const a = props.agentId ? props.crew.agents.get(props.agentId) : undefined;
  if (!a) return <p className="crew crew-details crew-none">Choose an agent to see what it is doing.</p>;
  // A new agent starts with everything closed, and with no answer to an earlier Stop.
  return <Details key={a.id} a={a} {...props} />;
}

function Details({
  a,
  crew,
  partName,
  artifactName,
  partOfFile,
  onStop,
  readChange,
  draw,
}: AgentDetailsProps & { a: Agent }) {
  const log = crew.log
    .filter((line) => line.agentId === a.id)
    .slice(-8)
    .reverse();
  const part = partAt(a, partOfFile);
  const waiting = waitingOn(crew, a);
  const from = a.task?.from;
  const helpers = [...crew.agents.values()].filter((b) => b.reportsTo === a.id);
  const sent = crew.handoffs
    .filter((h) => h.from === a.id)
    .map((h) => `${artifactWords(h.artifact, artifactName)} to ${nameOf(crew, h.to)}`);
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
      {/* A replay, a sample or a run that is over has nothing to stop. */}
      {onStop && crew.source === "live" && !crew.runEnded && <Stop a={a} onStop={onStop} />}
      <Rows
        rows={[
          ["Now", activityOf(crew, a)],
          ["Waiting for", waiting && waitingWords(crew, waiting)],
          ["Why", a.questions[0]?.reason ?? a.task?.reason],
          ["At", part && (partName?.(part) ?? part)],
          ["Reports to", a.reportsTo && nameOf(crew, a.reportsTo)],
          ["Helpers", helpers.length ? list(helpers.map((h) => `${h.name} (${statusLabel[h.status]})`)) : undefined],
        ]}
      />
      <Part title={a.discipline === "chat" ? "Asked last" : "Task"} open>
        {a.task ? (
          <Rows
            rows={[
              ["Title", a.task.title],
              ["From", from && (from.who === "user" ? "you" : nameOf(crew, from.agent_id))],
            ]}
          />
        ) : (
          <p className="crew-none">{a.discipline === "chat" ? "Nothing yet" : "No task yet"}</p>
        )}
      </Part>
      <Part title="Changes" note={a.files.size ? count.format(a.files.size) : "None"}>
        <Rows
          rows={[
            [
              "Published",
              a.artifacts.size
                ? few(a.artifacts, (key) => artifactWords(a.artifacts.get(key) as ArtifactRef, artifactName))
                : undefined,
            ],
            ["Handed over", sent.length ? list(sent) : undefined],
          ]}
        />
        <Changes a={a} readChange={readChange} />
      </Part>
      <Part title="Approvals" note={a.questions.length ? `${a.questions.length} for you` : undefined}>
        <ul>
          {a.questions.map((q) => (
            <li key={q.id}>
              {q.title} <b>Waiting for you</b>
            </li>
          ))}
          {a.answered.toReversed().map((q) => (
            <li key={q.id}>
              {q.title}{" "}
              <span className="crew-none">
                {q.outcome === "withdrawn"
                  ? "No longer needed"
                  : `${q.byYou ? "You" : "openform"} ${answers[q.outcome]}`}
              </span>
            </li>
          ))}
          {!a.questions.length && !a.answered.length && <li className="crew-none">It has asked for nothing</li>}
        </ul>
      </Part>
      <Part title="Cost">
        <Rows
          rows={[
            [
              a.discipline === "chat" ? "This chat" : a.task && !a.task.over ? "This attempt" : "Last attempt",
              a.discipline === "chat"
                ? "openform does not record what a chat costs"
                : a.usage
                  ? usageWords(a.usage)
                  : a.task && !a.task.over
                    ? "Unknown until the attempt ends"
                    : "Not reported",
            ],
            ["This run", spentWords(a.spent)],
          ]}
        />
      </Part>
      <h3>Recent events</h3>
      <ol className="crew-lines">
        {log.map((line) => (
          <li key={line.id}>
            <TimedLine line={line} artifactName={artifactName} draw={draw} />
          </li>
        ))}
        {!log.length && <li className="crew-none">Nothing yet</li>}
      </ol>
    </section>
  );
}

function Rows({ rows }: { rows: readonly (readonly [string, string | undefined])[] }) {
  if (rows.every(([, v]) => !v)) return null;
  return (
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
  );
}

function Part({
  title,
  note,
  open,
  children,
}: {
  title: string;
  note?: string | undefined;
  open?: boolean;
  children: ReactNode;
}) {
  return (
    <details open={open}>
      <summary>
        {title} {note && <span className="crew-none">{note}</span>}
      </summary>
      {children}
    </details>
  );
}

/**
 * It says "Stopping" until an event says that the turn has ended, because only
 * then has the program really stopped. The button never goes away while the run
 * goes on, so the keyboard does not lose its place.
 */
function Stop({ a, onStop }: { a: Agent; onStop: NonNullable<AgentDetailsProps["onStop"]> }) {
  const [asked, setAsked] = useState<readonly string[]>([]);
  const [error, setError] = useState<CommandError>();
  const sessions = openSessions(a);
  const stopping = asked.some((turn) => a.turns?.includes(turn));
  const press = async () => {
    if (stopping || !sessions.length) return;
    const turns = a.turns ?? [];
    setAsked(turns);
    setError(undefined);
    const problem = await onStop(sessions);
    if (!problem) return;
    setAsked([]);
    setError(problem);
  };
  return (
    <div className="crew-stop">
      <button type="button" aria-disabled={stopping || !sessions.length} onClick={() => void press()}>
        {stopping ? "Stopping" : "Stop"} {a.name}
      </button>
      <span role="status">
        {stopping ? "Asked it to stop. It has not ended yet." : !sessions.length ? "Nothing is running." : ""}
      </span>
      {error && (
        <p role="alert">
          {error.message} {error.next_step}
        </p>
      )}
    </div>
  );
}

const FILES = 50;
function Changes({ a, readChange }: { a: Agent; readChange: AgentDetailsProps["readChange"] }) {
  // `files` keeps the order in which they first changed, and here the last change counts.
  const newest = useMemo(() => {
    const last = (path: string) => a.changes.get(path) as number;
    return a.files
      .newest(a.files.size)
      .sort((x, y) => last(y) - last(x))
      .slice(0, FILES);
  }, [a.files, a.changes]);
  if (!a.files.size) return <p className="crew-none">No changed files were reported</p>;
  return (
    <>
      <ul>
        {newest.map((path) => {
          const sequence = a.changes.get(path) as number;
          return (
            <li key={path}>
              {/* A newer change to the same file is read again. */}
              {readChange ? <Change key={sequence} path={path} read={() => readChange(sequence, path)} /> : path}
            </li>
          );
        })}
      </ul>
      {a.files.size > FILES && (
        <p className="crew-none">And {count.format(a.files.size - FILES)} more, changed earlier</p>
      )}
    </>
  );
}

function Change({ path, read }: { path: string; read(): Promise<FileChange | CommandError> }) {
  const [found, setFound] = useState<FileChange | CommandError>();
  return (
    <details
      onToggle={(e) => {
        if (e.currentTarget.open && (!found || "code" in found)) void read().then(setFound);
      }}
    >
      <summary>{path}</summary>
      {!found ? (
        <p className="crew-none">Reading</p>
      ) : "code" in found ? (
        <p role="alert">
          {found.message} {found.next_step}
        </p>
      ) : found.diff ? (
        // biome-ignore lint/a11y/noNoninteractiveTabindex: it scrolls, so the keyboard must reach it.
        <pre tabIndex={0}>{found.diff}</pre>
      ) : (
        <p className="crew-none">
          {found.left_out_bytes
            ? `This change was too large to keep (${count.format(found.left_out_bytes)} bytes). Open the file to see it.`
            : "The agent did not say what changed in it."}
        </p>
      )}
    </details>
  );
}
