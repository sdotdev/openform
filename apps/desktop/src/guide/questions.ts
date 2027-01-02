// The questions of a project come in a few batches as it grows, not all at the start.
// openform says when a batch is due and what it is about; the agent words the card.
// What was asked and answered is read from the chats, so there is nothing else to keep.

import type { Project } from "@openform/contracts";
import type { Turn } from "../sessions/store";
import { readAnswers } from "./answers";
import { readParts } from "./blocks";

const STAGES = {
  start:
    "what it is for (for themselves, a gift, or a product to sell), which of electronics, soldering, 3D printing or CAD and programming they have done, how much to spend, and where and how it is used",
  build:
    "how they want to put it together (plug-in cables with no cutting, a breadboard, or cutting wires and soldering), which tools they have (soldering iron, 3D printer, drill), and how it is powered",
  finish:
    "finishing it: case material and colour, look and size and daily use; for a product to sell also how many, price, safety rules and packaging",
};
type Stage = keyof typeof STAGES;
const ORDER = Object.keys(STAGES) as Stage[];

/** Requests between two batches, so that they never follow each other. */
const APART = 2;

const mark = (stage: Stage) => `Questions due (${stage}).`;

type Said = Pick<Turn, "prompt" | "items">;

const carded = (turn: Said) =>
  turn.items.some((i) => i.kind === "reply" && readParts(i.text).some((p) => p.block?.kind === "questions"));

/** What to tell the agent about a batch that is due now, or nothing. `turns` are all the project's, oldest first. */
export function questionsDue(turns: Said[], project: Project | undefined): string {
  if (!project) return "";
  const marked = (s: Stage) => turns.filter((t) => t.prompt.includes(mark(s)));
  const done = (s: Stage) => marked(s).some(carded);
  // A project that was there before (an example, or one already built) is left alone.
  if (project.parts.length && !marked("start").length) return "";
  const stage = ORDER.find((s) => !done(s));
  if (!stage) return "";
  if (stage === "build" && !project.parts.length) return "";
  if (stage === "finish" && !project.wires.length) return "";
  const last = turns.findLastIndex(carded);
  if (stage !== "start" && turns.length - 1 - last < APART) return "";
  return `${mark(stage)} Do what is asked first, then end with one questions card of 3 to 5 on: ${STAGES[stage]}. Leave out what they have already said and what this product does not need. In a field they know, ask in more depth with exact terms; otherwise use plain words and recommend one.`;
}

/** The answers given so far, for a chat that begins anew. */
export function answered(turns: Said[]): string {
  const all = turns.flatMap((t) => {
    const at = t.prompt.indexOf("My answers:\n");
    return at < 0 ? [] : (readAnswers(t.prompt.slice(at))?.answers ?? []);
  });
  // A later answer to the same question stands.
  const latest = new Map(all.map((a) => [a.ask, a.said]));
  if (!latest.size) return "";
  return `The user's answers so far (keep to them, do not ask again):\n${[...latest].map(([a, s]) => `- ${a} ${s}`).join("\n")}`;
}
