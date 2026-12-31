// The microphone, open: its samples go to the speech models, and what they make of
// them comes back. The browser takes the computer's own sound back out of it.
import { type Heard, speech } from "../transport";
import { prefs } from "./prefs";

export type { Heard };

export interface Mic {
  /** The words since the last `take`, finished. It goes on listening. */
  take(): Promise<string>;
  /** Closes the microphone and gives the rest of the words. */
  stop(): Promise<string>;
  mute(muted: boolean): void;
}

export async function openMic(
  onHeard: (heard: Heard) => void,
  onLevel: (level: number) => void,
  onProblem: (problem: Error) => void,
): Promise<Mic> {
  const { microphone } = prefs();
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: {
      channelCount: 1,
      echoCancellation: true,
      noiseSuppression: true,
      autoGainControl: true,
      // One that was unplugged since is passed over.
      ...(microphone && { deviceId: { ideal: microphone } }),
    },
  });
  const audio = new AudioContext({ sampleRate: 16_000 });
  let node: AudioWorkletNode | undefined;
  let closed = false;
  const close = () => {
    for (const track of stream.getTracks()) track.stop();
    void audio.close();
  };
  const waiting: Float32Array[] = [];
  let feeding: Promise<void> = Promise.resolve();
  let fed = false;
  let ready = false;
  // One call at a time, so that the samples arrive in order. What piles up meanwhile goes together.
  const feed = () => {
    if (fed || !ready || !waiting.length) return;
    fed = true;
    const chunks = waiting.splice(0);
    const samples = new Float32Array(chunks.reduce((length, c) => length + c.length, 0));
    let at = 0;
    for (const chunk of chunks) {
      samples.set(chunk, at);
      at += chunk.length;
    }
    feeding = speech
      .feed(samples)
      .then(onHeard, (error) => onProblem(new Error(String(error))))
      .finally(() => {
        fed = false;
        feed();
      });
  };
  try {
    // The microphone is read at once, so that nothing said while the models load is lost.
    await audio.audioWorklet.addModule("/mic-worklet.js");
    node = new AudioWorkletNode(audio, "openform-mic");
    node.port.onmessage = ({ data }: MessageEvent<Float32Array>) => {
      onLevel(Math.min(1, Math.sqrt(data.reduce((sum, s) => sum + s * s, 0) / data.length) * 8));
      waiting.push(data);
      feed();
    };
    audio.createMediaStreamSource(stream).connect(node);
    await speech.start();
  } catch (error) {
    close();
    throw error;
  }
  ready = true;
  feed();

  let last: Promise<unknown> = Promise.resolve();
  /** Everything read so far has been given to the models, and `then` runs before any more is. One at a time. */
  const settled = (then: () => Promise<string>) => {
    const next = last
      .catch(() => {})
      .then(async () => {
        while (fed || waiting.length) {
          feed();
          await feeding;
        }
        ready = false;
        try {
          return await then();
        } finally {
          ready = !closed;
          feed();
        }
      });
    last = next;
    return next;
  };
  return {
    take: () =>
      settled(async () => {
        if (closed) return "";
        const words = await speech.stop();
        await speech.start();
        return words;
      }),
    stop() {
      // Nothing more is read, so that nothing is sent to a recording that has ended.
      if (node) node.port.onmessage = null;
      for (const track of stream.getTracks()) track.stop();
      return settled(async () => {
        closed = true;
        const words = await speech.stop();
        void audio.close();
        return words;
      });
    },
    mute(muted) {
      for (const track of stream.getAudioTracks()) track.enabled = !muted;
    },
  };
}

/** What went wrong, in words for the person. */
export function micProblem(error: unknown): string {
  const name = error instanceof DOMException ? error.name : "";
  if (name === "NotAllowedError")
    return "openform may not use the microphone. Allow it in this computer's privacy settings.";
  if (name === "NotFoundError") return "No microphone was found on this computer.";
  return error instanceof Error ? error.message : String(error);
}
