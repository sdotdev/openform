import { Channel, invoke, isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";

export interface JointEvent {
  run: number;
  seq: number;
  sentNs: number;
  joint: number;
  angleDeg: number;
}

export interface StreamSpec {
  run: number;
  ratePerS: number;
  durationMs: number;
  batchMs: number;
}

export interface StreamReport {
  sent: number;
  messages: number;
  elapsedMs: number;
  cancelled: boolean;
  meanOversleptMs: number;
  maxOversleptMs: number;
}

export interface BenchConfig {
  scenario: string;
  quick: boolean;
  shellVersion: string;
  webviewVersion: string | null;
  /** How to keep macOS at full speed, when that is being tested. */
  keep?: { how: string; everyMs: number } | null;
}

export type Transport = "event" | "channel";

/** What the page needs from a desktop shell. */
export interface Host {
  benchConfig(): Promise<BenchConfig | null>;
  mark(name: string): Promise<void>;
  finish(result: unknown): Promise<void>;
  /** Keeps what is measured so far, in case the rest never finishes. */
  save?(result: unknown): Promise<void>;
  /** Absent where there is no Rust core behind the page. */
  stream?: {
    nowNs(): Promise<number>;
    start(transport: Transport, spec: StreamSpec, onEvents: (e: JointEvent[]) => void): Promise<StreamReport>;
    stop(): Promise<void>;
  };
}

const tauri: Host = {
  benchConfig: () => invoke("bench_config"),
  mark: (name) => invoke("bench_mark", { name }),
  finish: (result) => invoke("bench_finish", { result }),
  save: (result) => invoke("bench_save", { result }),
  stream: {
    nowNs: () => invoke("now_ns"),
    async start(transport, spec, onEvents) {
      const channel = new Channel<JointEvent[]>();
      if (transport === "channel") {
        channel.onmessage = onEvents;
        return invoke("start_stream", { transport, spec, channel });
      }
      // The listener stays until the next stream so late events still count.
      stopListening?.();
      stopListening = await listen<JointEvent[]>("joints", (e) => onEvents(e.payload));
      return invoke("start_stream", { transport, spec, channel });
    },
    stop: () => invoke("stop_stream"),
  },
};
let stopListening: (() => void) | undefined;

// In a browser, `?bench=sustained` measures and sends the result back to scripts/safari.mjs.
const scenario = new URLSearchParams(location.search).get("bench");
const post = async (result: unknown, last: boolean) => {
  if (scenario) await fetch(last ? "/finish" : "/save", { method: "POST", body: JSON.stringify(result) });
};
const browser: Host = {
  benchConfig: async () => (scenario ? { scenario, quick: false, shellVersion: "browser", webviewVersion: null } : null),
  mark: async () => {},
  save: (result) => post(result, false),
  finish: (result) => post(result, true),
};

export const host: Host =
  (window as unknown as { electronHost?: Host }).electronHost ?? (isTauri() ? tauri : browser);
