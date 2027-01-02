// Joins the serial port of the preview's page to a board: the simulated one, or a
// real one that openform listens to. It carries text both ways while it is on,
// and keeps what was said, so that the user can see whether the two understand
// each other.

import type { BoardPort, Command, Project, ProjectId, Reply } from "@openform/contracts";
import { useCallback, useEffect, useRef, useState } from "react";
import type { Ask } from "../session";
import { feedOf } from "../twin/camera";
import type { TwinStore } from "../twin/store";

export type Line = { from: "app" | "board"; text: string };
export type Target = { kind: "simulation" } | { kind: "board"; port: string };

/** The most that stays of what was said. */
const KEPT = 4_000;
const EVERY_MS = 100;

/** Adds to the talk, joining what one side says in a row. */
export function said(lines: Line[], from: Line["from"], text: string): Line[] {
  const last = lines.at(-1);
  const next =
    last?.from === from ? [...lines.slice(0, -1), { from, text: last.text + text }] : [...lines, { from, text }];
  let over = next.reduce((n, l) => n + l.text.length, 0) - KEPT;
  while (over > 0 && next[0]) {
    const first = next[0];
    if (first.text.length <= over) next.shift();
    else next[0] = { ...first, text: first.text.slice(over) };
    over -= first.text.length;
  }
  return next;
}

/** What is new in a run's serial text, and how much of it has been seen then. */
export function heardSince(serial: { text: string; dropped: number }, seen: number) {
  const total = serial.dropped + serial.text.length;
  // Less than was seen means a new run.
  const from = total < seen ? 0 : seen;
  return { text: serial.text.slice(Math.max(0, from - serial.dropped)), seen: total };
}

async function answer(ask: Ask, command: Command) {
  const reply: Reply = await ask(command);
  if (reply.result === "failed") throw new Error(`${reply.error.message} ${reply.error.next_step}`);
  return reply.answer;
}

export function useAppLink(
  projectId: ProjectId | undefined,
  project: Project | undefined,
  ask: Ask,
  twin: () => TwinStore,
  /** Without a preview there is no page to join. */
  off: boolean,
) {
  const [to, setTo] = useState<Target>();
  const [lines, setLines] = useState<Line[]>([]);
  const [problem, setProblem] = useState<string>();
  const [baud, setBaud] = useState<number>();
  const [ports, setPorts] = useState<BoardPort[]>();
  const speed = useRef<number>(undefined);
  const made = useRef(twin);
  made.current = twin;

  const failed = useCallback((why: unknown) => {
    setProblem(why instanceof Error ? why.message : String(why));
    setTo(undefined);
  }, []);

  // So that a stopped preview lets the run and the port go.
  useEffect(() => {
    if (off) setTo(undefined);
  }, [off]);

  // A change to the records ends the run, as everywhere else.
  useEffect(() => {
    if (to?.kind === "simulation" && project) made.current().use(project);
  }, [to, project]);

  useEffect(() => {
    if (!to || !projectId) return;
    let over = false;
    let timer: ReturnType<typeof setTimeout>;
    // A real board has the computer's own camera, so a simulated one is put away.
    let forPage = to.kind === "board" ? "\0cams:[]\0" : "";
    let after = 0;
    let seen = 0;
    let end = () => {};
    /** The speed at which the real board is listened to. */
    let listened = 0;
    async function listen(port: string, baud: number) {
      const begun = await answer(ask, {
        command: "listen_board",
        args: { project_id: projectId as ProjectId, port, baud },
      });
      after = begun.answer === "said" ? begun.value.next : 0;
      listened = baud;
      setBaud(baud);
    }
    const fromBoard = (text: string) => {
      forPage += text;
      setLines((l) => said(l, "board", text));
    };
    async function begin() {
      // What the page said before anyone listened is not sent late.
      const first = await answer(ask, {
        command: "preview_serial",
        args: { project_id: projectId as ProjectId, tell: "" },
      });
      if (first.answer === "app_serial") speed.current = first.value.baud;
      if (to?.kind === "board") {
        await listen(to.port, speed.current ?? 9600);
        end = () => void ask({ command: "leave_board" }).catch(() => {});
      } else {
        const store = made.current();
        const unwatch = store.watch();
        const unhear = store.onFrame(() => {
          const serial = store.getState().frame?.serial;
          if (!serial) return;
          const heard = heardSince(serial, seen);
          seen = heard.seen;
          if (heard.text) fromBoard(heard.text);
        });
        end = () => {
          unhear();
          store.pause();
          unwatch();
        };
        if (!store.getState().simulation) throw new Error("Set up a run in the Run panel first.");
        await store.takeOver();
      }
      if (over) end();
    }
    /** Where the simulated camera looks, for the page's pretend one. Said each time, as a page may load again. */
    // What the simulated product's cameras see: said when it changes, and now and then for a page that loaded since.
    let sent = -1;
    let beats = 0;
    const camera = () => {
      if (to?.kind !== "simulation") return "";
      const feed = feedOf(made.current());
      beats += 1;
      if (feed.version === sent && beats % (1_000 / EVERY_MS) !== 0) return "";
      sent = feed.version;
      const pictures = feed.pictures.map(({ id, name, canvas }) => ({
        id,
        name,
        url: canvas.toDataURL("image/jpeg", 0.6),
      }));
      // Said empty too, so a page lets go of a camera the product no longer has.
      return `\0cams:${JSON.stringify(pictures)}\0`;
    };
    async function pump() {
      const tell = camera() + forPage;
      forPage = "";
      const got = await answer(ask, { command: "preview_serial", args: { project_id: projectId as ProjectId, tell } });
      if (over || got.answer !== "app_serial") return;
      const { baud, text } = got.value;
      speed.current = baud;
      if (to?.kind === "board") {
        // The page opened its port at another speed than the board is listened at.
        if (baud !== undefined && baud !== listened) await listen(to.port, baud);
        if (over) return;
        if (text) await answer(ask, { command: "say_board", args: { project_id: projectId as ProjectId, text } });
        const heard = await answer(ask, { command: "read_board", args: { after } });
        if (over || heard.answer !== "said") return;
        after = heard.value.next;
        if (heard.value.text) fromBoard(heard.value.text);
        if (!heard.value.port) throw new Error(heard.value.problem ?? "openform stopped listening to the board.");
      } else if (text) {
        const store = made.current();
        const board = store.getState().simulation?.boards[0]?.instance_id;
        // A press in the app during the demo makes the run the user's.
        if (board && !store.getState().manual) await store.takeOver();
        if (board && !over) store.say(board, text);
      }
      if (text) setLines((l) => said(l, "app", text));
      if (!over) timer = setTimeout(() => void pump().catch(failed), EVERY_MS);
    }
    setLines([]);
    setProblem(undefined);
    begin()
      .then(() => (over ? undefined : pump()))
      .catch(failed);
    return () => {
      over = true;
      clearTimeout(timer);
      end();
    };
  }, [to, projectId, ask, failed]);

  return {
    to,
    lines,
    problem,
    /** The speed at which a real board is listened to. */
    baud: to?.kind === "board" ? baud : undefined,
    ports,
    connect: setTo,
    /** The simulated board from its start, so that an app that is opened finds nothing moved. */
    fresh() {
      made.current().reset();
      setTo({ kind: "simulation" });
    },
    async findBoards() {
      try {
        const got = await answer(ask, { command: "list_board_ports" });
        if (got.answer === "board_ports") setPorts(got.value.filter((port) => !port.drive));
      } catch (why) {
        failed(why);
      }
    },
  };
}
