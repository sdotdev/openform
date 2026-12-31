// What a voice call says aloud, with the computer's own voices.

/** A reply as it is spoken: no code, no marks, no addresses. */
export function speakable(text: string): string {
  return (
    text
      // Fenced blocks, the one still being written too.
      .replace(/```[\s\S]*?(```|$)/g, " ")
      .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
      .replace(/https?:\/\/\S+/g, "a link")
      .replace(/^\s*(#{1,6}|[-*+>]|\d+\.)\s+/gm, "")
      .replace(/^\s*\|.*$/gm, " ")
      .replace(/[*_`~]/g, "")
      .replace(/[ \t]+/g, " ")
      .trim()
  );
}

/** The whole sentences of a text that is still arriving, after its first `from` characters. */
export function sentences(text: string, from: number, ended: boolean): { say: string[]; upTo: number } {
  const say: string[] = [];
  let upTo = from;
  for (const match of text.slice(from).matchAll(/[\s\S]*?(?:[.!?:](?=\s)|\n)/g)) {
    say.push(match[0].trim());
    upTo = from + match.index + match[0].length;
  }
  if (ended && text.slice(upTo).trim()) {
    say.push(text.slice(upTo).trim());
    upTo = text.length;
  }
  return { say: say.filter(Boolean), upTo };
}

const words = (text: string) => text.toLowerCase().match(/[\p{L}\p{N}']+/gu) ?? [];

/** Whether what the microphone heard is openform's own voice, from the speakers. */
export function isEcho(heard: string, spoken: string): boolean {
  const said = new Set(words(spoken));
  const got = words(heard);
  return got.length > 0 && got.filter((w) => said.has(w)).length / got.length > 0.7;
}
