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

/** "No more updates" and the like ask the call to stop reporting on its own; asking for updates again undoes it. */
export function wantsUpdates(heard: string): boolean | undefined {
  if (
    /\b(no more|stop|don'?t (want|give)\b.*?)\s*(\w+ ){0,3}?updates?\b|\b(be|stay) quiet\b|\bstop talking\b/i.test(
      heard,
    )
  )
    return false;
  if (/\b(give me|i want|send me)\b.*\bupdates?\b|\bupdates? (again|back on)\b/i.test(heard)) return true;
}

/** A reply is said this many sentences deep. The rest is read in the chat. */
export const SPOKEN = 4;
