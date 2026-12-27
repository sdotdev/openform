// Stands in for the desktop shell in a browser: the same requests and replies,
// built from the contracts' samples. The real core is checked by `pnpm smoke`.
import type { Page } from "@playwright/test";
import type { OpenedProject, ReadOnlyReason } from "../../../../crates/contracts/ts/generated";
import { replies } from "../../../../crates/contracts/ts/samples";
import { sampleEvents } from "../../../../packages/crew/demo/sample-events";

const sample = replies.flatMap((r) =>
  r.result === "done" && r.answer.answer === "project" ? [r.answer.value] : [],
)[0];
if (!sample) throw new Error("the contracts have no sample project");

export interface Core {
  /** Whether this core keeps events, as 1.2 will. */
  events?: boolean;
  readOnly?: ReadOnlyReason;
}

export async function fakeCore(page: Page, core: Core = {}) {
  const opened = {
    ...sample,
    folder: "/work/desk-arm",
    notices: [],
    access: core.readOnly ? { mode: "read_only", why: core.readOnly } : { mode: "read_write" },
  } as OpenedProject;
  const events = core.events ? sampleEvents.map((e) => ({ ...e, project_id: opened.project.manifest.id })) : undefined;
  await page.addInitScript(
    ({ opened, events }) => {
      const sent: { command: string; args?: unknown }[] = [];
      let revision = 1;
      // biome-ignore lint/suspicious/noExplicitAny: a test reads whatever the app sent.
      const invoke = async (name: string, args: { request?: { command_id: string; command: string; args?: any } }) => {
        if (name === "pick_folder") return "/work/chosen";
        const request = args.request;
        if (!request) throw new Error("no request");
        sent.push({ command: request.command, args: request.args });
        const done = (answer: unknown) => ({ command_id: request.command_id, result: "done", answer });
        const project = () => done({ answer: "project", value: opened });
        switch (request.command) {
          case "about":
            return done({ answer: "about", value: { version: "0.1.0", schema_version: 2 } });
          case "create_project":
            return project();
          case "open_project":
            return project();
          case "change_project": {
            for (const edit of request.args.edits)
              if (edit.record?.record === "brief") opened.project.brief = edit.record.value;
            revision += 1;
            return done({
              answer: "changed",
              value: {
                changes: [{ target: { record: "brief" }, revision: `r${revision}` }],
                outside: [],
                notices: [],
              },
            });
          }
          case "close_project":
            return done({ answer: "done" });
          case "read_events":
            if (events) {
              const { stream, after } = request.args;
              return done({
                answer: "events",
                value: { stream, events: events.filter((e) => e.sequence > after), head: events.length },
              });
            }
        }
        return {
          command_id: request.command_id,
          result: "failed",
          error: { code: "not_supported", message: "openform cannot do that yet.", next_step: "Wait for an update." },
        };
      };
      Object.assign(window, { __TAURI_INTERNALS__: { invoke }, sent });
    },
    { opened, events },
  );
}

export const sent = (page: Page, command: string) =>
  page.evaluate(
    (command) =>
      (window as unknown as { sent: { command: string; args?: unknown }[] }).sent.filter((s) => s.command === command),
    command,
  );
