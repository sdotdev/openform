// Stands in for the desktop shell in a browser: the same requests and replies,
// built from the contracts' samples. The real core is checked by `pnpm smoke`.
import type { Page } from "@playwright/test";
import { example } from "../../../../crates/contracts/ts/example";
import type {
  AgentList,
  Answer,
  Artifact,
  Buying,
  Command,
  CommandError,
  ConnectionSetup,
  DescribedAgent,
  Dossier,
  Event,
  FirmwareBuild,
  Instance,
  Notice,
  OpenedProject,
  Part,
  Project,
  ReadOnlyReason,
  SkillReview,
  Skills,
  SourceRef,
  Wire,
} from "../../../../crates/contracts/ts/generated";
import { replies } from "../../../../crates/contracts/ts/samples";
import { sampleEvents } from "../../../../packages/crew/demo/sample-events";
import { usual } from "./fake-connections";

const sample = replies.flatMap((r) =>
  r.result === "done" && r.answer.answer === "project" ? [r.answer.value] : [],
)[0];
if (!sample) throw new Error("the contracts have no sample project");

export interface Extra {
  parts: Part[];
  instances?: Instance[];
  artifacts: Artifact[];
  /** What is in the files, by SHA-256. */
  contents: Record<string, { as: "text" | "base64"; content: string }>;
  dossier?: Dossier;
}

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
  /** Records and files that the example has besides. A part takes the place of the one with its id. */
  extra?: Extra;
  /** Changes the project before it is opened. */
  change?: (project: Project) => Project;
  /** The wires of the example, in place of its own: the ids of piece and pin at both ends. */
  wires?: Wire[];
  /** What the core answers about buying. */
  buying?: Buying;
  /** Why the shell would not open a link. */
  notOpened?: string;
  /** The programs on this computer that a file can be opened in. */
  programs?: string[];
  /** No piece has a place yet, whatever is saved. */
  unplaced?: boolean;
  /** Opens a project with nothing made in it yet. */
  empty?: boolean;
  /** What the core answers to a build of the firmware. */
  build?: FirmwareBuild;
  /** The first build finds no compiler. */
  noCompiler?: boolean;
  replies?: Replies;
  /** Which way is up in the project. */
  up?: [number, number, number];
  /** The computer does not say where projects go, or says it a second later. */
  noPlace?: boolean | "late";
  /** The screen that asks who helps, as on a first start. */
  firstRun?: boolean;
  /** Each folder has a project of its own, named after it. Without it all have the same. */
  many?: boolean;
}

/** What a test has the core say to a command: answers one after the other, and the last one from then on. */
export type Replies = Partial<Record<Command["command"], (Answer | CommandError)[]>>;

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
  replies: Replies;
}

declare global {
  interface Window {
    /** Agents that openform does not know: the list, and what is said of each. */
    openformAgents?: {
      list: AgentList;
      about: Record<string, DescribedAgent>;
      /** The list was fetched before. */
      open?: boolean;
      /** What the user read is no longer so. */
      refuse?: boolean;
    };
    openformConnections?: {
      list: ConnectionSetup[];
      /** The events of openform's own stream. */
      app: Partial<Event>[];
      /** The command that fails. */
      refuse?: string;
      /** The list is never answered. */
      hang?: boolean;
    };
    /** The user's own skills, and what each folder holds. */
    openformSkills?: Skills & { folders: Record<string, SkillReview> };
  }
}

export async function fakeCore(page: Page, core: Core = {}) {
  const opened = {
    ...sample,
    ...(core.example && { project: example }),
    folder: "/work/desk-arm",
    notices: [],
    access: core.readOnly ? { mode: "read_only", why: core.readOnly } : { mode: "read_write" },
  } as OpenedProject;
  if (core.extra) {
    const { parts, artifacts, instances = [] } = core.extra;
    opened.project = {
      ...opened.project,
      parts: opened.project.parts.map((part) => parts.find(({ id }) => id === part.id) ?? part),
      instances: opened.project.instances.map((i) => instances.find(({ id }) => id === i.id) ?? i),
      artifacts: [...opened.project.artifacts, ...artifacts],
      ...(core.extra.dossier && { dossier: core.extra.dossier }),
    };
  }
  if (core.change) opened.project = core.change(opened.project);
  if (core.wires) opened.project = { ...opened.project, wires: core.wires };
  if (core.empty) {
    opened.project = {
      ...opened.project,
      parts: [],
      materials: [],
      instances: [],
      joints: [],
      wires: [],
      friction: [],
    };
    opened.project = { ...opened.project, tasks: [], simulations: [], artifacts: [] };
  }
  if (core.up) {
    opened.project = { ...opened.project, manifest: { ...opened.project.manifest, up: core.up } };
  }
  const kept = Array.isArray(core.events) ? core.events : core.events ? sampleEvents : undefined;
  const events = kept?.map((e) => ({ ...e, project_id: opened.project.manifest.id }));
  await page.addInitScript(
    ({
      opened,
      events,
      live,
      stops,
      diskFull,
      buying,
      usual,
      notOpened,
      extra,
      replies,
      unplaced,
      noPlace,
      firstRun,
      programs,
      many,
      build,
      noCompiler,
    }) => {
      // Tests begin after the first screen, unless they are about it.
      try {
        if (!firstRun) localStorage.setItem("openform.ai-picked", "1");
      } catch {
        // Refused storage: the app then does not ask.
      }
      // A test that set its own before this keeps it.
      const ai = window.openformConnections ?? { list: usual, app: [] };
      window.openformConnections = ai;
      const others = window.openformAgents ?? { list: { source: "", agents: [], left_out: [] }, about: {} };
      const skills = window.openformSkills ?? { kept: [], found: [], folders: {} };
      window.openformSkills = skills;
      const sent: { command: string; args?: unknown }[] = [];
      const fake: Switches = {
        locked: false,
        loseReplies: false,
        outside: undefined,
        happen: () => {},
        tell: () => {},
        replies,
      };
      let index = 0;
      let kept = live ? 0 : (events?.length ?? 0);
      const callbacks = new Map<number, (message: unknown) => void>();
      const transformCallback = (callback: (message: unknown) => void) => {
        callbacks.set(callbacks.size + 1, callback);
        return callbacks.size;
      };
      let revision = 1;
      const firstRead = new Map<string, string>();
      const first = many && structuredClone(opened);
      const all = new Map([[opened.project.manifest.id, { opened, revision }]]);
      /** The project that a request is about is the one that is answered for. */
      const turnTo = (id: string) => {
        const next = all.get(id);
        if (!next || next.opened === opened) return;
        all.set(opened.project.manifest.id, { opened, revision });
        ({ opened, revision } = next);
      };
      const contents = new Map<string, { as: string; content: string }>(Object.entries(extra));
      // A record holds the newest version only.
      const older = new Map<string, (typeof opened.project.artifacts)[number]["latest"][]>();
      const versionsOf = (id: string) => {
        const latest = opened.project.artifacts.find((a) => a.id === id)?.latest;
        return latest ? [...(older.get(id) ?? []), latest] : [];
      };
      const contentOf = (at: { artifact_id: string; version: number }, is: (path: string) => boolean) => {
        const version = versionsOf(at.artifact_id)[at.version - 1];
        return contents.get(version?.files.find((f) => is(f.path))?.sha256 ?? "");
      };
      const lists: Record<
        string,
        "materials" | "parts" | "instances" | "joints" | "wires" | "simulations" | "artifacts" | "tasks"
      > = {
        material: "materials",
        part: "parts",
        instance: "instances",
        joint: "joints",
        wire: "wires",
        simulation: "simulations",
        artifact: "artifacts",
        task: "tasks",
      };
      let kept_brand: { file?: unknown; revision?: string } = {};
      // What a test set as the files in `steps/`, and what was ticked here.
      const marks: Record<string, object> = {};
      const photos: Record<string, string> = {};
      let photo_count = 0;
      const read_guide = () => {
        const set = (window as { openformSteps?: { steps: { id: string }[]; gaps: string[] } }).openformSteps;
        return { steps: (set?.steps ?? []).map((s) => ({ ...s, ...marks[s.id] })), gaps: set?.gaps ?? [] };
      };
      let kept_buying = buying ?? { tally: { lines: [], totals: [], unpriced: 0, gone: [], old: [], elsewhere: [] } };
      // biome-ignore lint/suspicious/noExplicitAny: a test reads whatever the app sent.
      const invoke = async (name: string, args: any) => {
        if (name === "pick_folder") return "/work/chosen";
        if (name === "projects_folder" && noPlace === true) throw "There is no such folder.";
        if (name === "projects_folder" && noPlace) await new Promise((done) => setTimeout(done, 1000));
        if (name === "projects_folder") return "/home/me/openform";
        // No agent asks anything of the fake core.
        if (name === "next_question") return new Promise(() => {});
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
        if (name !== "request" && name !== "view_request") {
          sent.push({ command: name, args });
          if (name === "open_offer" && notOpened) throw notOpened;
          if (name === "programs_here") return (programs ?? []).map((program) => [program, null]);
          if (name === "open_in") return "Sent to the program.";
          return null;
        }
        const request = args.request;
        sent.push({ command: request.command, args: request.args });
        if (first) {
          const { folder, project_id, stream } = request.args ?? {};
          const id = folder ? `project-${folder}` : (project_id ?? stream?.project_id);
          if (folder && !all.has(id)) {
            const made = structuredClone(first);
            const name = request.args.name ?? folder;
            made.project.manifest = { ...made.project.manifest, id, name };
            all.set(id, { opened: { ...made, folder }, revision: 1 });
          }
          if (id) turnTo(id);
        }
        const done = (answer: unknown) => ({ command_id: request.command_id, result: "done", answer });
        const failed = (error: object) => ({ command_id: request.command_id, result: "failed", error });
        /** Its name while it is as it was first read, and another one once it is not. */
        const revisionOf = (record: string, value: { id: string }) => {
          const [name, now] = [`${record}-${value.id}`, JSON.stringify(value)];
          const first = firstRead.get(name) ?? now;
          firstRead.set(name, first);
          return now === first ? name : `${name}-${now}`;
        };
        const project = () => {
          if (unplaced)
            for (const piece of opened.project.instances) piece.place = { state: "unknown", reason: "Not placed yet." };
          return done({
            answer: "project",
            value: {
              ...structuredClone(opened),
              revisions: [
                { target: { record: "brief" }, revision: `r${revision}` },
                ...(opened.project.dossier
                  ? [{ target: { record: "dossier" }, revision: `d-${JSON.stringify(opened.project.dossier)}` }]
                  : []),
                ...opened.project.requirements.map((r) => ({
                  target: { record: "requirement", id: r.id },
                  revision: `q-${r.text}`,
                })),
                ...Object.entries(lists).flatMap(([record, list]) =>
                  opened.project[list].map((value) => ({
                    target: { record, id: value.id },
                    revision: revisionOf(record, value),
                  })),
                ),
              ],
              access: fake.locked ? { mode: "read_only", why: { reason: "open_elsewhere" } } : opened.access,
            },
          });
        };
        const sha256Of = async (bytes: Uint8Array<ArrayBuffer>) =>
          [...new Uint8Array(await crypto.subtle.digest("SHA-256", bytes))]
            .map((b) => b.toString(16).padStart(2, "0"))
            .join("");
        const revisionNow = async (source: SourceRef) => {
          if (source.from === "file") return undefined;
          if (source.from === "artifact") {
            const files = opened.project.artifacts.find((a) => a.id === source.artifact_id)?.latest.files;
            return sha256Of(new TextEncoder().encode(files?.map((f) => `${f.sha256} ${f.path}\n`).join("")));
          }
          const { target, fields } = source;
          if (!("id" in target)) return target.record;
          const list = lists[target.record];
          // biome-ignore lint/suspicious/noExplicitAny: whichever kind of record it is.
          const now = (list ? (opened.project[list] as any[]) : []).find((r) => r.id === target.id);
          if (!fields.length) return now ? revisionOf(target.record, now) : `${target.record}-${target.id}`;
          return JSON.stringify(fields.map((field) => now?.[field]));
        };
        const changed = () => done({ answer: "changed", value: { changes: [], outside: [], notices: [] } });
        const given = fake.replies[request.command as Command["command"]];
        const next = given && given.length > 1 ? given.shift() : given?.[0];
        if (next) return "code" in next ? failed(next) : done(next);
        switch (request.command) {
          case "build_firmware":
            if (noCompiler) {
              noCompiler = false;
              return failed({ code: "not_found", message: "The compiler is not here.", next_step: "Download it." });
            }
            return done({ answer: "built", value: build });
          case "read_build":
            return done({ answer: "building", value: null });
          case "about":
            return done({ answer: "about", value: { version: "0.1.0", schema_version: 2 } });
          case "create_project":
          case "create_example":
          case "open_project":
            return project();
          case "delete_project":
            return done({ answer: "done" });
          case "change_project": {
            // biome-ignore lint/suspicious/noExplicitAny: set by a test that wants some saves to fail.
            const no = window as any;
            // Held until the test calls `releaseChange()`.
            if (no.holdChange) await new Promise<void>((release) => Object.assign(no, { releaseChange: release }));
            const removes = request.args.edits.some((e: { edit: string }) => e.edit === "remove");
            if (removes ? no.refuseRemove : no.refuseChange)
              return failed({ code: "disk_full", message: "The disk is full.", next_step: "Free some space." });
            if (diskFull)
              return failed({ code: "disk_full", message: "The disk is full.", next_step: "Free some space." });
            if (fake.locked)
              return failed({
                code: "read_only",
                message: "Another window has this project.",
                next_step: "Close it there.",
              });
            const writes = request.args.edits.filter((e: { edit: string }) => e.edit !== "remove");
            for (const { edit: kind, target, record } of request.args.edits) {
              if (kind === "remove" && target.record === "requirement")
                opened.project.requirements = opened.project.requirements.filter((r) => r.id !== target.id);
              if (kind === "remove" && target.record === "dossier") delete opened.project.dossier;
              if (record?.record === "dossier") opened.project.dossier = record.value;
              if (record?.record === "software")
                opened.project.manifest = { ...opened.project.manifest, software: record.value };
            }
            const [edit] = writes;
            for (const { edit: kind, target } of request.args.edits) {
              if (kind !== "remove") continue;
              const list = lists[target.record];
              if (list)
                opened.project[list] = (opened.project[list] as { id: string }[]).filter(
                  (r) => r.id !== target.id,
                ) as never;
            }
            if (!writes.length || edit.record.record === "software") return changed();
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
            // Requirements that come along with something else.
            for (const { record } of request.args.edits.slice(1)) {
              if (record?.record !== "requirement") continue;
              const at = opened.project.requirements.findIndex((r) => r.id === record.value.id);
              if (at < 0) opened.project.requirements.push(record.value);
              else opened.project.requirements[at] = record.value;
            }
            // One change may hold records of several kinds.
            for (const { record } of request.args.edits.filter(
              (e: { record?: { record: string } }) => e.record && lists[e.record.record],
            )) {
              // biome-ignore lint/suspicious/noExplicitAny: whichever kind of record it is.
              const list = opened.project[lists[record.record] as "parts"] as any[];
              const at = list.findIndex((r) => r.id === record.value.id);
              if (at < 0) list.push(record.value);
              else list[at] = record.value;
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
          case "look_up_sources":
            return done({
              answer: "sources",
              value: await Promise.all(
                request.args.sources.map(async (source: SourceRef) => ({
                  source,
                  revision: await revisionNow(source),
                })),
              ),
            });
          case "save_result": {
            const { files, id, name, kind, about, tool, sources } = request.args.result;
            // biome-ignore lint/suspicious/noExplicitAny: set by a test that wants a save to fail.
            const refuse = (window as any).refuseResult;
            if (refuse && name.includes(refuse))
              return failed({ code: "disk_full", message: "The disk is full.", next_step: "Free some space." });
            const stored = [];
            for (const { path, content } of files) {
              const bytes =
                content.as === "text"
                  ? new TextEncoder().encode(content.content)
                  : Uint8Array.from(atob(content.content), (c) => c.charCodeAt(0));
              const sha256 = await sha256Of(bytes);
              contents.set(sha256, content);
              stored.push({ path, bytes: bytes.length, sha256 });
            }
            const past = versionsOf(id);
            older.set(id, past);
            const version = past.length + 1;
            const latest = {
              version,
              made_at: "2026-12-27T12:00:00Z",
              made_by: { by: "user" },
              tool,
              sources,
              files: stored,
            } as never;
            const artifact = opened.project.artifacts.find((a) => a.id === id);
            if (artifact) artifact.latest = latest;
            else opened.project.artifacts.push({ id, name, kind, about, latest });
            return done({
              answer: "saved",
              value: { result: { artifact_id: id, version }, changed: { changes: [], outside: [], notices: [] } },
            });
          }
          case "list_out_of_date":
            return done({
              answer: "out_of_date",
              value: (
                await Promise.all(
                  opened.project.artifacts.map(async (a) => {
                    const because = [];
                    for (const { source, revision } of a.latest.sources) {
                      if (source.from !== "file" && (await revisionNow(source)) !== revision)
                        because.push({ cause: "changed", source });
                    }
                    return because.length ? [{ artifact_id: a.id, because }] : [];
                  }),
                )
              ).flat(),
            });
          case "attach":
            // biome-ignore lint/suspicious/noExplicitAny: the fake reads it as sent.
            return done({ answer: "attached", value: `attachments/${(request as any).args.name}` });
          case "start_session":
          case "resume_session":
          case "prompt":
          case "add_to_turn":
          case "answer":
          case "stop": {
            if (stops && request.command === "stop") return done({ answer: "done" });
            // biome-ignore lint/suspicious/noExplicitAny: set by the test that wants agents.
            const agent = (window as any).openformAgent;
            if (!agent) break;
            if (agent.hang === request.command) return new Promise(() => {});
            // Held until the test calls `agent.release()`.
            if (agent.hold === request.command) await new Promise<void>((release) => Object.assign(agent, { release }));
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
          case "read_git":
          case "keep_in_git":
          case "save_state": {
            // biome-ignore lint/suspicious/noExplicitAny: set by the test that starts from another state.
            const w = window as any;
            if (w.gitRefuses && request.command !== "read_git") return failed(w.gitRefuses);
            w.git ??= { kept: { how: "no" }, left_out: [] };
            const commit = (subject: string) => ({ id: `c${++revision}`, subject, at: "2026-12-28T04:00:00Z" });
            if (request.command === "keep_in_git") {
              const name = request.args.name ?? w.git.kept.name ?? "openform";
              w.git = {
                newest: commit("Begin the history of Desk arm"),
                ...w.git,
                kept: { how: "by_openform", on: request.args.on, name },
              };
            } else if (request.command === "save_state" && !w.gitIsSame)
              w.git = { ...w.git, newest: commit(request.args.message), trouble: undefined };
            return done({ answer: "git", value: w.git });
          }
          case "list_set_aside":
          case "read_records":
          case "take_set_aside":
          case "drop_set_aside": {
            // biome-ignore lint/suspicious/noExplicitAny: set by the test that wants them.
            const aside = (window as any).openformAside;
            if (!aside) break;
            if (request.command === "list_set_aside") return done({ answer: "set_aside", value: aside.items });
            if (request.command === "read_records") {
              const brief = { record: { record: "brief", value: opened.project.brief }, revision: `r${revision}` };
              return done({ answer: "records", value: { records: [brief, ...aside.records], notices: [] } });
            }
            if (aside.refuse)
              return failed({
                code: "invalid",
                message: "That change cannot be saved: it does not fit.",
                next_step: "",
              });
            const at = aside.items.findIndex((i: { id: string }) => i.id === request.args.set_aside_id);
            const [item] = aside.items.splice(at, 1);
            if (request.command === "drop_set_aside") return done({ answer: "done" });
            if (item.target.record === "brief") {
              opened.project.brief = item.written.value;
              revision += 1;
            }
            return done({ answer: "changed", value: { changes: [], outside: [], notices: [] } });
          }
          case "find_offers":
            return done({ answer: "turn", value: "turn-1" });
          case "take_offers":
            return done({
              answer: "offers",
              value: { buying: kept_buying, added: 1, left_out: ["Example shop: its price could not be read."] },
            });
          case "read_guide":
            return done({ answer: "guide", value: read_guide() });
          case "read_step_photo":
            return done({ answer: "step_photo", value: photos[request.args.step_id] ?? null });
          case "mark_step": {
            const { step_id, done: ticked, note, photo } = request.args;
            const kept = marks[step_id] as { done?: boolean; note?: string; photo?: string } | undefined;
            marks[step_id] = {
              done: ticked ?? kept?.done ?? false,
              note: note ?? kept?.note ?? "",
              photo: photo === "" ? undefined : photo ? `p${++photo_count}` : kept?.photo,
            };
            if (photo) photos[step_id] = photo;
            return done({ answer: "guide", value: read_guide() });
          }
          case "read_brand": {
            // Set by a test to what another program wrote.
            const theirs = (fake as { theirBrand?: string }).theirBrand;
            if (theirs && kept_brand.file) {
              kept_brand = { file: { ...kept_brand.file, name: theirs }, revision: "theirs" };
            }
            return done({
              answer: "brand",
              value: { ...kept_brand, directions: (fake as { looks?: unknown[] }).looks ?? [], faults: [] },
            });
          }
          case "save_brand":
            kept_brand = { file: request.args.file, revision: `r${++revision}` };
            return done({
              answer: "brand",
              value: { ...kept_brand, directions: (fake as { looks?: unknown[] }).looks ?? [], faults: [] },
            });
          case "read_buying":
            // Set by a test to what another program wrote.
            kept_buying = (fake as { bought?: typeof kept_buying }).bought ?? kept_buying;
            return done({ answer: "buying", value: kept_buying });
          case "save_buying":
            // The core does the sum. Here only the list is kept, and the sum that the test gave.
            kept_buying = { ...kept_buying, list: request.args.list, revision: `b${++revision}` };
            return done({ answer: "buying", value: kept_buying });
          case "read_versions": {
            const { artifact_id, before = Number.POSITIVE_INFINITY, most } = request.args;
            const all = versionsOf(artifact_id).filter((v) => v.version < before);
            return done({ answer: "versions", value: all.reverse().slice(0, most) });
          }
          case "list_files": {
            const top = [
              { name: "firmware", path: "firmware", kind: "folder" },
              { name: "parts", path: "parts", kind: "folder" },
              { name: ".git", kind: "folder", withheld: "private" },
              { name: "README.md", path: "README.md", kind: "file", size: 74 },
              { name: "openform.json", path: "openform.json", kind: "file", size: 310 },
            ];
            const inside: Record<string, object[]> = {
              firmware: [
                { name: "arm.hex", path: "firmware/arm.hex", kind: "file", size: 2600 },
                { name: "arm.ino", path: "firmware/arm.ino", kind: "file", size: 180 },
              ],
              parts: [],
            };
            const folder = (request.args as { folder?: string }).folder;
            return done({ answer: "folder", value: { entries: folder ? (inside[folder] ?? []) : top, left_out: 0 } });
          }
          case "read_file":
          case "write_file": {
            const args = request.args as { path: string; text?: string; based_on?: string };
            const { path } = args;
            const plain = path.endsWith("long.ino")
              ? "int reading;\n".repeat(400)
              : path.endsWith(".ino")
                ? "#include <Servo.h>\n\nServo arm;\n\nvoid setup() {\n  arm.attach(9);\n}\n\nvoid loop() {\n  arm.write(digitalRead(2) ? 135 : 0);\n}\n"
                : "# Desk arm\n\nHolds a lamp, and moves it. Costs less than 30 EUR.\u202e\n";
            // What was saved, or what a test says another program wrote.
            // biome-ignore lint/suspicious/noExplicitAny: kept on the page, for tests to change.
            const kept_on_page = window as any;
            kept_on_page.openformDisk ??= {};
            const disk = kept_on_page.openformDisk as Record<string, string | null>;
            // `null` is a file that another program removed.
            // A project starts with no list of decisions.
            const none = disk[path] === null || (path === "decisions.md" && disk[path] === undefined);
            const there = none ? undefined : (disk[path] ?? plain);
            const revisionOf = (text: string) => `${text.length}:${text}`;
            if (request.command === "write_file") {
              if (args.based_on !== (there === undefined ? undefined : revisionOf(there))) {
                return failed({
                  code: "conflict",
                  message: "It was changed meanwhile.",
                  next_step: "Compare, then save again.",
                });
              }
              // A test can keep the answer back, to type while the save is on its way.
              await kept_on_page.openformSaving;
              disk[path] = args.text as string;
            }
            const text = request.command === "write_file" ? (args.text as string) : there;
            if (text === undefined) {
              return failed({
                code: "not_found",
                message: "There is nothing there.",
                next_step: "Choose another one.",
              });
            }
            const binary = path.endsWith(".hex");
            const kept = binary || path === "openform.json";
            return done({
              answer: "project_file",
              value: {
                path,
                size: text.length,
                ...(binary ? {} : { text }),
                binary,
                cut: false,
                cap: 1048576,
                ...(kept ? {} : { revision: revisionOf(text) }),
              },
            });
          }
          case "read_result":
          case "read_shapes": {
            // What the page saved itself comes first.
            if (request.command === "read_result") {
              const { result, path } = request.args;
              const content = contentOf(result, (p) => p === path);
              // biome-ignore lint/suspicious/noExplicitAny: set by a test that wants a file to be damaged.
              const damage = (window as any).damage;
              if (content && damage && path.endsWith(damage))
                return done({ answer: "file", value: { as: "base64", content: "AAAA" } });
              if (content) return done({ answer: "file", value: content });
            }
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
              for (const { id, about, latest } of opened.project.artifacts) {
                const result = { artifact_id: id, version: latest.version };
                const saved = contentOf(result, (p) => p.endsWith(".solids.json"));
                if (!saved || about?.record !== "part") continue;
                const { why_none, ...solids } = JSON.parse(saved.content);
                if (given?.rough?.includes(about.id)) delete solids.past_mm;
                const shape = why_none ? { read: "failed", why: why_none } : { read: "done", result, ...solids };
                shapes.push({ part_id: about.id, shape });
              }
              return done({ answer: "shapes", value: shapes });
            }
            if (given?.bin && request.command === "read_result" && request.args.path.endsWith(".bin"))
              return done({ answer: "file", value: { as: "base64", content: given.bin } });
            if (given?.broken || !given?.hex)
              return failed({ code: "damaged", message: given?.broken ?? "There is no firmware.", next_step: "" });
            return done({ answer: "file", value: { as: "text", content: given.hex } });
          }
          case "close_project":
            return done({ answer: "done" });
          case "read_preview":
          case "start_preview":
          case "stop_preview":
          case "pick_in_preview": {
            // biome-ignore lint/suspicious/noExplicitAny: a test sets it.
            const preview = (window as any).openformPreview as { available: boolean; state: object } | undefined;
            if (!preview) break;
            if (request.command === "start_preview") preview.state = { state: "starting" };
            if (request.command === "stop_preview") preview.state = { state: "off" };
            const theirs = (preview as { clicked_in?: string }).clicked_in ?? request.args.project_id;
            if (request.command === "pick_in_preview" && theirs === request.args.project_id)
              Object.assign(preview, { picking: request.args.on, picked: undefined });
            const { project_id } = request.args;
            const { clicked_in = project_id, ...value } = structuredClone(preview) as { clicked_in?: string };
            // Only the preview of one project was clicked in.
            const picked = clicked_in === project_id ? {} : { picked: undefined };
            return done({ answer: "preview", value: { project_id, ...value, ...picked } });
          }
          case "read_skills":
          case "keep_skill":
          case "choose_skill":
          case "remove_skill": {
            const { kept, found, folders } = skills;
            if (request.command === "keep_skill") {
              const review = folders[request.args.folder];
              if (review?.sha256 !== request.args.sha256)
                return failed({
                  code: "conflict",
                  message: "The skill's folder changed since you looked at it, so openform did not keep it.",
                  next_step: "Look at it again.",
                });
              if (!review) break;
              const { name, description } = review.skill;
              skills.kept = [
                ...kept.filter((k) => k.name !== name),
                {
                  name,
                  description,
                  sha256: review.sha256,
                  folder: review.folder,
                  kept_at: "2026-12-28T14:00:00Z",
                  on: request.args.project_id !== undefined,
                },
              ];
              skills.found = found.filter((f) => f.folder !== review.folder);
            } else if (request.command === "remove_skill") {
              skills.kept = kept.filter((k) => k.name !== request.args.name);
            } else if (request.command === "choose_skill") {
              for (const one of kept) if (one.name === request.args.name) one.on = request.args.on;
            }
            return done({ answer: "skills", value: structuredClone({ kept: skills.kept, found: skills.found }) });
          }
          case "look_at_skill": {
            const review = skills.folders[request.args.folder];
            if (review) return done({ answer: "skill", value: structuredClone(review) });
            return failed({
              code: "invalid",
              message: "openform cannot use this folder as a skill: it has no file with the name SKILL.md.",
              next_step: "Change it, or choose another folder.",
            });
          }
          case "read_skill":
            return done({
              answer: "skill",
              value: Object.values(skills.folders).find((r) => r.skill.name === request.args.name),
            });
          case "read_asking":
            return done({ answer: "asking", value: false });
          case "set_asking":
            return done({ answer: "done" });
          case "read_connections":
            if (ai.hang) return new Promise(() => {});
            return done({ answer: "connections", value: structuredClone(ai.list) });
          case "read_agent_list": {
            const { fetched, ...never } = others.list;
            const known = request.args.refresh || others.open;
            if (request.args.refresh) others.open = true;
            return done({ answer: "agent_list", value: known ? others.list : { ...never, agents: [] } });
          }
          case "describe_agent": {
            const { agent } = request.args;
            const told = others.about[agent.from === "list" ? agent.id : agent.name];
            if (!told) return failed({ code: "invalid", message: "It cannot be read.", next_step: "Check the path." });
            return done({ answer: "agent", value: told });
          }
          case "add_agent": {
            const told = Object.values(others.about).find((a) => a.fingerprint === request.args.fingerprint);
            if (!told || others.refuse)
              return failed({
                code: "not_allowed",
                message: "It is no longer as you read it.",
                next_step: "Read again.",
              });
            const facts = { ...ai.list[0]?.facts, asks_who_pays: false, can_sign_in: false, can_sign_out: false };
            const one = {
              ...ai.list[0],
              provider: told.provider,
              title: told.name,
              state: "not_checked",
              connected: false,
              facts,
            };
            ai.list.push(one as (typeof ai.list)[number]);
            return done({ answer: "done" });
          }
          case "remove_agent":
            ai.list = ai.list.filter((c) => c.provider !== request.args.provider);
            return done({ answer: "done" });
          case "check_connection":
          case "sign_in":
          case "sign_out":
          case "keep_key":
          case "forget_key":
          case "choose_connection": {
            if (ai.refuse === request.command)
              return failed({ code: "internal", message: "The program did not start.", next_step: "Try again." });
            const one = ai.list.find((c) => c.provider === request.args.provider);
            if (!one) break;
            if (request.command === "choose_connection") {
              one.choice = request.args.choice;
              one.state = one.choice.on ? "not_checked" : "off";
              delete one.check;
              delete one.busy;
            } else if (request.command === "keep_key") {
              one.key_since = "2026-12-27T14:00:00Z";
              delete one.check;
            } else if (request.command === "forget_key") {
              delete one.key_since;
              delete one.check;
            } else if (request.command === "sign_out") {
              one.state = "not_checked";
              delete one.check;
            } else {
              one.state = "ready";
              one.connected = true;
              one.check = {
                at: "2026-12-27T14:00:00Z",
                tested: true,
                account: "signed_in",
                ...(request.args.ask_ai && { reply: "ready" }),
              };
            }
            // As the core does: it tells of it in openform's own stream.
            const told = {
              event_id: `ev-${ai.app.length + 1}`,
              sequence: ai.app.length + 1,
              timestamp: "2026-12-27T14:00:00Z",
              source: "test",
              schema_version: 1,
              kind: "connection.changed",
              payload: { provider: one.provider },
            } as Partial<Event>;
            ai.app.push(told);
            fake.tell({ stream: { stream: "app" }, events: [told], previews: [], head: ai.app.length });
            return done({ answer: "done" });
          }
          case "read_events":
            // openform's own stream, apart from the project's.
            if (request.args.stream.stream === "app") {
              const some = ai.app.filter((e) => (e.sequence ?? 0) > request.args.after);
              return done({
                answer: "events",
                value: { stream: request.args.stream, events: some, head: ai.app.length },
              });
            }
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
      // As the shell does it: a view's window gets its project to look at only.
      // biome-ignore lint/suspicious/noExplicitAny: as `invoke` above.
      const asShell = async (name: string, args: any) => {
        const reply = await invoke(name, args);
        if (name !== "view_request" || args.request.command !== "open_project") return reply;
        const got = structuredClone(reply) as { answer?: { value: { access: object } } };
        if (got.answer) got.answer.value.access = { mode: "read_only", why: { reason: "open_elsewhere" } };
        return got;
      };
      Object.assign(window, { __TAURI_INTERNALS__: { invoke: asShell, transformCallback }, sent, fake });
    },
    {
      opened,
      events,
      live: core.events === "live",
      stops: Array.isArray(core.events),
      diskFull: core.diskFull === true,
      extra: core.extra?.contents ?? {},
      buying: core.buying,
      usual,
      notOpened: core.notOpened,
      replies: core.replies ?? {},
      unplaced: core.unplaced === true,
      build: core.build,
      noCompiler: core.noCompiler,
      firstRun: core.firstRun,
      programs: core.programs,
      many: core.many === true,
      noPlace: core.noPlace ?? false,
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
