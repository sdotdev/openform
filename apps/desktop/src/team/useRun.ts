import type { Command, CommandError, ProjectId, RunNow } from "@openform/contracts";
import { useCallback, useEffect, useRef, useState } from "react";
import type { Ask } from "../session";

/** Events come many at a time, and each could change what the run has used. */
const LOOK_AFTER_MS = 1500;

export interface RunHeld {
  /** Undefined until the core has answered, and null when no run goes on. */
  run: RunNow | null | undefined;
  /** False when this core cannot run agents at all. */
  can: boolean;
  problem: CommandError | undefined;
  /** What was asked for and is not answered yet. */
  asking: boolean;
  /** Gives back what went wrong. */
  act(command: Command): Promise<CommandError | undefined>;
}

/** The run of one project. No event tells of a pause or of what was used, so it asks again after `seen` changes. */
export function useRun(ask: Ask, project_id: ProjectId, seen: number | string): RunHeld {
  const [held, setHeld] = useState<Pick<RunHeld, "run" | "can" | "problem">>({
    run: undefined,
    can: true,
    problem: undefined,
  });
  const [asking, setAsking] = useState(false);
  /** Counts the questions, so that an answer that was overtaken is left out. */
  const last = useRef(0);
  const send = useCallback(
    async (command: Command) => {
      last.current += 1;
      const mine = last.current;
      const reply = await ask(command);
      const error = reply.result === "failed" ? reply.error : undefined;
      if (mine !== last.current) return error;
      if (reply.result === "done" && reply.answer.answer === "run")
        setHeld({ run: reply.answer.value ?? null, can: true, problem: undefined });
      else if (command.command === "read_run")
        setHeld((old) => ({ run: old.run, can: error?.code !== "not_supported", problem: error }));
      return error;
    },
    [ask],
  );
  const read = useCallback(() => send({ command: "read_run", args: { project_id } }), [send, project_id]);
  useEffect(() => {
    void read();
    return () => {
      last.current += 1;
    };
  }, [read]);
  // The last look stands until the timer ends, however many events come.
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const before = useRef(seen);
  /** What the user asked for and the core has not answered. */
  const pending = useRef(0);
  const missed = useRef(false);
  useEffect(() => {
    if (before.current === seen) return;
    before.current = seen;
    timer.current ??= setTimeout(() => {
      timer.current = undefined;
      // It could be answered before that is carried out, and would then hide its answer.
      if (pending.current) missed.current = true;
      else void read();
    }, LOOK_AFTER_MS);
  }, [seen, read]);
  useEffect(
    () => () => {
      clearTimeout(timer.current);
      timer.current = undefined;
    },
    [],
  );

  const act = async (command: Command) => {
    setAsking(true);
    pending.current += 1;
    const problem = await send(command);
    pending.current -= 1;
    setAsking(false);
    // It ended or changed in the meantime, so what is on screen is old.
    if (problem || missed.current) void read();
    missed.current = false;
    return problem;
  };
  return { ...held, asking, act };
}
