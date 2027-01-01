// What an agent made goes into the project by itself, as soon as its answer has
// ended. The user takes out what they do not want, in the Brief or with Undo.

import type { CommandError, Dossier, Project, ProjectRecord, RecordRef } from "@openform/contracts";
import type { Cad } from "../cad/store";
import { keep, read } from "../own";
import type { Session } from "../session";
import type { SessionStore } from "../sessions/store";
import { visible } from "../sessions/visible";
import { providerName } from "../sessions/words";
import { newRequirements, planned, revisionsOf } from "./apply";
import { type Design, readParts, shownReply, type Writeup } from "./blocks";
import { asked } from "./briefing";
import { joined, turnChange } from "./changes";
import { anyGap, designRequest, type Gaps, stillMissing } from "./gaps";
import { changeAt, changeKey, keepChange } from "./kept-changes";

export interface Added {
  records: RecordRef[];
  /** Shapes that could not be made, each with why. */
  failed?: string[];
}

export const takenKey = (project: string, turn: string) => `openform.guide.${project}.${turn}`;

export function readAdded(key: string): Added | undefined {
  try {
    return JSON.parse(read(key)) as Added;
  } catch {
    return undefined;
  }
}

/** Whether any of what was added is still in the project. */
export const stillThere = (added: Added, revisions: Parameters<typeof revisionsOf>[1]) =>
  !added.records.length || Object.keys(revisionsOf(added.records, revisions)).length > 0;

// What the cards show: which answers are being taken in, and what went wrong.
const listeners = new Set<() => void>();
const busy = new Map<string, Promise<void>>();
const problems = new Map<string, CommandError>();
let version = 0;
const changed = () => {
  version += 1;
  for (const listener of listeners) listener();
};
export const listenTaking = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};
export const takingVersion = () => version;
export const isTaking = (key: string) => busy.has(key);
export const takingProblem = (key: string) => problems.get(key);

/** One at a time for each answer or card. */
function once(key: string, work: () => Promise<void>): Promise<void> {
  const running = busy.get(key);
  if (running) return running;
  problems.delete(key);
  const made = work()
    .catch((error) => {
      problems.set(key, {
        code: "internal",
        message: `openform could not add this: ${error instanceof Error ? error.message : error}`,
        next_step: "Try again, or ask the agent to repair it and tell it these words.",
      });
    })
    .finally(() => {
      busy.delete(key);
      changed();
    });
  busy.set(key, made);
  changed();
  return made;
}

/** Writes, and once more on top of what is there when somebody else was quicker. */
async function written(session: Session, records: () => ProjectRecord[]) {
  const refused = await session.write(records());
  return refused?.conflicts?.length ? session.write(records()) : refused;
}

const refsOf = (records: ProjectRecord[]) =>
  records.flatMap((r): RecordRef[] => {
    if (r.record === "dossier") return [{ record: "dossier" }];
    return typeof r.value === "object" && "id" in r.value ? [{ record: r.record, id: r.value.id } as RecordRef] : [];
  });

const writable = (session: Session) => {
  const { opened } = session.getState();
  return opened?.access.mode === "read_write" ? opened : undefined;
};

/** What a brief block writes: the Brief, and the requirements that are not there yet. */
export function briefRecords(block: Writeup, by: string, project: Pick<Project, "requirements">): ProjectRecord[] {
  const { kind, requirements, ...rest } = block;
  const value: Dossier = { ...rest, by };
  return [
    { record: "dossier", value },
    ...newRequirements(requirements, project).map(
      (r): ProjectRecord => ({ record: "requirement", value: { id: crypto.randomUUID(), ...r } }),
    ),
  ];
}

export function takeBrief(session: Session, block: Writeup, by: string, key: string): Promise<void> {
  return once(key, async () => {
    let records: ProjectRecord[] = [];
    const refused = await written(session, () => {
      records = briefRecords(block, by, writable(session)?.project ?? { requirements: [] });
      return records;
    });
    if (refused) return void problems.set(key, refused);
    keep(key, JSON.stringify({ records: refsOf(records) } satisfies Added));
  });
}

export function takeDesign(
  session: Session,
  cad: () => Promise<Cad | undefined>,
  design: Design,
  by: string,
  key: string,
): Promise<void> {
  return once(key, async () => {
    // Before anything is written, as a shape needs it.
    const made = await cad();
    const opened = writable(session);
    if (!made || !opened) return;
    let plan = planned(design, by, opened.project, () => crypto.randomUUID());
    if (!plan.records.length && !plan.shapes.length) {
      keep(key, JSON.stringify({ records: [] } satisfies Added));
      return;
    }
    const refused = await written(session, () => {
      plan = planned(design, by, writable(session)?.project ?? opened.project, () => crypto.randomUUID());
      return plan.records;
    });
    if (refused) return void problems.set(key, refused);
    const rewritten = new Set(refsOf(plan.before).map((r) => JSON.stringify(r)));
    const added: Added = { records: refsOf(plan.records).filter((r) => !rewritten.has(JSON.stringify(r))) };
    keep(key, JSON.stringify(added));
    // A product that nothing is written about yet gets the plan's one line.
    const { brief, opened: now } = session.getState();
    if (now && !now.project.dossier && !brief.text.trim() && !brief.theirs) {
      session.type(design.summary);
      await session.save();
    }
    const whys = await Promise.all(
      plan.shapes.map(async ({ partId, name, code, language }) => {
        const why = await made.shape(partId, code, language);
        return why && `${name}: ${why}`;
      }),
    );
    const failed = whys.filter((why) => why !== undefined);
    if (failed.length) keep(key, JSON.stringify({ ...added, failed } satisfies Added));
  });
}

/** The same on a press, which Undo under the answer takes back as well. */
export async function byHand(session: Session, turn: string, take: () => Promise<void>) {
  const before = session.getState().opened;
  await take();
  const after = session.getState().opened;
  const change = before && after && turnChange(before, after);
  if (!change) return;
  const key = changeKey(after.project.manifest.id, turn.split(".")[0] as string);
  keepChange(key, joined(changeAt(key), change));
}

/**
 * Takes in what an answer that has just ended holds. Only from a chat that
 * openform told how to hand things over, and only the brief and a design: what
 * changes a design that is there still waits for the user's press.
 */
export async function takeAnswer(
  session: Session,
  sessions: SessionStore,
  cad: () => Promise<Cad | undefined>,
  turn: string,
  recheck: (project: Project) => Promise<string[]>,
) {
  const project = session.getState().opened?.project.manifest.id;
  const from = sessions.getState().sessions.find((s) => s.turns.some((t) => t.id === turn));
  const found = from?.turns.find((t) => t.id === turn);
  if (!project || !from?.told || !found) return;
  const by = providerName(from.provider);
  /** The last design of this answer, and the shapes that could not be made. */
  let design: Design | undefined;
  const failed: string[] = [];
  let unread: string | undefined;
  for (const item of found.items) {
    if (item.kind !== "reply") continue;
    const parts = readParts(item.text.replace(/\r\n/g, "\n")).map((part) => shownReply(part, visible));
    for (const [n, { block, broken }] of parts.entries()) {
      unread ??= broken?.why;
      const key = takenKey(project, `${turn}.${item.block}${n ? `.${n}` : ""}`);
      if (readAdded(key)) continue;
      if (block?.kind === "brief") await takeBrief(session, block, by, key);
      if (block?.kind !== "design") continue;
      await takeDesign(session, cad, block, by, key);
      const added = readAdded(key);
      if (!added) continue;
      design = block;
      failed.push(...(added.failed ?? []));
    }
  }
  const now = session.getState().opened?.project;
  // openform's own two follow-ups are each sent once, not in answer to themselves.
  const prompt = asked(found.prompt).words;
  const checking = [CHECK, VERIFY, STILL].some((start) => prompt.startsWith(start));
  // Files or shapes that it changed itself count too.
  const ran = found.items.flatMap((i) => (i.kind === "tool" && i.outcome === "completed" ? [i] : []));
  // Not one that looked at its own last change already: another turn would only cost credits.
  const touched = ran.findLastIndex(changes) > ran.findLastIndex(looks);
  if (unread && !prompt.startsWith(UNREAD)) {
    return send(sessions, from.id, turn, `${UNREAD} ${unread}\nPlease write the whole block again.`);
  }
  if (!design || !now) {
    if (checking) return lookAgain();
    if (touched) send(sessions, from.id, turn, VERIFYING);
    return;
  }
  const gaps = stillMissing(design, now);
  if (anyGap(gaps) || failed.length) return askForRest(sessions, from.id, turn, project, gaps, failed);
  keep(`openform.gaps.${project}.${from.id}`, "");
  if (checking) return lookAgain();
  // The design is only in the model now, so this is the first time the agent can see it.
  if (design.parts.some((p) => p.at.length)) send(sessions, from.id, turn, CHECKING);

  /** The agent has had its say on its own work. openform now looks for itself. */
  async function lookAgain() {
    const open = session.getState().opened?.project;
    if (!open || open.manifest.id !== project || !from) return;
    const left = await recheck(open);
    // Only the ones in a row count: a later change gets its own two.
    const before = [...from.turns].reverse().findIndex((t) => !asked(t.prompt).words.startsWith(STILL));
    const repairs = before < 0 ? from.turns.length : before;
    const again =
      left.length > 0 &&
      repairs < MOST_REPAIRS &&
      send(
        sessions,
        from.id,
        turn,
        `${STILL}\n${left.slice(0, 20).join("\n")}\nRepair these, then say in one line what you did.`,
      );
    keep(leftKey(open.manifest.id), JSON.stringify({ turn, left, again, time: new Date().toISOString() }));
    changed();
  }
}

/** What openform's own check found after an agent's last repair. */
export interface Left {
  turn: string;
  left: string[];
  /** It was sent back to the agent. */
  again: boolean;
  time: string;
}
const leftKey = (project: string) => `openform.recheck.${project}`;
export function readLeft(project: string): Left | undefined {
  try {
    return JSON.parse(read(leftKey(project))) as Left;
  } catch {
    return undefined;
  }
}
/** Times that what still fails goes back to the agent. */
const MOST_REPAIRS = 2;
export const STILL = "openform checked again, and this still fails:";

const UNREAD = "openform could not read your block.";
export const CHECK = "openform has added your design.";
const CHECKING = `${CHECK} Check it once with your openform tools: "look" for a picture, "fit" for overlaps, "wiring" for the wires, "build" for firmware, "verify" for whether it stands and holds its joints, and "check" for records that disagree. Is everything where I asked, on or inside what it should be, joined up, wired without a problem, and nothing twice? Repair what is wrong with one more design (use "move": true), or in the files. If it is right, or you have no such tools, say so in one line with no block.`;

const changes = (i: { tool: string; label: string }) =>
  i.tool === "edit" || /openform_app\W+(save_shape|design|move)\b/.test(i.label);
const looks = (i: { label: string }) => /openform_app\W+(look|fit|verify|check|wiring|build|run)\b/.test(i.label);

export const VERIFY = "openform noticed that you changed the project.";
const VERIFYING = `${VERIFY} Check what you changed with your openform tools ("check", then "look", "fit", "wiring" or "build" as it applies) and repair what they find. If it is right, or you have no such tools, say so in one line with no block.`;

/** Sends openform's words as the next request, unless the user has moved on or begun to write. */
function send(sessions: SessionStore, session: string, turn: string, words: string): boolean {
  const { drafts, busy } = sessions.getState();
  const current = sessions.current();
  if (busy || current?.id !== session || drafts[session]?.trim() || current.turns.at(-1)?.id !== turn) return false;
  sessions.type(words);
  void sessions.prompt();
  return true;
}

/** How often openform asks by itself before it only says what is missing. */
const MOST_ASKS = 2;

/**
 * Sends an incomplete design back to the agent. Not while the user has begun to
 * write, or has moved to another chat, and at most twice in a row.
 */
function askForRest(
  sessions: SessionStore,
  session: string,
  turn: string,
  project: string,
  gaps: Gaps,
  failed: string[],
) {
  const key = `openform.gaps.${project}.${session}`;
  const times = Number(read(key)) || 0;
  if (times < MOST_ASKS && send(sessions, session, turn, designRequest(gaps, failed))) keep(key, String(times + 1));
}
