// Stands in for the desktop shell in a browser: the same requests and replies,
// built from the contracts' samples. The real core is checked by `pnpm smoke`.
import type { Page } from "@playwright/test";
import { example } from "../../../../crates/contracts/ts/example";
import type { Buying, Event, Notice, OpenedProject, ReadOnlyReason } from "../../../../crates/contracts/ts/generated";
import { replies } from "../../../../crates/contracts/ts/samples";
import { sampleEvents } from "../../../../packages/crew/demo/sample-events";

const sample = replies.flatMap((r) =>
  r.result === "done" && r.answer.answer === "project" ? [r.answer.value] : [],
)[0];
if (!sample) throw new Error("the contracts have no sample project");

export interface Core {
  /** Makes every save fail, as a full disk would. */
  diskFull?: boolean;
  /**
   * Whether this core keeps events: all of the sample from the start, or none until `fake.happen()`.
   * With a list, it holds those and lets a session be stopped.
   */
  events?: "all" | "live" | Partial<Event>[];
  /** Opens the example project, which has parts, joints and a saved run. */
  example?: boolean;
  readOnly?: ReadOnlyReason;
  /** What the core answers about buying. */
  buying?: Buying;
}

/** What a test can change while the app runs, as `window.fake`. */
export interface Switches {
  /** Another window has taken the project: saves fail, and it reads as read only. */
  locked: boolean;
  /** Saves are written, and their replies never arrive. */
  loseReplies: boolean;
  /** The next save finds another program's change, and tells of a kept version once. */
  outside: Notice | undefined;
  /** Makes the sample events happen now, and tells the page in batches. */
  happen: () => void;
  /** Sends the page a batch that a test made up. */
  tell: (batch: unknown) => void;
}

export async function fakeCore(page: Page, core: Core = {}) {
  const opened = {
    ...sample,
    ...(core.example && { project: example }),
    folder: "/work/desk-arm",
    notices: [],
    access: core.readOnly ? { mode: "read_only", why: core.readOnly } : { mode: "read_write" },
  } as OpenedProject;
  const kept = Array.isArray(core.events) ? core.events : core.events ? sampleEvents : undefined;
  const events = kept?.map((e) => ({ ...e, project_id: opened.project.manifest.id }));
  await page.addInitScript(
    ({ opened, events, live, stops, diskFull, buying }) => {
      const sent: { command: string; args?: unknown }[] = [];
      const fake: Switches = {
        locked: false,
        loseReplies: false,
        outside: undefined,
        happen: () => {},
        tell: () => {},
      };
      let index = 0;
      let kept = live ? 0 : (events?.length ?? 0);
      const callbacks = new Map<number, (message: unknown) => void>();
      const transformCallback = (callback: (message: unknown) => void) => {
        callbacks.set(callbacks.size + 1, callback);
        return callbacks.size;
      };
      let revision = 1;
      let kept_buying = buying ?? { tally: { lines: [], totals: [], unpriced: 0, gone: [], old: [], elsewhere: [] } };
      // biome-ignore lint/suspicious/noExplicitAny: a test reads whatever the app sent.
      const invoke = async (name: string, args: any) => {
        if (name === "pick_folder") return "/work/chosen";
        if (name === "projects_folder") return "/home/me/openform";
        if (name === "listen") {
          // What Tauri itself does with a channel: numbered messages to a callback.
          const heard = callbacks.get(args.batches.id);
          fake.tell = (batch) => heard?.({ index: index++, message: batch });
          fake.happen = () => {
            if (!events) return;
            const stream = { stream: "project", project_id: opened.project.manifest.id };
            while (kept < events.length) {
              const some = events.slice(kept, kept + 5);
              kept += some.length;
              heard?.({ index: index++, message: { stream, events: some, head: kept } });
            }
          };
          return null;
        }
        if (name !== "request") {
          sent.push({ command: name, args });
          return null;
        }
        const request = args.request;
        sent.push({ command: request.command, args: request.args });
        const done = (answer: unknown) => ({ command_id: request.command_id, result: "done", answer });
        const failed = (error: object) => ({ command_id: request.command_id, result: "failed", error });
        const project = () =>
          done({
            answer: "project",
            value: {
              ...structuredClone(opened),
              revisions: [{ target: { record: "brief" }, revision: `r${revision}` }],
              access: fake.locked ? { mode: "read_only", why: { reason: "open_elsewhere" } } : opened.access,
            },
          });
        switch (request.command) {
          case "about":
            return done({ answer: "about", value: { version: "0.1.0", schema_version: 2 } });
          case "create_project":
          case "open_project":
            return project();
          case "change_project": {
            if (diskFull)
              return failed({ code: "disk_full", message: "The disk is full.", next_step: "Free some space." });
            if (fake.locked)
              return failed({
                code: "read_only",
                message: "Another window has this project.",
                next_step: "Close it there.",
              });
            const [edit] = request.args.edits;
            if (edit.record.record === "requirement") {
              const list = opened.project.requirements;
              const now = list.find((r) => r.id === edit.record.value.id);
              if (now && edit.based_on !== `q-${now.text}`)
                return failed({
                  code: "conflict",
                  message: "It changed.",
                  next_step: "Read it again.",
                  conflicts: [
                    {
                      target: { record: "requirement", id: now.id },
                      now: { record: { record: "requirement", value: now }, revision: `q-${now.text}` },
                    },
                  ],
                });
              if (now) Object.assign(now, edit.record.value);
              else list.push(edit.record.value);
            }
            const lists: Record<string, "materials" | "parts" | "instances" | "joints"> = {
              material: "materials",
              part: "parts",
              instance: "instances",
              joint: "joints",
            };
            if (lists[edit.record.record]) {
              for (const { record } of request.args.edits) {
                // biome-ignore lint/suspicious/noExplicitAny: whichever kind of record it is.
                const list = opened.project[lists[record.record] as "parts"] as any[];
                const at = list.findIndex((r) => r.id === record.value.id);
                if (at < 0) list.push(record.value);
                else list[at] = record.value;
              }
            }
            if (edit.record.record === "brief") {
              if (edit.based_on !== undefined && edit.based_on !== `r${revision}`)
                return failed({
                  code: "conflict",
                  message: "It changed.",
                  next_step: "Read it again.",
                  conflicts: [
                    {
                      target: { record: "brief" },
                      now: { record: { record: "brief", value: opened.project.brief }, revision: `r${revision}` },
                    },
                  ],
                });
              opened.project.brief = edit.record.value;
              revision += 1;
            }
            if (fake.loseReplies) return new Promise(() => {});
            const notice = fake.outside;
            fake.outside = undefined;
            return done({
              answer: "changed",
              value: {
                changes: [{ target: edit.record, revision: `r${revision}` }],
                outside: notice ? [{ target: { record: "name" }, revision: "n2" }] : [],
                notices: notice ? [notice] : [],
              },
            });
          }
          case "start_session":
          case "resume_session":
          case "prompt":
          case "answer":
          case "stop": {
            if (stops && request.command === "stop") return done({ answer: "done" });
            // biome-ignore lint/suspicious/noExplicitAny: set by the test that wants agents.
            const agent = (window as any).openformAgent;
            if (!agent) break;
            if (agent.hang === request.command) return new Promise(() => {});
            if (agent.refuse === request.command)
              return failed({
                code: "internal",
                message: "The agent program did not answer.",
                next_step: "Try again.",
              });
            if (request.command === "start_session") return done({ answer: "session", value: "ses-1" });
            if (request.command === "prompt") return done({ answer: "turn", value: "turn-1" });
            return done({ answer: "done" });
          }
          case "read_buying":
            return done({ answer: "buying", value: kept_buying });
          case "save_buying":
            // The core does the sum. Here only the list is kept, and the sum that the test gave.
            kept_buying = { ...kept_buying, list: request.args.list, revision: `b${++revision}` };
            return done({ answer: "buying", value: kept_buying });
          case "read_result":
          case "read_shapes": {
            // biome-ignore lint/suspicious/noExplicitAny: set by the test that gives firmware or shapes.
            const given = (window as any).openformSupply;
            if (request.command === "read_shapes") {
              const shapes = Object.entries(given?.shapes ?? {}).map(([part_id, solids]) => ({
                part_id,
                shape:
                  typeof solids === "string"
                    ? { read: "failed", why: solids }
                    : {
                        read: "done",
                        result: { artifact_id: `shape-${part_id}`, version: 1 },
                        solids,
                        ...(!given?.rough?.includes(part_id) && { past_mm: 0.02, mesh_mm: 0.02 }),
                      },
              }));
              return done({ answer: "shapes", value: shapes });
            }
            if (given?.broken || !given?.hex)
              return failed({ code: "damaged", message: given?.broken ?? "There is no firmware.", next_step: "" });
            return done({ answer: "file", value: { as: "text", content: given.hex } });
          }
          case "close_project":
            return done({ answer: "done" });
          case "read_events":
            if (events) {
              const { stream, after } = request.args;
              return done({
                answer: "events",
                value: { stream, events: events.slice(0, kept).filter((e) => (e.sequence ?? 0) > after), head: kept },
              });
            }
        }
        return failed({ code: "not_supported", message: "openform cannot do that yet.", next_step: "Wait." });
      };
      Object.assign(window, { __TAURI_INTERNALS__: { invoke, transformCallback }, sent, fake });
    },
    {
      opened,
      events,
      live: core.events === "live",
      stops: Array.isArray(core.events),
      diskFull: core.diskFull === true,
      buying: core.buying,
    },
  );
}

export const set = (page: Page, switches: Partial<Switches>) =>
  page.evaluate((switches) => Object.assign((window as unknown as { fake: Switches }).fake, switches), switches);

export const sent = (page: Page, command: string) =>
  page.evaluate(
    (command) =>
      (window as unknown as { sent: { command: string; args?: unknown }[] }).sent.filter((s) => s.command === command),
    command,
  );
