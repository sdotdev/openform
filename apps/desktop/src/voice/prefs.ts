// How a call sounds, and which microphone is read. Kept on this computer.

export const SPEEDS = { Slow: 0.9, Normal: 1.1, Fast: 1.35 } as const;

export interface Prefs {
  microphone: string;
  voice: string;
  speed: keyof typeof SPEEDS;
}

const KEY = "openform.voice";
const UNSET: Prefs = { microphone: "", voice: "", speed: "Normal" };

export function prefs(): Prefs {
  try {
    return { ...UNSET, ...(JSON.parse(localStorage.getItem(KEY) ?? "{}") as Partial<Prefs>) };
  } catch {
    // Storage is refused, or what is in it is not ours: the usual ones are used.
    return UNSET;
  }
}

export function setPrefs(change: Partial<Prefs>) {
  try {
    localStorage.setItem(KEY, JSON.stringify({ ...prefs(), ...change }));
  } catch {
    // As above.
  }
}

/** The system's English voices, the ones it calls natural first. */
export function voices(): SpeechSynthesisVoice[] {
  if (!("speechSynthesis" in window)) return [];
  const natural = (v: SpeechSynthesisVoice) => Number(/natural|premium|enhanced/i.test(v.name));
  return speechSynthesis
    .getVoices()
    .filter((v) => v.lang.startsWith("en"))
    .sort((a, b) => natural(b) - natural(a));
}
