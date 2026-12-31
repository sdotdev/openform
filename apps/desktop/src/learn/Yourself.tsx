// "Do it yourself": a goal for the user, and an honest answer to each try. It
// never names the change that would do it. "Show me a fix" is always there.
import type { InstanceId, Project } from "@openform/contracts";
import type { Clash } from "@openform/twin";
import { Button } from "@openform/ui";
import { Check as CheckIcon, CircleHelp as CircleHelpIcon, X as XIcon } from "@openform/ui/icons";
import { type ReactNode, useContext, useEffect, useRef } from "react";
import { filesOf, isCode } from "../cad/files";
import { useFixes } from "../clash/use-fixes";
import { ViewsContext } from "../features/shell/views";
import { made, type TwinState, type TwinStore } from "../twin/store";
import { goalOf } from "./check";
import { answer, useYourself } from "./step";

const list = new Intl.ListFormat("en", { type: "disjunction" });

/** The key beside "Find a fix". */
export function StartYourself({
  twin,
  project,
  clash,
  names,
}: {
  twin: TwinStore;
  project: Project;
  clash: Clash;
  names: string;
}) {
  const [step, set] = useYourself(twin);
  const { store } = useFixes(twin);
  const { simulation, frame } = twin.getState();
  if (!simulation || !frame || step?.goal.pieces.every((id) => clash.pieces.includes(id))) return null;
  return (
    <Button
      variant="outline"
      size="sm"
      className="mt-1"
      aria-label={`Do it yourself: ${names}`}
      onClick={() => {
        // What openform found would give the answer away.
        store.stop();
        set({ goal: goalOf({ project, simulation, frame }, clash), from: made(project), saw: clash.text });
      }}
    >
      Do it yourself
    </Button>
  );
}

export function Yourself({ twin, project, state }: { twin: TwinStore; project: Project; state: TwinState }) {
  const [step, set] = useYourself(twin);
  const { store } = useFixes(twin);
  const views = useContext(ViewsContext);
  const place = useRef<HTMLElement>(null);
  const goal = step?.goal;
  useEffect(() => {
    // The key that was pressed is gone.
    if (goal && document.activeElement === document.body) place.current?.focus();
  }, [goal]);
  if (!step || !goal) return null;
  const name = (id: InstanceId) => project.instances.find((i) => i.id === id)?.name ?? id;
  const both = goal.pieces.map(name).join(" and ");
  const changed = made(project) !== step.from;
  const verdict = answer(step, state.ended);
  const run = project.simulations.find((s) => s.id === goal.simulation.id)?.name;
  // Only what the app has a control for.
  const own = goal.pieces.filter((id) => {
    const part = project.instances.find((i) => i.id === id)?.part_id;
    const path = part && filesOf(project, part).source?.cad.path;
    return path && isCode(path);
  });
  const how = own.length
    ? `In Parts, or with the piece picked in the model, change a size of ${list.format(own.map(name))}.`
    : `In Parts, open a file with another shape for ${list.format(goal.pieces.map(name))}.`;
  return (
    <section
      ref={place}
      tabIndex={-1}
      aria-label="Do it yourself"
      className="grid gap-2 rounded-lg border p-3 outline-none"
    >
      <h2 className="font-medium">Do it yourself: keep {both} apart</h2>
      <ol className="grid list-decimal gap-1 pl-5">
        <li>
          Run it, and see what touches. <span className="text-muted-foreground">{step.saw}</span>
        </li>
        <li>
          Make room between them. <span className="text-muted-foreground">{how}</span>
        </li>
        <li>
          Run it again to the end.{" "}
          <span className="text-muted-foreground">
            openform looks at the whole run{run && ` "${run}"`}, and not only at the moment they met.
          </span>
        </li>
      </ol>
      <div role="status">
        {verdict.is === "run_it" ? (
          <p className="text-muted-foreground">
            {changed ? "Something is changed. Run it to the end to check it." : "Nothing is changed yet."}
          </p>
        ) : verdict.is === "not_yet" ? (
          <Answer icon={<XIcon aria-hidden />} className="text-status-clash" head="Not yet." text={verdict.why} />
        ) : verdict.is === "cannot_tell" ? (
          <Answer
            icon={<CircleHelpIcon aria-hidden />}
            className="text-status-warn"
            head="openform cannot tell."
            text={verdict.why}
          />
        ) : (
          <Answer
            icon={<CheckIcon aria-hidden />}
            className="text-status-ok"
            head="Done, in the simulation."
            text={`${both} stay apart over the whole run, and there is no new problem. This does not test the real thing.`}
          />
        )}
      </div>
      <span className="flex flex-wrap gap-2">
        {verdict.is !== "done" && views && (
          <Button variant="outline" size="sm" onClick={() => views.show("parts")}>
            Go to Parts
          </Button>
        )}
        {verdict.is !== "done" && (
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              set(undefined);
              void store.look([...goal.pieces]);
            }}
          >
            Show me a fix
          </Button>
        )}
        <Button variant="outline" size="sm" onClick={() => set(undefined)}>
          {verdict.is === "done" ? "Close" : "Stop"}
        </Button>
      </span>
    </section>
  );
}

function Answer({ icon, className, head, text }: { icon: ReactNode; className: string; head: string; text: string }) {
  return (
    <p className="[&_svg]:mr-1 [&_svg]:inline [&_svg]:size-4 [&_svg]:align-[-0.15em]">
      <strong className={`font-medium ${className}`}>
        {icon}
        {head}
      </strong>{" "}
      {text}
    </p>
  );
}
