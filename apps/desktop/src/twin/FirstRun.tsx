// The way from a new design to its first run: one press when all is there, and
// otherwise one list of what is missing, which the user can hand to the chat.
import type { Simulation } from "@openform/contracts";
import { firstRun, type Missing, withNewest } from "@openform/twin";
import { Button } from "@openform/ui";
import { type ReactNode, useEffect, useEffectEvent, useMemo, useState, useSyncExternalStore } from "react";
import { useProject } from "../context";
import { PutInChat } from "../sessions/PutInChat";
import { visible } from "../sessions/visible";
import { askToRun, onAskedToRun, runAsked } from "./asked";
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

export function FirstRun({ twin, children }: { twin: TwinStore; children: ReactNode }) {
  const { opened } = useProject();
  const { write, writing, problem, now, writable } = useWrite(twin);
  const plan = useMemo(() => firstRun(opened.project), [opened.project]);
  const wanted = useSyncExternalStore(onAskedToRun, runAsked);
  // "Run it in 3D" in the chat was the press for this.
  const go = useEffectEvent(() => {
    if (!wanted) return;
    askToRun(false);
    if (!plan.ready || !writable) return;
    void write(() => {
      const at = firstRun(now());
      return at.ready ? at.simulation : undefined;
    }, true);
  });
  useEffect(() => {
    if (wanted) go();
  }, [wanted]);
  // With no parts there is nothing to list or to ask for: the product is still to be said.
  // The firmware stands open only while the run waits for something. It stays one
  // element, so that a build and what came of it are not lost when that changes.
  const [wasMissing] = useState(!plan.ready);
  const rest = (
    <details open={wasMissing || undefined} className="mt-3">
      <summary className="cursor-pointer font-medium">Build the firmware</summary>
      <div className="pt-2">{children}</div>
    </details>
  );
  const set = () => {
    const at = firstRun(now());
    return at.ready ? at.simulation : undefined;
  };
  // One shape for both states: the firmware keeps its place, so React keeps what a build said.
  return (
    <>
      {plan.ready ? (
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
      ) : (
        <StillMissing missing={plan.missing} empty={opened.project.parts.length === 0} />
      )}
      {rest}
    </>
  );
}

function StillMissing({ missing, empty }: { missing: Missing[]; empty: boolean }) {
  return (
    <section aria-labelledby="first-run" className="grid content-start justify-items-start gap-2">
      <h2 id="first-run" className="font-medium">
        This design cannot run yet
      </h2>
      <ol className="grid list-decimal gap-1 pl-5">
        {missing.map(({ text, todo }) => (
          <li key={text}>
            {plain(text)}{" "}
            <span className="text-muted-foreground">
              {empty ? "Say in the chat what you want to make." : plain(todo)}
            </span>
          </li>
        ))}
      </ol>
      {!empty && <PutInChat label={(agent) => `Ask ${agent} for this`} text={() => request(missing)} />}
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
