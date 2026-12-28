import type { FirmwareBuild, Project, Simulation } from "@openform/contracts";
import { firstRun, withNewest } from "@openform/twin";
import { Button } from "@openform/ui";
import { useEffect, useEffectEvent, useState } from "react";
import { useProject } from "../context";
import { link as engines } from "../engines/manager";
import { useEngines } from "../engines/use";
import { send } from "../transport";

/** `waiting` is for the compiler, after a press that found none. */
type State = { busy?: boolean; waiting?: boolean; built?: FirmwareBuild; problem?: string };

const count = (n: number) => n.toLocaleString("en");

/** Where to press to run what was just built. */
function nextStep(project: Project, simulation: Simulation | undefined) {
  if (simulation) {
    return withNewest(project, simulation)
      ? "To run it, press “Use the newest version” above, and then Start."
      : "The run above uses it.";
  }
  return firstRun(project).ready
    ? "To run it, press “Set up the run and start it” above."
    : "The list above says what is still missing before it can run.";
}

/** Builds the sketch in the project's `firmware` folder, and says what came of it. */
export function Firmware({ simulation }: { simulation?: Simulation }) {
  const { opened } = useProject();
  const [state, setState] = useState<State>({});
  const { built } = state;

  const compiler = useEngines().list.find((e) => e.id === "arduino-uno")?.state;

  /** `again` is the build that openform starts by itself, which waits no second time. */
  async function build(again = false) {
    setState({ busy: true });
    try {
      const reply = await send({ command: "build_firmware", args: { project_id: opened.project.manifest.id } });
      if (reply.result === "failed") {
        // Without the compiler the engines now want it, and openform asks once.
        engines.look();
        const waiting = !again && reply.error.code === "not_found";
        const then = waiting ? " openform builds as soon as it is there." : "";
        setState({ waiting, problem: `${reply.error.message} ${reply.error.next_step}${then}` });
      } else if (reply.answer.answer === "built") {
        setState({ built: reply.answer.value });
      }
    } catch (error) {
      setState({ problem: error instanceof Error ? error.message : String(error) });
    }
  }

  // The press said what the user wants, so they need not press again.
  const goOn = useEffectEvent(() => void build(true));
  useEffect(() => {
    if (state.waiting && compiler === "installed") goOn();
  }, [state.waiting, compiler]);

  return (
    <section aria-labelledby="firmware" className="grid justify-items-start gap-2">
      <h2 id="firmware" className="font-medium">
        Firmware
      </h2>
      <p className="text-muted-foreground">Built for an Arduino Uno from the files in the project's firmware folder.</p>
      <Button
        variant="outline"
        onClick={() => void build()}
        disabled={state.busy || opened.access.mode !== "read_write"}
      >
        {state.busy ? "Building…" : "Build firmware"}
      </Button>
      {state.problem && (
        <p role="alert" className="rounded-md border-2 border-status-clash p-2">
          {state.problem}
        </p>
      )}
      <div role="status">
        {built?.saved && (
          <p>
            Built and saved as version {built.saved.result.version}: {count(built.flash_bytes)} of 32,256 bytes of
            program, {count(built.ram_bytes)} of 2,048 bytes of memory. {nextStep(opened.project, simulation)}
          </p>
        )}
        {built && !built.saved && <p>The sketch did not build, so nothing was saved.</p>}
      </div>
      {built && built.mistakes.length > 0 && (
        <ul className="grid gap-2">
          {built.mistakes.map((m) => (
            <li key={`${m.file}:${m.line}:${m.column}:${m.text}`} className="border-l-2 border-status-clash pl-3">
              {m.file && (
                <span className="block text-xs text-muted-foreground">
                  {m.file}
                  {m.line !== undefined && `, line ${m.line}`}
                </span>
              )}
              <span className="whitespace-pre-wrap">{m.text}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
