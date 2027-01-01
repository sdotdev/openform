import type { BuildStep, FirmwareBuild, Project, Simulation } from "@openform/contracts";
import { firstRun, withNewest } from "@openform/twin";
import { Button } from "@openform/ui";
import { useContext, useEffect, useEffectEvent, useState } from "react";
import { useProject } from "../context";
import { Details } from "../engines/Details";
import { link as engines } from "../engines/manager";
import { useEngines } from "../engines/use";
import { size } from "../engines/words";
import { KeptContext } from "../kept";
import { visible } from "../sessions/visible";
import { send } from "../transport";

/** `waiting` is for the compiler, after a press that found none. */
type State = { busy?: boolean; waiting?: boolean; built?: FirmwareBuild; problem?: string };

const count = (n: number) => n.toLocaleString("en");

/** What the core builds the sketch for, by the same rule as the core's own. */
export function boardOf({ instances, parts }: Project) {
  const holds = (model: string) =>
    instances.some((i) => parts.some((p) => p.id === i.part_id && p.twin_model === model));
  const uno = { name: "Arduino Uno", engine: "arduino-uno", a: "an Arduino Uno" };
  if (holds("uno-r3")) return uno;
  // The Nano and the Mega are built by the Uno's compiler.
  if (holds("nano-v3")) return { ...uno, name: "Arduino Nano", a: "an Arduino Nano" };
  if (holds("mega2560")) return { ...uno, name: "Arduino Mega 2560", a: "an Arduino Mega 2560" };
  if (holds("esp32-s3")) return { name: "ESP32-S3", engine: "esp32-s3", a: "an ESP32-S3" };
  if (holds("esp32-c3")) return { name: "ESP32-C3", engine: "esp32-c3", a: "an ESP32-C3" };
  return holds("pico") ? { name: "Raspberry Pi Pico", engine: "pico", a: "a Raspberry Pi Pico" } : uno;
}

/** Where to press to run what was just built. */
function nextStep(project: Project, simulation: Simulation | undefined) {
  if (boardOf(project).engine === "pico") return "openform cannot simulate a Raspberry Pi Pico or write to it yet.";
  if (simulation) {
    return withNewest(project, simulation)
      ? "To run it, press “Use the newest version” above, and then Start."
      : "The run uses it.";
  }
  return firstRun(project).ready
    ? "To run it, press “Set up the run and start it” above."
    : "The list above says what is still missing before it can run.";
}

/**
 * A build of the sketch in the project's `firmware` folder, at the user's press.
 * `place` keeps a press that waits for the compiler, also while that place is off screen.
 * `card` tells apart the cards of one place, so the one that was pressed goes on.
 */
export function useBuild(place: "chat" | "run", card = "") {
  const { opened, session } = useProject();
  const [state, setState] = useState<State>({});

  const board = boardOf(opened.project);
  const kept = useContext(KeptContext);
  const due = `build.due.${place}`;
  const engine = useEngines().list.find((e) => e.id === board.engine);
  const compiler = engine?.state;
  /** The compiler is known not to be here, so the press downloads it first. */
  const needs = engine !== undefined && compiler !== "installed" ? engine : undefined;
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
        // What is on screen does not have the new firmware yet.
        if (reply.answer.value.saved) await session.refresh();
      }
    } catch (error) {
      setState({ problem: error instanceof Error ? error.message : String(error) });
    }
  }

  // The press said what the user wants, so they need not press again.
  const goOn = useEffectEvent(() => void build(true));
  // biome-ignore lint/correctness/useExhaustiveDependencies: `kept` is one map for as long as the project is open.
  useEffect(() => {
    const pressed = kept.get(due) === card;
    if (compiler !== "installed" || !(state.waiting || pressed)) return;
    if (pressed) kept.delete(due);
    goOn();
  }, [state.waiting, compiler]);

  /** One press: the download that it names, and then the build. */
  const press = async () => {
    if (!needs) return build();
    setState({});
    kept.set(due, card);
    try {
      await engines.install(needs.id);
    } catch (error) {
      kept.delete(due);
      setState({ problem: error instanceof Error ? error.message : String(error) });
    }
  };

  const step = useBuildStep(state.busy === true);

  /** The build then says itself that it was stopped. */
  const stop = () => void send({ command: "stop_build" }).catch(() => {});

  const downloading = compiler === "downloading";
  const label = downloading
    ? "Downloading, then it builds…"
    : needs
      ? `Download and build (${size(needs.downloadBytes)})`
      : state.busy
        ? "Building…"
        : "Build firmware";
  const locked = state.busy || downloading || opened.access.mode !== "read_write";

  return { ...state, board, step, needs: downloading ? undefined : needs, label, press, stop, locked };
}

/** How often a running build is asked how far it is. */
const ASK_MS = 200;

/** How far the running build is, as the core says it. */
function useBuildStep(busy: boolean) {
  const [step, setStep] = useState<BuildStep>();
  useEffect(() => {
    if (!busy) return setStep(undefined);
    let over = false;
    let next: ReturnType<typeof setTimeout>;
    const ask = async () => {
      // A step that cannot be read leaves the last one on screen.
      const reply = await send({ command: "read_build" }).catch(() => undefined);
      if (over) return;
      if (reply?.result === "done" && reply.answer.answer === "building" && reply.answer.value) {
        setStep(reply.answer.value);
      }
      next = setTimeout(ask, ASK_MS);
    };
    next = setTimeout(ask, ASK_MS);
    return () => {
      over = true;
      clearTimeout(next);
    };
  }, [busy]);
  return step;
}

/** A sketch is checked first, then Arduino's own files are built, and all is put together. */
function howFar({ stage, done, total }: BuildStep) {
  if (stage === "link") return { words: "Putting the firmware together", share: 0.95 };
  const part = total ? done / total : 0;
  if (stage === "sketch") return { words: "Checking your sketch", share: 0.15 * part };
  return { words: `Building Arduino's own files, ${done} of ${total}`, share: 0.15 + 0.75 * part };
}

/** What the build is at, while it runs. */
export function Building({ step }: { step: BuildStep | undefined }) {
  const { words, share } = step ? howFar(step) : { words: "Starting the compiler", share: 0 };
  return (
    <div className="grid w-full max-w-md gap-1">
      <progress aria-label="Build" max={1} value={share} className="build-progress" />
      <p className="text-sm">{words}</p>
      <p className="h-4 truncate font-mono text-xs text-muted-foreground">{step?.file && visible(step.file)}</p>
    </div>
  );
}

export const sizesInWords = ({ flash_bytes, flash_most, ram_bytes, ram_most }: FirmwareBuild) =>
  `${count(flash_bytes)} of ${count(flash_most)} bytes of program, ${count(ram_bytes)} of ${count(ram_most)} bytes of memory.`;

/** Where the sketch is wrong. */
export function Mistakes({ built }: { built: FirmwareBuild | undefined }) {
  if (!built?.mistakes.length) return null;
  return (
    <ul className="grid gap-2">
      {built.mistakes.map((m) => (
        <li key={`${m.file}:${m.line}:${m.column}:${m.text}`} className="border-l-2 border-status-clash pl-3">
          {m.file && (
            <span className="block text-xs text-muted-foreground">
              {visible(m.file)}
              {m.line !== undefined && `, line ${m.line}`}
            </span>
          )}
          <span className="break-words whitespace-pre-wrap">{visible(m.text)}</span>
        </li>
      ))}
    </ul>
  );
}

/** The button under the run, and what came of it. */
export function Firmware({ simulation }: { simulation?: Simulation }) {
  const { opened } = useProject();
  const { board, built, busy, problem, step, needs, label, press, stop, locked } = useBuild("run");

  return (
    <section aria-labelledby="firmware" className="grid justify-items-start gap-2">
      <h2 id="firmware" className="font-medium">
        Firmware
      </h2>
      <p className="text-muted-foreground">Built for {board.a} from the files in the project's firmware folder.</p>
      <Button variant="outline" onClick={() => void press()} disabled={locked}>
        {label}
      </Button>
      {needs && <Details engine={needs} />}
      {busy && (
        <Button variant="outline" onClick={stop}>
          Stop the build
        </Button>
      )}
      {busy && <Building step={step} />}
      {problem && (
        <p role="alert" className="rounded-md border-2 border-status-clash p-2">
          {problem}
        </p>
      )}
      <div role="status">
        {built?.saved && (
          <p>
            Built and saved as version {built.saved.result.version}: {sizesInWords(built)}{" "}
            {nextStep(opened.project, simulation)}
          </p>
        )}
        {built && !built.saved && <p>The sketch did not build, so nothing was saved.</p>}
      </div>
      <Mistakes built={built} />
    </section>
  );
}
