// The way from a new design to its first run: one press when all is there, and
// otherwise one list of what is missing, which the user can hand to the chat.
import type { Simulation } from "@openform/contracts";
import { firstRun, type Missing, withNewest } from "@openform/twin";
import { Button } from "@openform/ui";
import { useContext, useMemo, useState } from "react";
import { useProject } from "../context";
import { focusWhenDrawn } from "../features/shell/views";
import { SessionsContext, useSessions } from "../sessions/context";
import type { SessionStore } from "../sessions/store";
import { visible } from "../sessions/visible";
import { providerName } from "../sessions/words";
import type { TwinStore } from "./store";

/** Names of parts can come from anywhere, and these words go to an agent. So hidden letters are seen, and no name makes a line of its own. */
const plain = (text: string) => visible(text).replace(/\s+/g, " ");

/** Writes a run into the project. Gives back what went wrong, or undefined. */
function useWrite(twin: TwinStore) {
  const { session, opened } = useProject();
  const [writing, setWriting] = useState(false);
  const [problem, setProblem] = useState<string>();
  const write = async (made: () => Simulation | undefined, start: boolean) => {
    const value = made();
    if (!value || writing) return;
    setWriting(true);
    setProblem(undefined);
    const failed = await session.write([{ record: "simulation", value }]);
    setWriting(false);
    if (failed) return setProblem(`${failed.message} ${failed.next_step}`);
    const now = session.getState().opened?.project;
    if (!now) return;
    // The panels hand the project over only once they are drawn again.
    twin.use(now);
    twin.choose(value.id);
    if (start) await twin.start();
  };
  /** The project as it is at the press, not as it was drawn. */
  const now = () => session.getState().opened?.project ?? opened.project;
  return { write, writing, problem, now, writable: opened.access.mode === "read_write" };
}

const Wrong = ({ text }: { text: string | undefined }) =>
  text ? (
    <p role="alert" className="rounded-md border-2 border-status-clash p-2">
      {text}
    </p>
  ) : null;

export function FirstRun({ twin }: { twin: TwinStore }) {
  const { opened } = useProject();
  const { write, writing, problem, now, writable } = useWrite(twin);
  const plan = useMemo(() => firstRun(opened.project), [opened.project]);
  if (!plan.ready) return <StillMissing missing={plan.missing} />;
  const set = () => {
    const at = firstRun(now());
    return at.ready ? at.simulation : undefined;
  };
  return (
    <section aria-labelledby="first-run" className="grid content-start justify-items-start gap-2">
      <h2 id="first-run" className="font-medium">
        This design can run
      </h2>
      <ul className="list-disc pl-5">
        {plan.does.map((text) => (
          <li key={text}>{plain(text)}</li>
        ))}
      </ul>
      {plan.without.map((text) => (
        <p key={text} className="text-muted-foreground">
          {plain(text)}
        </p>
      ))}
      <Button disabled={writing || !writable} onClick={() => void write(set, true)}>
        Set up the run and start it
      </Button>
      <p className="text-muted-foreground">
        {writable
          ? "It is a simulation, and no real board is used. The run is saved in the project."
          : "This project is open for reading only, so no run can be added to it."}
      </p>
      <Wrong text={problem} />
    </section>
  );
}

function StillMissing({ missing }: { missing: Missing[] }) {
  const sessions = useContext(SessionsContext);
  return (
    <section aria-labelledby="first-run" className="grid content-start justify-items-start gap-2">
      <h2 id="first-run" className="font-medium">
        This design cannot run yet
      </h2>
      <ol className="grid list-decimal gap-1 pl-5">
        {missing.map(({ text, todo }) => (
          <li key={text}>
            {plain(text)} <span className="text-muted-foreground">{plain(todo)}</span>
          </li>
        ))}
      </ol>
      {sessions && <AskForIt store={sessions} missing={missing} />}
    </section>
  );
}

/** What the user sends to the chat. They read it first, and can change it. */
export const request = (missing: Missing[]) =>
  [
    "I want to run this design in openform's simulation. This is still missing:",
    ...missing.map(({ text, todo }, n) => `${n + 1}. ${plain(text)} ${plain(todo)}`),
    "Please do what you can of this in the project, and tell me what is left for me.",
  ].join("\n");

function AskForIt({ store, missing }: { store: SessionStore; missing: Missing[] }) {
  const { drafts } = useSessions(store);
  const session = store.current();
  if (!session) return <p className="text-muted-foreground">An agent can help with this. Start one in the chat.</p>;
  const ask = () => {
    const text = request(missing);
    const typed = drafts[session.id] ?? "";
    // What the user was writing stays, and a second press adds nothing.
    if (!typed.includes(text)) store.type(typed.trim() ? `${typed}\n\n${text}` : text);
    focusWhenDrawn("prompt");
  };
  return (
    <>
      <Button variant="outline" onClick={ask}>
        Ask {providerName(session.provider) || "the agent"} for this
      </Button>
      <p className="text-muted-foreground">It puts the request in the chat. You read it and send it.</p>
    </>
  );
}

/** A run keeps the firmware that it was made with, so a newer build is offered. */
export function NewerFirmware({ twin, simulation }: { twin: TwinStore; simulation: Simulation }) {
  const { opened } = useProject();
  const { write, writing, problem, now, writable } = useWrite(twin);
  const next = useMemo(() => withNewest(opened.project, simulation), [opened.project, simulation]);
  if (!next) return problem ? <Wrong text={problem} /> : null;
  const names = next.boards.flatMap(({ firmware }, n) => {
    const old = simulation.boards[n]?.firmware.version;
    if (old === firmware.version) return [];
    const name = opened.project.artifacts.find((a) => a.id === firmware.artifact_id)?.name ?? firmware.artifact_id;
    return [`This run uses version ${old} of "${name}", and version ${firmware.version} is there.`];
  });
  const newest = () => {
    const project = now();
    const mine = project.simulations.find((s) => s.id === simulation.id);
    return mine && withNewest(project, mine);
  };
  return (
    <div className="grid justify-items-start gap-1">
      <p className="text-status-warn">{plain(names.join(" "))}</p>
      <Button size="sm" variant="outline" disabled={writing || !writable} onClick={() => void write(newest, false)}>
        Use the newest version
      </Button>
      <Wrong text={problem} />
    </div>
  );
}
