// The small sounds of the boxes, made from noise and tones as they are needed, so there
// are no sound files. One press on a speaker button turns them off for good.

const KEY = "openform.sounds";

export type Sound = "tape" | "paper" | "thud" | "clank" | "chime";

/** What was pressed in this window, which holds also where nothing can be kept. */
let chosen: boolean | undefined;

export function soundsOn() {
  if (chosen !== undefined) return chosen;
  try {
    return localStorage.getItem(KEY) !== "off";
  } catch {
    return true;
  }
}

export function setSounds(on: boolean) {
  chosen = on;
  try {
    localStorage.setItem(KEY, on ? "on" : "off");
  } catch {
    // Then it holds until the window closes.
  }
}

let audio: AudioContext | undefined;

/** Some computers let a window make a sound only once it is started from a press. */
function wake() {
  if (!soundsOn() || typeof AudioContext === "undefined") return;
  audio ??= new AudioContext();
  if (audio.state === "suspended") void audio.resume();
}
if (typeof window !== "undefined")
  for (const press of ["pointerdown", "keydown"]) window.addEventListener(press, wake, { capture: true });

export function play(sound: Sound) {
  if (!soundsOn()) return;
  wake();
  const at = audio;
  if (!at) return;
  const now = at.currentTime;
  const out = (from: number, loud: number, long: number) => {
    const gain = at.createGain();
    gain.gain.setValueAtTime(0.0001, from);
    gain.gain.exponentialRampToValueAtTime(loud, from + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.0001, from + long);
    gain.connect(at.destination);
    return gain;
  };
  /** A burst of noise through a filter that slides: what paper and tape are made of. */
  const hiss = (from: number, long: number, loud: number, pitch: number, to: number, rough = 0) => {
    const buffer = at.createBuffer(1, Math.ceil(at.sampleRate * long), at.sampleRate);
    const data = buffer.getChannelData(0);
    let held = 1;
    for (let i = 0; i < data.length; i++) {
      // Roughness is many tiny gaps, as when glue lets go.
      if (i % 220 === 0) held = 1 - Math.random() * rough;
      data[i] = (Math.random() * 2 - 1) * held;
    }
    const source = at.createBufferSource();
    source.buffer = buffer;
    const filter = at.createBiquadFilter();
    filter.type = "bandpass";
    filter.Q.value = 0.9;
    filter.frequency.setValueAtTime(pitch, from);
    filter.frequency.exponentialRampToValueAtTime(to, from + long);
    source.connect(filter).connect(out(from, loud, long));
    source.start(from);
  };
  const tone = (from: number, long: number, loud: number, pitch: number, to = pitch) => {
    const source = at.createOscillator();
    source.frequency.setValueAtTime(pitch, from);
    source.frequency.exponentialRampToValueAtTime(to, from + long);
    source.connect(out(from, loud, long));
    source.start(from);
    source.stop(from + long);
  };
  if (sound === "tape") hiss(now, 0.42, 0.22, 900, 3800, 0.9);
  else if (sound === "paper") hiss(now, 0.16, 0.09, 3200, 1800, 0.6);
  else if (sound === "thud") {
    tone(now, 0.22, 0.25, 130, 55);
    hiss(now, 0.1, 0.08, 400, 200);
  } else if (sound === "clank") {
    tone(now, 0.12, 0.05, 1250, 900);
    hiss(now, 0.06, 0.07, 2600, 2000);
  } else {
    for (const [i, note] of [523.25, 659.25, 783.99, 1046.5].entries()) tone(now + i * 0.07, 0.5, 0.07, note);
  }
}
