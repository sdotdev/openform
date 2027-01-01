// What the chat's agent is doing now, read from what its turn has said so far.
// Every word comes from a tool it used or a reply it is writing, so that the
// cursor never shows work that is not happening.
import type { TurnId } from "@openform/contracts";
import { FENCE } from "../../guide/blocks";
import type { AgentSession, Item, SessionsState } from "../../sessions/store";
import { visible } from "../../sessions/visible";
import type { ViewId } from "./views";

export interface Activity {
  /** Changes when the agent goes on to something else, also to the same words. */
  key: string;
  words: string;
  /** Where it works. Without one, the cursor stays where it is. */
  view?: ViewId;
  /** The `data-show` of what it works on inside the view. */
  part?: string;
  /** The project file it works on. */
  file?: string;
  /** Whether the view is worth opening for it. */
  open?: boolean;
  /** The step, the same while its words change from running to done. */
  step?: string;
  /** What is boxed: the first of these selectors that is on screen. Only what openform knows. */
  on?: string[];
  /** Whether it takes in what is there, so that the view is scrolled through. */
  read?: boolean;
  /** The lines of the file, when the program said which. */
  lines?: [number, number];
  /** Who of the crew is shown doing it. */
  agent?: Role;
}

/** The agents as they are shown: the chat's AI leads, and its helpers have names of their own. */
export const AGENTS = {
  lead: "Chat agent",
  mechanical: "Modelling agent",
  electronics: "Circuit agent",
  firmware: "Code agent",
  tester: "Test agent",
  brand: "Brand agent",
  // Drawn as packaging is, which nothing else uses.
  packaging: "Build agent",
  // The character of software work, which nothing else uses.
  software: "Research agent",
} as const;
export type Role = keyof typeof AGENTS;

/** By the name the program gives the helper. */
const HELPERS: Record<string, Role> = {
  research: "software",
  brief: "software",
  model: "mechanical",
  circuit: "electronics",
  code: "firmware",
  assembly: "packaging",
  brand: "brand",
  test: "tester",
  // The checking helper's name in chats from before.
  build: "tester",
};

/** The lead's step that sends a helper, such as "model: Make the grooves". */
export function handoffOf(item: Item): { to: Role; task: string } | undefined {
  if (item.kind !== "tool" || item.agent || item.tool !== "other") return undefined;
  const [, name, task] =
    /^(research|brief|model|circuit|code|assembly|brand|test|build): (.+)$/s.exec(item.label) ?? [];
  return name && task ? { to: HELPERS[name] as Role, task } : undefined;
}

/**
 * Who each step belongs to. Only a helper that was really sent is named, all else is
 * the lead's. The step that sends a helper stands with that helper.
 */
export const rolesOf = (items: Item[]): Role[] =>
  items.map((item) => (item.kind === "tool" && (HELPERS[item.agent ?? ""] || handoffOf(item)?.to)) || "lead");

/** Where each agent of a turn last worked, and what it did there. */
export function whereAgents(items: Item[], folder: string) {
  const roles = rolesOf(items);
  const where = new Map<Role, { view: ViewId; words: string }>();
  items.forEach((item, at) => {
    if (item.kind !== "tool") return;
    const view = ofTool({ ...item, outcome: item.outcome && "completed" }, folder)?.view;
    if (view) where.set(roles[at] as Role, { view, words: wordsOf(item, folder) });
  });
  return { where, now: roles.at(-1) };
}

/** A step in plain words, never the command itself. */
export function wordsOf(item: Tool, folder: string): string {
  const done = item.outcome !== undefined;
  const words = handoffOf(item)
    ? done
      ? "Reported back"
      : "Working"
    : ofTool({ ...item, outcome: item.outcome && "completed" }, folder)?.words;
  return words ?? (done ? "Worked" : "Working");
}

type Place = Pick<Activity, "view" | "part" | "file" | "on" | "read" | "open">;

/** All of a view. */
const all = (view: ViewId): Place => ({ view, on: [`#panel-${view}`] });
const DRAWING = '[data-show="drawing"]';
const MODEL = '[data-show="model"]';

/** openform's own tools, as the AI programs name them: the words while it runs and after. */
const OWN: Record<string, [string, string, Place]> = {
  brief: ["Writing the Brief", "Wrote the Brief", { ...all("brief"), open: true }],
  design: [
    "Building the design",
    "Built the design",
    { view: "view3d", part: "model", on: ['[data-show="model"]'], open: true },
  ],
  skill: ["Reading openform's guide", "Read openform's guide", {}],
  overview: ["Reading the project", "Read the project", { ...all("brief"), read: true, open: true }],
  check: ["Checking the project's files", "Checked the project's files", { ...all("files"), read: true }],
  weight: ["Working out the weight", "Worked out the weight", { ...all("materials"), read: true, open: true }],
  costs: ["Adding up the costs", "Added up the costs", { ...all("buy"), read: true, open: true }],
  wiring: [
    "Checking the wiring",
    "Checked the wiring",
    { view: "wiring", part: "drawing", on: [DRAWING], read: true, open: true },
  ],
  fit: ["Checking how the pieces fit", "Checked the fit", { view: "view3d", part: "model", on: [MODEL], open: true }],
  shape: ["Trying a shape", "Tried a shape", { view: "view3d", part: "model", on: [MODEL], open: true }],
  build: ["Compiling the code", "Compiled the code", { ...all("files"), open: true }],
  run: ["Running the simulation", "Ran the simulation", { view: "view3d", part: "run", on: [MODEL], open: true }],
};
const NAMED = /^(?:mcp__)?openform_app(?:__|_|: ?|\.)(\w+)$/;

const quoted = (value: string) => `"${value.replaceAll("\\", "\\\\").replaceAll('"', '\\"')}"`;

/** Notes and records kept as text. The user is not taken to them when they are written. */
const aside = (path: string) =>
  /\.(md|markdown|txt|json|openform)$/i.test(path) &&
  !/^(brief\.md|dossier\.json|requirements\/|parts\/|instances\/|wires\/|materials\/|buying\.json)/.test(path);

/** Where the records and files of a project are seen. */
function placeOf(path: string): Place {
  const wire = /^wires\/([^/]+)\.json$/.exec(path)?.[1];
  if (/^wires\//.test(path))
    return { view: "wiring", part: "drawing", on: [...(wire ? [`[data-wire=${quoted(wire)}]`] : []), DRAWING] };
  if (/^(parts|instances)\//.test(path)) return { view: "view3d", part: "model", file: path, on: [MODEL] };
  if (/^materials\//.test(path)) return all("materials");
  if (/^requirements\/|^dossier\.json$|^brief\.md$/.test(path)) return all("brief");
  if (path === "buying.json") return all("buy");
  // The file as it is read, or its row until it is open.
  const row = `file-${path}`;
  return {
    view: "files",
    part: row,
    file: path,
    on: [`[data-reading=${quoted(path)}]`, `[data-show=${quoted(row)}]`],
  };
}

/**
 * The file a reading names, as Claude's adapter words it: "Read a/b.ino (3 - 8)"
 * or "(from line 3)". Another program may name the path alone.
 */
export function readOf(label: string): { named: string; lines?: [number, number] } | undefined {
  const found = /^(?:Read\s+)?(.+?)(?:\s+\((\d+) - (\d+)\)|\s+\(from line \d+\))?$/.exec(label.trim());
  const named = found?.[1];
  // "Read File" and other words name no file.
  // Some programs call a command a read, and its words are no path.
  if (!named || !/[^\s./\\]\.\w+$|[/\\]/.test(named) || /[*?|<>;"$`\n]|&&|\s--?\w/.test(named)) return undefined;
  const from = Number(found[2]);
  const to = Number(found[3]);
  return { named, ...(from >= 1 && to >= from && { lines: [from, to] }) };
}

/** A path as the project knows it, from whatever a program named. */
export function inProject(named: string, folder: string): string | undefined {
  const slashed = (s: string) => s.trim().replaceAll("\\", "/").replace(/\/+$/, "");
  const path = slashed(named);
  const root = slashed(folder);
  if (root && path.toLowerCase().startsWith(`${root.toLowerCase()}/`)) return path.slice(root.length + 1);
  // Outside the project, or not a path at all.
  return /^([A-Za-z]:|\/|~)|(^|\/)\.\.(\/|$)/.test(path) ? undefined : path.replace(/^\.\//, "");
}

const LEAD = /^(?:Create|Edit|Update|Delete|Write|Change|Add|Move|Rename)\s+/;

type Tool = Extract<Item, { kind: "tool" }>;

function ofTool(item: Tool, folder: string): Omit<Activity, "key"> | undefined {
  const done = item.outcome !== undefined;
  // A step that was refused or failed changed nothing to point at.
  if (done && item.outcome !== "completed") return undefined;
  const own = NAMED.exec(item.label.trim())?.[1];
  if (own !== undefined) {
    const known = OWN[own];
    if (!known) return undefined;
    const [doing, did, place] = known;
    return { words: done ? did : doing, ...place };
  }
  if (item.tool === "edit") {
    // The last file named: a program that takes one away and writes it anew names both.
    const named = item.files.at(-1) ?? item.label.split(",").at(-1)?.trim().replace(LEAD, "") ?? "";
    const path = inProject(named, folder);
    const name = visible((path ?? named.replaceAll("\\", "/")).split("/").at(-1) ?? "").slice(0, 40);
    const gone = /(^|,\s*)Delete\b/.test(item.label) && !/(^|,\s*)(Create|Edit|Write|Update)\b/.test(item.label);
    const [doing, did] = gone ? ["Removing", "Removed"] : ["Writing", "Wrote"];
    const words = `${done ? did : doing} ${name || "a file"}`;
    return path ? { words, ...placeOf(path), open: !aside(path) } : { words };
  }
  if (item.tool === "command") return { words: done ? "Ran a command" : "Running a command" };
  if (item.tool === "web" || item.tool === "search") return { words: done ? "Searched" : "Searching" };
  if (item.tool === "read") {
    const found = readOf(item.label);
    const path = found && inProject(found.named, folder);
    if (!found || !path) return { words: done ? "Read a file" : "Reading a file" };
    const name = visible(path.split("/").at(-1) ?? "").slice(0, 40);
    return {
      words: `${done ? "Read" : "Reading"} ${name}`,
      ...placeOf(path),
      read: true,
      open: !aside(path),
      ...(found.lines && { lines: found.lines }),
    };
  }
  return undefined;
}

/** What a block that is still being written says it is, with the last thing named in it. */
function drafting(reply: string): Omit<Activity, "key"> | undefined {
  const open = reply.lastIndexOf(`\`\`\`${FENCE}`);
  if (open < 0) return undefined;
  const block = reply.slice(open + 3 + FENCE.length);
  if (/\n```[ \t]*(\r?\n|$)/.test(block)) return undefined;
  const kind = /"kind"\s*:\s*"(\w+)"/.exec(block)?.[1];
  if (kind === "brief") return { words: "Writing the Brief", ...all("brief") };
  if (kind === "questions") return { words: "Writing questions for you" };
  if (kind === "circuit") return { words: "Drawing up the wires", view: "wiring", on: [DRAWING], open: true };
  if (kind === "fix") return { words: "Working out a change" };
  if (kind !== "design") return undefined;
  const parts = block.indexOf('"parts"');
  const wires = block.indexOf('"wires"');
  if (wires >= 0 && wires > parts) return { words: "Drawing up the wires", view: "wiring", on: [DRAWING], open: true };
  const named =
    parts < 0 ? undefined : [...block.slice(parts).matchAll(/"name"\s*:\s*"((?:[^"\\\n]){1,40})"/g)].at(-1)?.[1];
  return { words: named ? `Designing: ${visible(named)}` : "Designing", view: "view3d", on: [MODEL], open: true };
}

/** What the agent of the chat on screen is doing and who it is shown as, or nothing when it is at rest. */
export function activityOf(
  state: SessionsState,
  session: AgentSession | undefined,
  folder: string,
  said: (turnId: TurnId, block: string, saved: string, lastPiece: number) => string,
): Activity | undefined {
  const work = doing(state, session, folder, said);
  const turn = session?.turns.at(-1);
  if (!work || !turn) return work;
  const at = turn.items.findLast((i) => i.kind === "tool" && `${turn.id}/${i.call}` === work.step);
  return { ...work, agent: rolesOf(at ? [at] : turn.items.slice(-1))[0] ?? "lead" };
}

function doing(
  state: SessionsState,
  session: AgentSession | undefined,
  folder: string,
  /** A reply's text with what was streamed after what is saved. */
  said: (turnId: TurnId, block: string, saved: string, lastPiece: number) => string,
): Activity | undefined {
  const turn = session?.turns.at(-1);
  // A turn read back from before, whose program has ended since, is not at work.
  if (!session || !turn || turn.ended || !state.open.has(session.id)) return undefined;
  if (state.stopping.has(session.id)) return undefined;
  if (state.approvals.some((a) => a.sessionId === session.id)) return { key: "asks", words: "Waiting for you" };
  // Of steps side by side, one that still runs goes before one that is over.
  const over = turn.items.at(-1);
  const runs = turn.items.findLastIndex((i) => i.kind === "tool" && i.outcome === undefined && !i.interrupted);
  const newest = over?.kind === "tool" && over.outcome !== undefined && runs >= 0 ? runs : turn.items.length - 1;
  for (let at = newest; at >= 0; at--) {
    const item = turn.items[at];
    if (!item) continue;
    if (item.kind === "reply") {
      const text = said(turn.id, item.block, item.text, item.lastPiece);
      const found = drafting(text);
      if (found) return { ...found, key: `${turn.id}/${item.block}/${found.words}`, step: `${turn.id}/${item.block}` };
      // More has come than is saved, so it is still being written.
      if (at === turn.items.length - 1 && text !== item.text)
        return { key: `${turn.id}/${item.block}`, words: "Replying" };
    } else if (item.kind === "tool") {
      // What it shows has its own way there, and the cursor then goes.
      if (NAMED.exec(item.label.trim())?.[1] === "show") return undefined;
      const found = ofTool(item, folder);
      // A step is told of until the next one, so that a quick one is seen too.
      if (found) return { ...found, key: `${turn.id}/${item.call}/${found.words}`, step: `${turn.id}/${item.call}` };
    }
    break;
  }
  return { key: `${turn.id}/thinking`, words: "Thinking" };
}
