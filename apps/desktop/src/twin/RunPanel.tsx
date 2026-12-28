import { Button, Label, Status } from "@openform/ui";
import { useRef } from "react";
import { Applied, Clashes } from "../clash/Clashes";
import { useKept } from "../kept";
import { useExplain } from "../learn/explain";
import { PROBLEM } from "../learn/texts";
import { Yourself } from "../learn/Yourself";
import { SavedRun } from "../results/SavedRun";
import { useChosen } from "./chosen";
import { Firmware } from "./Firmware";
import { FirstRun, NewerFirmware } from "./FirstRun";
import { Shown, UsbSent } from "./Shown";
import { Timeline } from "./Timeline";
import { useTwin } from "./use-twin";
import { readingText } from "./words";

const SPEEDS = [0.1, 0.25, 0.5, 1, 2, 4];
const STEPS = [0.01, 0.1, 1];
const select = "h-8 rounded-lg border border-input bg-background px-2";

export function Run() {
  const { store, state, project } = useTwin();
  const { simulation, frame, pace } = state;
  const [step, setStep] = useKept("run.step", 0.1);
  const [chosen, choose] = useChosen(store);
  const [explain] = useExplain(store);
  const heading = useRef<HTMLHeadingElement>(null);
  if (!simulation) {
    return (
      <div className="grid content-start gap-3">
        <FirstRun twin={store} />
        <Firmware />
      </div>
    );
  }
  const running = pace?.running === true;
  const finished = frame !== undefined && frame.seconds >= simulation.seconds - 1e-6;
  const piece = (id: string) => project.instances.find((i) => i.id === id)?.name ?? id;
  const joint = (id: string) => project.joints.find((j) => j.id === id)?.name ?? id;
  const problems = frame?.problems ?? [];
  const stops = Object.entries(frame?.joints ?? {}).flatMap(([id, { held_by }]) =>
    held_by
      ? [
          {
            text: `${joint(id)} is held by ${held_by.by === "contact" ? `contact between ${held_by.with.map(piece).join(" and ")}` : "its stop"}.`,
            pieces: held_by.by === "contact" ? held_by.with : [],
          },
        ]
      : [],
  );
  const found = problems.length + stops.length + (frame?.touches.length ?? 0);
  // Nothing may say that there is no clash for these.
  const unchecked = (frame?.contact_unsure ?? []).map(piece).join(", ");
  /** A key that lights the parts of one problem in the 3D view. */
  const find = (ids: readonly string[]) => {
    const drawn = [...new Set(ids)].filter((id) => {
      const part = project.instances.find((i) => i.id === id)?.part_id;
      return part !== undefined && state.shapes[part] !== undefined;
    });
    if (drawn.length === 0) return null;
    const on = chosen.join(" ") === drawn.join(" ");
    return (
      <Button
        variant={on ? "default" : "outline"}
        size="sm"
        className="mt-1"
        aria-pressed={on}
        // Starts with the words on the key, so that voice control finds it by them.
        aria-label={`Show in 3D: ${drawn.map(piece).join(" and ")}`}
        onClick={() => choose(on ? [] : drawn)}
      >
        Show in 3D
      </Button>
    );
  };

  return (
    <div className="grid content-start gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <Status tone="info">Simulated. No real board is used.</Status>
        {/* The list stands lower than the model leaves room for, so what was found is
            said here, beside the run, with the way to it. */}
        {found > 0 && (
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              heading.current?.scrollIntoView({ block: "start" });
              heading.current?.focus({ preventScroll: true });
            }}
          >
            <Status tone="clash">{found === 1 ? "1 problem found" : `${found} problems found`}</Status>
            Show
          </Button>
        )}
        {project.simulations.length > 1 && (
          <span className="flex items-center gap-1.5">
            <Label htmlFor="run">Run</Label>
            <select id="run" className={select} value={simulation.id} onChange={(e) => store.choose(e.target.value)}>
              {project.simulations.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </span>
        )}
      </div>
      <p className="font-medium">{simulation.name}</p>
      <NewerFirmware key={simulation.id} twin={store} simulation={simulation} />
      <div className="flex flex-wrap items-end gap-2">
        <Button onClick={() => (running ? store.pause() : void store.start())} disabled={state.opening}>
          {running ? "Pause" : "Start"}
        </Button>
        <Button variant="outline" onClick={() => void store.step(step)} disabled={state.opening || running || finished}>
          Step
        </Button>
        <span className="flex items-center gap-1.5">
          <Label htmlFor="step">Step length</Label>
          <select id="step" className={select} value={step} onChange={(e) => setStep(Number(e.target.value))}>
            {STEPS.map((s) => (
              <option key={s} value={s}>
                {s} s
              </option>
            ))}
          </select>
        </span>
        <Button variant="outline" onClick={() => store.reset()} disabled={!frame}>
          Reset
        </Button>
        <span className="flex items-center gap-1.5">
          <Label htmlFor="speed">Speed</Label>
          <select
            id="speed"
            className={select}
            value={state.speed}
            onChange={(e) => store.setSpeed(Number(e.target.value))}
          >
            {SPEEDS.map((s) => (
              <option key={s} value={s}>
                {s}×
              </option>
            ))}
          </select>
        </span>
      </div>
      {state.error && (
        <p role="alert" className="rounded-md border-2 border-status-clash p-2">
          {state.error}
        </p>
      )}
      <div>
        <Timeline
          seconds={frame?.seconds ?? 0}
          length={simulation.seconds}
          began={problems.map((p) => p.first_seconds)}
        />
        <p data-testid="time" className="tabular-nums">
          Simulated time {(frame?.seconds ?? 0).toFixed(2)} of {simulation.seconds} s
        </p>
        <p data-testid="pace" className={pace?.behind ? "text-status-warn" : "text-muted-foreground"}>
          {state.opening ? "Getting the run ready…" : (pace?.text ?? (state.error ? "Stopped." : "Not started."))}
        </p>
        {/* Said aloud only when it changes, not at every number. */}
        <p role="status" className="sr-only">
          {running ? (pace?.behind ? "Running slower than asked." : "Running.") : pace ? "Paused." : ""}
        </p>
      </div>
      <Yourself twin={store} project={project} state={state} />
      <Applied twin={store} project={project} frame={frame} finished={finished} />
      <SavedRun twin={store} simulation={simulation} />
      <Firmware simulation={simulation} />
      <section aria-labelledby="problems">
        <h2 ref={heading} id="problems" tabIndex={-1} className="font-medium">
          Problems
        </h2>
        {found === 0 ? (
          <p className="text-muted-foreground">
            {!frame ? "Nothing has run yet." : unchecked ? "No other problem found so far." : "None found so far."}
          </p>
        ) : (
          <ul className="mt-1 grid gap-2">
            {problems.map((p) => (
              <li key={`${p.kind}-${p.text}`} className="border-l-2 border-status-clash pl-3">
                {/* The parts it is about, so that it can be found on the product. */}
                {p.pins.length > 0 && (
                  <span className="block text-xs text-muted-foreground">
                    {[...new Set(p.pins.map((pin) => piece(pin.instance_id)))].join(" · ")}
                  </span>
                )}
                {p.text}{" "}
                <span className="text-muted-foreground">
                  {p.now ? "Happening now." : `Last at ${p.last_seconds.toFixed(2)} s.`}
                </span>
                {explain && <span className="block text-muted-foreground">In general: {PROBLEM[p.kind].text}</span>}
                <span className="block">{find(p.pins.map((pin) => pin.instance_id))}</span>
              </li>
            ))}
            {frame && <Clashes twin={store} project={project} frame={frame} show={find} />}
            {stops.map(({ text, pieces }) => (
              <li key={text} className="border-l-2 border-status-clash pl-3">
                {text}
                <span className="block">{find(pieces)}</span>
              </li>
            ))}
          </ul>
        )}
        {unchecked && <p className="text-status-warn">Contact was not checked for: {unchecked}.</p>}
      </section>
      {frame && Object.keys(frame.readings).length > 0 && (
        <section aria-labelledby="readings">
          <h2 id="readings" className="font-medium">
            Simulated readings
          </h2>
          <dl className="grid grid-cols-[auto_1fr] gap-x-3">
            {Object.entries(frame.readings).map(([id, reading]) => (
              <div key={id} className="contents">
                <dt>{piece(id)}</dt>
                <dd className="text-muted-foreground">
                  {readingText(reading)}
                  {(reading.kind === "pixels" || reading.kind === "colours") && reading.on && (
                    <Shown name={piece(id)} screen={reading} />
                  )}
                </dd>
              </div>
            ))}
          </dl>
        </section>
      )}
      {frame?.usb && <UsbSent usb={frame.usb} />}
      {/* Not part of the readings: a board on its own has none, and still prints. */}
      {frame?.serial.text && (
        <section
          aria-label="Printed by the board"
          className="max-h-32 overflow-auto rounded-md bg-muted p-2"
          // biome-ignore lint/a11y/noNoninteractiveTabindex: text that scrolls must be reachable by keyboard.
          tabIndex={0}
        >
          <pre className="font-mono text-xs">{frame.serial.text}</pre>
        </section>
      )}
      {/* Folded to one line, so that it never pushes the readings out of sight. */}
      {frame ? (
        <details>
          <summary className="cursor-pointer font-medium">
            What this simulation leaves out ({frame.limits.length})
          </summary>
          <ul className="mt-1 list-disc pl-5 text-muted-foreground">
            {frame.limits.map((limit) => (
              <li key={limit}>{limit}</li>
            ))}
          </ul>
        </details>
      ) : (
        <p className="text-muted-foreground">What this simulation leaves out is listed once the run has started.</p>
      )}
    </div>
  );
}
