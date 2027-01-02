import type { BoardPort, Command, Reply } from "@openform/contracts";
import { Button } from "@openform/ui";
import { Choose } from "@openform/ui/components/choose";
import { useEffect, useId, useRef, useState } from "react";
import { useProject } from "../context";
import { visible } from "../sessions/visible";
import { send } from "../transport";
import { boardOf } from "./Firmware";

/** The speeds that a sketch is likely to give `Serial.begin`. */
const SPEEDS = [9600, 19_200, 38_400, 57_600, 115_200, 230_400, 4800, 2400, 1200, 300];
/** How often openform asks what the board has said since. */
const EVERY_MS = 250;
/** The most that stays on screen of what a board said. */
const SHOWN = 20_000;

/** `writing` and `listening` hold the name of the port. */
type State = {
  busy?: boolean;
  writing?: string | undefined;
  listening?: string | undefined;
  /** Where the board's words of this listening begin. */
  after?: number;
  done?: string | undefined;
  problem?: string | undefined;
};

/** The newest firmware that the board can take. */
function useNewest(file: string) {
  const { artifacts } = useProject().opened.project;
  const result = artifacts.find((a) => a.id === "firmware" && a.kind === "firmware");
  return result?.latest.files.some((f) => f.path === file) ? result.latest.version : undefined;
}

const problemOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** The answer to a command, or a throw with the words of why not. */
async function answer(command: Command) {
  const reply: Reply = await send(command);
  if (reply.result === "failed") throw new Error(`${reply.error.message} ${reply.error.next_step}`);
  return reply.answer;
}

/**
 * A real Uno, Nano, Mega or Pico on a USB cable: put the built program on it and read what it prints.
 * Nothing here happens without a press, and each button names its port.
 */
export function RealBoard({ simulated }: { simulated?: string | undefined }) {
  const { opened } = useProject();
  const project_id = opened.project.manifest.id;
  const { name: board, engine } = boardOf(opened.project);
  const pico = engine === "pico";
  const version = useNewest(pico ? "firmware.bin" : "firmware.hex");
  const heading = useId();
  const [ports, setPorts] = useState<BoardPort[]>();
  const [baud, setBaud] = useState(9600);
  const [state, setState] = useState<State>({});
  const [said, setSaid] = useState("");
  const listens = useRef(false);
  const gone = useRef(false);

  async function act(doing: State, what: () => Promise<State>) {
    setState({ ...doing, busy: true });
    try {
      setState(await what());
    } catch (error) {
      setState({ problem: problemOf(error) });
    }
  }

  /** Looking touches no port, so what is listened to stays. */
  async function look() {
    setState((s) => ({ ...s, busy: true, problem: undefined }));
    try {
      const found = await answer({ command: "list_board_ports" });
      // A Pico's program goes to a Pico alone, and no other board's goes to one's drive.
      if (found.answer === "board_ports") setPorts(found.value.filter((p) => (pico ? p.pico : !p.drive)));
      setState((s) => ({ ...s, busy: false }));
    } catch (error) {
      setState((s) => ({ ...s, busy: false, problem: problemOf(error) }));
    }
  }

  async function listenTo(port: string, speed: number): Promise<State> {
    const begun = await answer({ command: "listen_board", args: { project_id, port, baud: speed } });
    // The screen can have left while the port was opened.
    if (gone.current) {
      await answer({ command: "leave_board" });
      return {};
    }
    setSaid("");
    listens.current = true;
    return { listening: port, after: begun.answer === "said" ? begun.value.next : 0 };
  }

  const write = (port: string, version: number) =>
    act({ writing: port }, async () => {
      listens.current = false;
      const written = await answer({ command: "write_board", args: { project_id, port, version } });
      const done = pico
        ? `Version ${version} was copied to the Pico, which restarted. openform cannot read a Pico's program back.`
        : `Version ${version} is on the board at ${port}, and reads back the same.`;
      const heard = written.answer === "written" ? written.value.listen : undefined;
      // A Pico's drive is gone now, and its port may have another name.
      if (pico) setPorts(heard ? [{ name: heard, likely_arduino: false, pico: true, drive: false }] : undefined);
      if (!heard) return { done };
      // The same press shows what the new program prints.
      try {
        return { ...(await listenTo(heard, baud)), done };
      } catch (error) {
        return { done, problem: problemOf(error) };
      }
    });

  const listen = (port: string, speed = baud) => act({}, () => listenTo(port, speed));

  const leave = () =>
    act({}, async () => {
      listens.current = false;
      await answer({ command: "leave_board" });
      return {};
    });

  // The port is let go when this leaves the screen.
  useEffect(() => {
    gone.current = false;
    return () => {
      gone.current = true;
      if (listens.current) void send({ command: "leave_board" }).catch(() => {});
    };
  }, []);

  const { listening, after: from = 0 } = state;
  useEffect(() => {
    if (!listening) return;
    let after = from;
    let over = false;
    let timer: ReturnType<typeof setTimeout>;
    async function read() {
      try {
        const got = await answer({ command: "read_board", args: { after } });
        if (over || got.answer !== "said") return;
        const { text, next, port, problem } = got.value;
        after = next;
        if (text) setSaid((before) => (before + text).slice(-SHOWN));
        if (!port) {
          listens.current = false;
          setState((s) => ({ ...s, listening: undefined, problem }));
          return;
        }
      } catch (error) {
        if (!over) setState((s) => ({ ...s, listening: undefined, problem: problemOf(error) }));
        return;
      }
      timer = setTimeout(read, EVERY_MS);
    }
    void read();
    return () => {
      over = true;
      clearTimeout(timer);
    };
  }, [listening, from]);

  return (
    <section aria-labelledby={heading} className="grid justify-items-start gap-2">
      <h3 id={heading} className="font-medium">
        On a real {board}
      </h3>
      <Button variant="outline" onClick={() => void look()} disabled={state.busy}>
        {ports ? "Look again" : "Find my board"}
      </Button>
      {ports?.length === 0 && (
        <p className="text-muted-foreground">
          {pico
            ? "No Pico found. Connect it with its USB cable. For its first program, hold its BOOTSEL button while you plug it in."
            : "No board found. Connect the board with its USB cable. A copy with a CH340 USB chip may need that chip's driver."}
        </p>
      )}
      {ports?.map((port) => (
        <div key={port.name} className="grid justify-items-start gap-1">
          <p className="break-all">
            {visible(port.device ?? (port.pico ? "Pico" : port.likely_arduino ? "Arduino or a copy" : "USB device"))} ·{" "}
            {visible(port.name)}
          </p>
          <div className="flex flex-wrap gap-2">
            {version !== undefined && (
              <Button
                onClick={() => void write(port.name, version)}
                disabled={state.busy || opened.access.mode !== "read_write"}
              >
                {state.writing === port.name ? "Putting it on…" : `Put version ${version} on ${visible(port.name)}`}
              </Button>
            )}
            {port.drive ? null : listening === port.name ? (
              <Button variant="outline" onClick={() => void leave()}>
                Stop listening
              </Button>
            ) : (
              <Button variant="outline" onClick={() => void listen(port.name)} disabled={state.busy}>
                Listen to {visible(port.name)}
              </Button>
            )}
          </div>
        </div>
      ))}
      {ports?.length || listening ? (
        <>
          <label htmlFor="listening-speed" className="flex items-center gap-2">
            Listening speed
            <Choose
              id="listening-speed"
              className="h-8"
              value={baud}
              disabled={state.busy}
              onChange={(e) => {
                const speed = Number(e.target.value);
                setBaud(speed);
                if (listening) void listen(listening, speed);
              }}
            >
              {SPEEDS.map((speed) => (
                <option key={speed} value={speed}>
                  {speed}
                </option>
              ))}
            </Choose>
          </label>
          <p className="text-xs text-muted-foreground">
            Putting a program on or listening restarts the board.
            {version === undefined && " Build the firmware first to put it on."}
          </p>
        </>
      ) : null}
      {state.problem && (
        <p role="alert" className="rounded-md border-2 border-status-clash p-2">
          {visible(state.problem)}
        </p>
      )}
      <p role="status">{state.done && visible(state.done)}</p>
      {(listening || said) && <Printed title="From the real board" text={said || "Nothing yet."} />}
      {(listening || said) && simulated && <Printed title="From the simulation" text={simulated} />}
    </section>
  );
}

function Printed({ title, text }: { title: string; text: string }) {
  return (
    <div className="grid w-full gap-1">
      <p className="text-xs text-muted-foreground">{title}</p>
      <section
        aria-label={title}
        className="max-h-40 overflow-auto rounded-md bg-muted p-2"
        // biome-ignore lint/a11y/noNoninteractiveTabindex: text that scrolls must be reachable by keyboard.
        tabIndex={0}
      >
        {/* A board ends its lines with a return too, which `visible` would spell out. */}
        <pre className="whitespace-pre-wrap break-all font-mono text-xs">{visible(text.replaceAll("\r", ""))}</pre>
      </section>
    </div>
  );
}
