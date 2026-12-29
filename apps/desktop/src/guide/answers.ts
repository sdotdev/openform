// The answers to an agent's questions, as they are sent and as they are read back.

const HEAD = "My answers:\n";

export const writtenAnswers = (answers: { ask: string; said: string }[]) =>
  HEAD + answers.map((a) => `- ${a.ask.replace(/\s+/g, " ")}\n  ${a.said.replace(/\s+/g, " ")}`).join("\n");

/** Each question with its answer, and what was typed after them. Undefined for other words. */
export function readAnswers(words: string) {
  if (!words.startsWith(HEAD)) return undefined;
  const lines = words.slice(HEAD.length).split("\n");
  const answers: { ask: string; said: string }[] = [];
  let at = 0;
  for (; lines[at]?.startsWith("- ") && lines[at + 1]?.startsWith("  "); at += 2)
    answers.push({ ask: (lines[at] as string).slice(2), said: (lines[at + 1] as string).slice(2) });
  return answers.length ? { answers, rest: lines.slice(at).join("\n").trim() } : undefined;
}
