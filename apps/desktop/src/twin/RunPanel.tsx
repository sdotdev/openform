import { Button, Label } from "@openform/ui";
import { Choose } from "@openform/ui/components/choose";
import {
  Ellipsis as EllipsisIcon,
  List as ListIcon,
  LocateFixed as LocateFixedIcon,
  Pause as PauseIcon,
  Play as PlayIcon,
  Square as SquareIcon,
  StepForward as StepForwardIcon,
  TriangleAlert as TriangleAlertIcon,
  X as XIcon,
} from "@openform/ui/icons";
import { useEffect, useState } from "react";
import { Applied, Clashes } from "../clash/Clashes";
import { useProject } from "../context";
import { useKept } from "../kept";
import { useExplain } from "../learn/explain";
import { PROBLEM } from "../learn/texts";
import { Yourself } from "../learn/Yourself";
import { SavedRun } from "../results/SavedRun";
import { AppControls } from "./AppControls";
import { byPiece } from "./by-piece";
import { Controls } from "./Controls";
import { useChosen } from "./chosen";
import { boardOf, Firmware } from "./Firmware";
import { FirstRun, NewerFirmware } from "./FirstRun";
import { FixRun } from "./FixRun";
import { Issue } from "./Issue";
import { Phone } from "./Phone";
import { RealBoard } from "./RealBoard";
import { Shown, UsbSent } from "./Shown";
import { heldText, jointName } from "./store";
import { Timeline } from "./Timeline";
import { useTwin } from "./use-twin";
import { readingText } from "./words";

const SPEEDS = [0.1, 0.25, 0.5, 1, 2, 4];
const STEPS = [0.01, 0.1, 1];
const DRIVERS = [
  ["Demo", false, "Demo: the run presses the parts by itself, as programmed"],
  ["Try it", true, "Try it: nothing is pressed until you press it"],
] as const;
const select = "h-7 rounded-full text-xs";

/** A problem in a few words. The whole sentence is behind "More". */
const SHORT: Record<string, string> = {
  missing_ground: "No shared ground",
  not_powered: "Not powered",
  wrong_voltage: "Wrong voltage",
  wrong_pin: "Wrong pin",
  outputs_fight: "Two outputs fight",
  used_twice: "Pin used twice",
  short: "Short circuit",
  too_much_current: "Too much current",
  two_supplies: "Two supplies joined",
  floating: "Pin not connected",
};

/** The run: a slim bar under the model to play it, and beside the model what it found. */
export function Run({ open, toggle }: { open: boolean; toggle: () => void }) {
  const { store, state, project } = useTwin();
  const { simulation, frame, pace } = state;
  const [step, setStep] = useKept("run.step", 0.1);
  const [chosen, choose] = useChosen(store);
  const [explain] = useExplain(store);
  const [more, setMore] = useState(false);
  const running = pace?.running === true;
  // Why a run did not work is said in the panel, so it is opened for it.
  // biome-ignore lint/correctness/useExhaustiveDependencies: only when an error appears.
  useEffect(() => {
    if (state.error && !open) toggle();
  }, [state.error]);
  // And for the phone, which is used in it, once the board has a network of its own.
  const hasPhone = frame?.phone !== undefined;
  // biome-ignore lint/correctness/useExhaustiveDependencies: only when the phone appears.
  useEffect(() => {
    if (hasPhone && !open) toggle();
  }, [hasPhone]);
  // Only these can be written yet, and only from a window that may change the project.
  const realBoard =
    useProject().opened.access.mode === "read_write" && ["arduino-uno", "pico"].includes(boardOf(project).engine);
  const piece = (id: string) => project.instances.find((i) => i.id === id)?.name ?? id;
  const problems = frame?.problems ?? [];
  const stops = Object.entries(frame?.joints ?? {}).flatMap(([id, { held_by }]) =>
    held_by
      ? [
          {
            title: `${jointName(project, id)} is held`,
            text: heldText(project, id, held_by),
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
        variant="ghost"
        size="icon-sm"
        className="rounded-full aria-pressed:bg-muted"
        aria-pressed={on}
        aria-label={`Show in 3D: ${drawn.map(piece).join(" and ")}`}
        title="Show in 3D"
        onClick={() => choose(on ? [] : drawn)}
      >
        <LocateFixedIcon aria-hidden />
      </Button>
    );
  };

  const close = (
    <Button
      variant="ghost"
      size="icon-sm"
      className="rounded-full"
      aria-label="Close the run"
      title="Close the run"
      onClick={toggle}
    >
      <XIcon aria-hidden />
    </Button>
  );
  const side =
    "min-h-0 rounded-2xl bg-card p-4 wrap-anywhere @2xl:col-start-2 @2xl:row-span-2 @2xl:row-start-1 @2xl:w-72 @2xl:overflow-auto";

  if (!simulation) {
    return (
      <>
        {/* Gone while the panel is open, which has its own button to start and one to close. */}
        <div data-show="run" hidden={open} className="justify-self-center @2xl:col-start-1 @2xl:row-start-2">
          <Button variant="secondary" size="sm" aria-expanded={open} onClick={toggle}>
            <PlayIcon aria-hidden />
            Set up a run
          </Button>
        </div>
        <div hidden={!open} className={side}>
          <div className="float-right ml-2">{close}</div>
          <FirstRun twin={store}>
            <Firmware />
          </FirstRun>
          {realBoard && <RealBoard />}
        </div>
      </>
    );
  }

  const finished = frame !== undefined && frame.seconds >= simulation.seconds - 1e-6;
  const seconds = frame?.seconds ?? 0;
  const behind = pace?.behind === true;
  const said = state.opening ? "Getting the run ready…" : (pace?.text ?? (state.error ? "Stopped." : "Not started."));
  return (
    <>
      <div
        id="run-bar"
        data-show="run"
        tabIndex={-1}
        className="@container relative flex items-center gap-2 rounded-full bg-card px-2 py-1 @2xl:col-start-1 @2xl:row-start-2"
      >
        <AppControls store={store} />
        <Button
          size="icon-sm"
          className="rounded-full"
          aria-label={running ? "Pause" : "Start"}
          title={running ? "Pause" : state.manual ? "Start: you press the parts" : `Start: ${simulation.name}`}
          onClick={() => (running ? store.pause() : void store.start())}
          disabled={state.opening}
        >
          {running ? (
            <PauseIcon aria-hidden className="fill-current" />
          ) : (
            <PlayIcon aria-hidden className="fill-current" />
          )}
        </Button>
        <Button
          variant="ghost"
          size="icon-sm"
          className="rounded-full"
          aria-label="Step"
          title={`Step ${step} s`}
          onClick={() => void store.step(step)}
          disabled={state.opening || running || finished}
        >
          <StepForwardIcon aria-hidden />
        </Button>
        <Button
          variant="ghost"
          size="icon-sm"
          className="rounded-full"
          aria-label="Stop"
          title="Stop: back to how it started"
          onClick={() => store.reset()}
          disabled={!frame}
        >
          <SquareIcon aria-hidden className="fill-current" />
        </Button>
        {/* Only where the run presses things by itself, which is what the two are about. */}
        {simulation.inputs.length > 0 && (
          <fieldset aria-label="What drives the run" className="m-0 flex shrink-0 rounded-full border-0 bg-muted p-0.5">
            {DRIVERS.map(([word, manual, title]) => (
              <Button
                key={word}
                variant="ghost"
                size="xs"
                className="rounded-full aria-pressed:bg-primary aria-pressed:text-primary-foreground"
                aria-pressed={state.manual === manual}
                title={title}
                disabled={state.opening}
                onClick={() => {
                  store.setManual(manual);
                  void (manual ? store.takeOver() : store.start());
                }}
              >
                {word}
              </Button>
            ))}
          </fieldset>
        )}
        <div className="min-w-0 flex-1">
          <Timeline seconds={seconds} length={simulation.seconds} began={problems.map((p) => p.first_seconds)} />
        </div>
        <span data-testid="time" className="sr-only">
          Simulated time {seconds.toFixed(2)}
          {state.manual ? " s, live" : ` of ${simulation.seconds} s`}
        </span>
        <span aria-hidden="true" className="hidden shrink-0 text-xs text-muted-foreground tabular-nums @md:inline">
          {/* A run worked from the app goes on past its length. */}
          {seconds.toFixed(2)}
          {state.manual ? " s" : seconds > simulation.seconds + 1e-6 ? " s, live" : ` / ${simulation.seconds} s`}
        </span>
        {/* Always there and of one width, so that nothing beside it moves. */}
        <span
          aria-hidden="true"
          title={said}
          className={`w-[5ch] shrink-0 text-right text-xs tabular-nums ${behind ? "text-status-warn" : "text-muted-foreground"}`}
        >
          {/* No number where nothing is measured. */}
          {pace?.running ? `${(behind && pace.real ? pace.real : pace.asked).toFixed(2)}×` : "–"}
        </span>
        <span data-testid="pace" className="sr-only">
          {said}
        </span>
        {/* Said aloud only when it changes, not at every number. */}
        <span role="status" className="sr-only">
          {running ? (behind ? "Running slower than asked." : "Running.") : pace ? "Paused." : ""}
        </span>
        <Label htmlFor="speed" className="sr-only">
          Speed
        </Label>
        <Choose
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
        </Choose>
        <Button
          variant="ghost"
          size="icon-sm"
          className="rounded-full aria-expanded:bg-muted"
          aria-label="Run settings"
          title="Run settings"
          aria-expanded={more}
          onClick={() => setMore(!more)}
        >
          <EllipsisIcon aria-hidden />
        </Button>
        {more && (
          <div className="absolute right-0 bottom-full z-10 mb-2 grid w-56 gap-2 rounded-2xl bg-muted p-3 shadow-lg">
            <div className="flex items-center justify-between gap-2">
              <Label htmlFor="step">Step length</Label>
              <Choose
                id="step"
                className={`${select} bg-card`}
                value={step}
                onChange={(e) => setStep(Number(e.target.value))}
              >
                {STEPS.map((s) => (
                  <option key={s} value={s}>
                    {s} s
                  </option>
                ))}
              </Choose>
            </div>
            {project.simulations.length > 1 && (
              <div className="flex items-center justify-between gap-2">
                <Label htmlFor="run">Run</Label>
                <Choose
                  id="run"
                  className={`${select} min-w-0 bg-card`}
                  value={simulation.id}
                  onChange={(e) => store.choose(e.target.value)}
                >
                  {project.simulations.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </Choose>
              </div>
            )}
          </div>
        )}
        <Button
          variant="ghost"
          size="sm"
          className="rounded-full aria-expanded:bg-muted"
          aria-expanded={open}
          onClick={toggle}
        >
          {found > 0 ? (
            <>
              <TriangleAlertIcon aria-hidden className="text-status-clash" />
              {found}
              <span className="sr-only @md:not-sr-only">{found === 1 ? "problem" : "problems"}</span>
            </>
          ) : !frame && state.earlier?.problems.length ? (
            <>
              <TriangleAlertIcon aria-hidden className="text-status-warn" />
              {state.earlier.problems.length}
              <span className="sr-only @md:not-sr-only">before the change</span>
            </>
          ) : (
            <>
              <ListIcon aria-hidden />
              <span className="sr-only @md:not-sr-only">Results</span>
            </>
          )}
        </Button>
      </div>
      <div hidden={!open} className={side}>
        <div className="grid grid-cols-1 content-start gap-4">
          <div className="flex items-start justify-between gap-2">
            <div>
              <h2 id="problems" className="font-medium">
                Problems
              </h2>
              <p className="text-xs text-muted-foreground">Simulated. No real board is used.</p>
            </div>
            {close}
          </div>
          {state.error && (
            <p role="alert" className="rounded-lg bg-status-clash-soft p-2 text-status-clash">
              {state.error}
            </p>
          )}
          <NewerFirmware key={simulation.id} twin={store} simulation={simulation} />
          {frame?.phone && <Phone twin={store} phone={frame.phone} />}
          <Yourself twin={store} project={project} state={state} />
          <Applied twin={store} project={project} frame={frame} finished={finished} />
          {!frame && state.earlier && (
            <section aria-label="From the earlier run" className="grid gap-1">
              <p className="text-status-warn">
                The design changed after the last run, of {state.earlier.seconds.toFixed(2)} s. Run it again.
              </p>
              {state.earlier.problems.length > 0 && (
                <details>
                  <summary className="cursor-pointer text-muted-foreground">
                    What it found then ({state.earlier.problems.length})
                  </summary>
                  <ul className="mt-1 list-disc pl-5 text-muted-foreground">
                    {state.earlier.problems.map((text) => (
                      <li key={text}>{text}</li>
                    ))}
                  </ul>
                </details>
              )}
            </section>
          )}
          {/* A clash has its own key, with what openform tried for it. */}
          {!frame?.touches.length && (
            <FixRun problems={[...problems, ...stops].map((found) => found.text)} seconds={simulation.seconds} />
          )}
          <section aria-labelledby="problems">
            {found === 0 ? (
              <p className="text-muted-foreground">
                {!frame ? "Press play to run it." : unchecked ? "No other problem found so far." : "None found so far."}
              </p>
            ) : (
              <ul className="grid gap-2">
                {problems.map((p) => (
                  <Issue
                    key={`${p.kind}-${p.text}`}
                    title={SHORT[p.kind] ?? p.text}
                    under={[...new Set(p.pins.map((pin) => piece(pin.instance_id)))].join(" · ")}
                    show={find(p.pins.map((pin) => pin.instance_id))}
                  >
                    <p>
                      {p.text} {p.now ? "Happening now." : `Last at ${p.last_seconds.toFixed(2)} s.`}
                    </p>
                    {explain && <p>In general: {PROBLEM[p.kind].text}</p>}
                  </Issue>
                ))}
                {frame && <Clashes twin={store} project={project} frame={frame} show={find} />}
                {stops.map(({ title, text, pieces }) => (
                  <Issue key={text} title={title} under="" show={find(pieces)}>
                    <p>{text}</p>
                  </Issue>
                ))}
              </ul>
            )}
            {unchecked && <p className="mt-2 text-xs text-status-warn">Contact was not checked for: {unchecked}.</p>}
          </section>
          <SavedRun twin={store} simulation={simulation} />
          <details>
            <summary className="cursor-pointer font-medium">Build the firmware</summary>
            <div className="pt-2">
              <Firmware simulation={simulation} />
            </div>
          </details>
          {realBoard && (
            <details>
              <summary className="cursor-pointer font-medium">On a real board</summary>
              <div className="pt-2">
                <RealBoard simulated={frame?.serial.text} />
              </div>
            </details>
          )}
          {frame && <Controls store={store} project={project} />}
          {frame && Object.keys(frame.readings).length > 0 && (
            // A screen or lights in the run are something to watch, so they are not folded away.
            <details open={Object.values(frame.readings).some((r) => "on" in r && r.on) || undefined}>
              <summary className="cursor-pointer font-medium">Simulated readings</summary>
              <dl className="mt-1 grid grid-cols-[auto_1fr] gap-x-3">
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
            </details>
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
          {frame ? (
            <details>
              <summary className="cursor-pointer text-muted-foreground">
                What this simulation leaves out ({frame.limits.length})
              </summary>
              {byPiece(frame.limits, project).map(([name, limits]) => (
                <details key={name} className="mt-1 pl-3">
                  <summary className="cursor-pointer text-muted-foreground">
                    {name} ({limits.length})
                  </summary>
                  <ul className="mt-1 list-disc pl-4 text-xs text-muted-foreground">
                    {limits.map((limit) => (
                      <li key={limit}>{limit}</li>
                    ))}
                  </ul>
                </details>
              ))}
            </details>
          ) : (
            <p className="text-xs text-muted-foreground">
              What this simulation leaves out is listed once the run has started.
            </p>
          )}
        </div>
      </div>
    </>
  );
}
