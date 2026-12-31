// The two ways to talk: dictation into the box, and a voice call with the agent.
// The words are worked out on this computer.
import { Button } from "@openform/ui";
import { Popover, PopoverContent, PopoverTrigger } from "@openform/ui/components/popover";
import { AudioLines, Mic as MicIcon, Square } from "@openform/ui/icons";
import { isTauri } from "@tauri-apps/api/core";
import { useCallback, useEffect, useEffectEvent, useRef, useState } from "react";
import { Details } from "../engines/Details";
import { type Engine, link as engines } from "../engines/manager";
import { useCommand, useEngines } from "../engines/use";
import { size } from "../engines/words";
import type { Turn } from "../sessions/store";
import { CallControls } from "./Call";
import { type Heard, type Mic, micProblem, openMic } from "./mic";
import { prefs, SPEEDS, voices } from "./prefs";
import { isEcho, SPOKEN, sentences, speakable, wantsUpdates } from "./say";
import { BARS, Waveform } from "./Waveform";

/** A press longer than this is a hold, and letting go ends it. */
const HOLD_MS = 350;
/** This long without a new word ends a turn of speech on a call. */
const TURN_MS = 900;
/** While sound goes on, a word may still be coming. In a noisy room this long without one ends the turn all the same. */
const NOISY_MS = 3000;
/** Louder than this is somebody speaking. */
const LOUD = 0.15;
/** WebKitGTK, which Linux has, comes without voices. */
const canSpeak = () => "speechSynthesis" in window;
/** The turns that were answered aloud, so that the chat can mark them. */
export const spokenTurns = new Set<string>();
/** While the agent works without a word, the call says what it is doing this often. */
const REPORT_MS = 12_000;

export type Voice = ReturnType<typeof useVoice>;

interface Talking {
  /** The box, and how to fill it. `box` is its id: the key works only where the box is on screen. */
  box: string;
  draft: string;
  type: (words: string) => void;
  focus: () => void;
  /** Sends words that were spoken on a call, beside whatever is in the box. */
  send?: (words: string) => void;
  turn?: Turn | undefined;
  running?: boolean;
  /** The agent waits for a yes on screen. */
  asks?: boolean;
}

export function useVoice({ box, draft, type, focus, send, turn, running, asks }: Talking) {
  const engine = useEngines().list.find((e) => e.id === "speech");
  const [mode, setMode] = useState<"off" | "dictating" | "finishing" | "call">("off");
  const [problem, setProblem] = useState<string>();
  const [levels, setLevels] = useState<number[]>([]);
  const [heard, setHeard] = useState<Heard>();
  const [muted, setMuted] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const [connected, setConnected] = useState(false);
  const [thinking, setThinking] = useState(false);
  /** The person asked for no more reports. */
  const quiet = useRef(false);
  /** How many sentences of each turn's replies have been said. */
  const counted = useRef(new Map<string, number>());
  const mic = useRef<Promise<Mic> | null>(null);
  const before = useRef("");
  const pressed = useRef(0);
  const taking = useRef(false);
  /** What was said aloud lately, to know it again when the microphone hears it. */
  const spoken = useRef<string[]>([]);
  const saidAt = useRef(0);
  /** How far into each reply the call has read. */
  const read = useRef(new Map<string, number>());

  const loudAt = useRef(0);
  const level = useCallback((now: number) => {
    if (now > LOUD) loudAt.current = Date.now();
    setLevels((all) => [...all, now].slice(-BARS));
  }, []);
  const failed = (error: unknown) => {
    setProblem(micProblem(error));
    void mic.current?.then((m) => m.stop()).catch(() => {});
    mic.current = null;
    setMode("off");
  };
  const open = async (next: "dictating" | "call", onHeard: (h: Heard) => void) => {
    setProblem(undefined);
    setLevels([]);
    setHeard(undefined);
    setMuted(false);
    setMode(next);
    const opening = openMic(onHeard, level, failed);
    mic.current = opening;
    setConnected(false);
    await opening.then(() => setConnected(true), failed);
  };

  // Dictation: the words go into the box as they are said, grey until they are final.
  const dictate = () => {
    if (mode !== "off") return;
    before.current = draft.trim() ? `${draft.trim()} ` : "";
    void open("dictating", (now) => {
      const words = [now.done, now.live].filter(Boolean).join(" ");
      if (words) type(before.current + words);
    });
  };
  const finish = async (keep: boolean) => {
    const opening = mic.current;
    if (!opening) return;
    mic.current = null;
    setMode("finishing");
    try {
      const words = await (await opening).stop();
      type(keep && words ? before.current + words : before.current.trimEnd());
    } catch (error) {
      failed(error);
    }
    setMode("off");
    setTimeout(focus);
  };

  // A call: each turn of speech is sent once the person pauses, and replies are said aloud.
  const hush = () => {
    if (canSpeak()) speechSynthesis.cancel();
    setSpeaking(false);
  };
  const say = (words: string) => {
    if (!words || !canSpeak()) return;
    const line = new SpeechSynthesisUtterance(words);
    const { voice, speed } = prefs();
    const chosen = voices().find((v) => v.name === voice) ?? voices()[0];
    if (chosen) line.voice = chosen;
    line.lang = chosen?.lang ?? "en-US";
    line.rate = SPEEDS[speed];
    const done = () => {
      saidAt.current = Date.now();
      setSpeaking(speechSynthesis.speaking || speechSynthesis.pending);
    };
    line.onend = done;
    line.onerror = done;
    spoken.current = [...spoken.current, words].slice(-6);
    saidAt.current = Date.now();
    setSpeaking(true);
    speechSynthesis.speak(line);
  };
  const onCall = useEffectEvent((now: Heard) => {
    setHeard(now);
    const words = [now.done, now.live].filter(Boolean).join(" ");
    if (!words) return;
    const own = (speaking || Date.now() - saidAt.current < 2000) && isEcho(words, spoken.current.join(" "));
    // Talking over it stops the voice, not the work.
    if (speaking && !own && words.split(" ").length >= 2) hush();
    const paused =
      now.quiet_ms >= NOISY_MS || (now.quiet_ms >= TURN_MS && Date.now() - loudAt.current >= TURN_MS - 200);
    if (!paused || taking.current || !mic.current) return;
    taking.current = true;
    void mic.current
      .then((m) => m.take())
      .then((final) => {
        setHeard(undefined);
        if (!final || own) return;
        quiet.current = !(wantsUpdates(final) ?? !quiet.current);
        // Answered at once, as a person would, before the agent has read a word of it.
        say(running ? "Got it." : "Sure, on it.");
        setThinking(true);
        send?.(final);
      }, failed)
      .finally(() => {
        taking.current = false;
      });
  });
  const call = () => {
    // Only what is said from here on.
    read.current = new Map(
      (turn?.items ?? []).flatMap((i) => (i.kind === "reply" ? [[`${turn?.id}/${i.block}`, i.text.length]] : [])),
    );
    spoken.current = [];
    quiet.current = false;
    setThinking(false);
    void open("call", onCall);
  };
  const hangUp = () => {
    hush();
    const opening = mic.current;
    mic.current = null;
    setMode("off");
    void opening?.then((m) => m.stop()).catch(() => {});
  };
  const mute = () => {
    void mic.current?.then((m) => m.mute(!muted));
    setMuted(!muted);
  };

  const inCall = mode === "call";
  const readAloud = useEffectEvent((turn: Turn | undefined) => {
    if (!inCall || !turn) return;
    // Marked as soon as it starts, so that the mark is there when its words are drawn.
    if (turn.ended === undefined) spokenTurns.add(turn.id);
    for (const item of turn.items) {
      if (item.kind !== "reply") continue;
      const key = `${turn.id}/${item.block}`;
      const next = sentences(speakable(item.text), read.current.get(key) ?? 0, turn.ended !== undefined);
      read.current.set(key, next.upTo);
      for (const sentence of next.say) {
        const said = counted.current.get(turn.id) ?? 0;
        counted.current.set(turn.id, said + 1);
        if (said < SPOKEN) say(sentence);
        else if (said === SPOKEN) say("The rest is in the chat.");
      }
      if (next.say.length) setThinking(false);
    }
  });
  useEffect(() => readAloud(turn), [turn]);
  const report = useEffectEvent(() => {
    const now = turn?.items.findLast((i) => i.kind === "tool");
    if (!quiet.current && !speaking && Date.now() - saidAt.current >= REPORT_MS && now?.kind === "tool")
      say(`Still working. ${speakable(now.label)}.`);
  });
  useEffect(() => {
    if (!inCall || !running) return;
    const timer = setInterval(() => report(), 1000);
    return () => clearInterval(timer);
  }, [inCall, running]);
  const needsYes = useEffectEvent(() => {
    if (inCall) say("I need your OK on screen before I go on.");
  });
  useEffect(() => {
    if (asks) needsYes();
  }, [asks]);
  // Leaving the chat closes the microphone.
  useEffect(
    () => () => {
      if (canSpeak()) speechSynthesis.cancel();
      void mic.current?.then((m) => m.stop()).catch(() => {});
    },
    [],
  );

  // Hold Ctrl+M to dictate. A short press leaves it on until the next one.
  const press = () => {
    if (mode === "dictating") return void finish(true);
    pressed.current = Date.now();
    dictate();
  };
  const release = () => {
    if (mic.current && pressed.current && Date.now() - pressed.current >= HOLD_MS) void finish(true);
    pressed.current = 0;
  };
  const key = useEffectEvent((e: KeyboardEvent) => {
    if (engine?.state !== "installed" || !document.getElementById(box)?.checkVisibility()) return;
    if (e.type === "keydown" && e.key === "Escape" && mode === "dictating") {
      e.stopPropagation();
      return void finish(false);
    }
    if (e.type === "keyup") {
      if (e.code === "KeyM" || e.key === "Control") release();
      return;
    }
    if (e.ctrlKey && !e.altKey && !e.metaKey && !e.shiftKey && e.code === "KeyM" && mode !== "call") {
      e.preventDefault();
      if (!e.repeat) press();
    }
  });
  useEffect(() => {
    const listener = (e: KeyboardEvent) => key(e);
    window.addEventListener("keydown", listener, true);
    window.addEventListener("keyup", listener, true);
    return () => {
      window.removeEventListener("keydown", listener, true);
      window.removeEventListener("keyup", listener, true);
    };
  }, []);

  return {
    engine: isTauri() ? engine : undefined,
    mode,
    problem,
    levels,
    heard,
    muted,
    speaking,
    connected,
    thinking: thinking && (running ?? false),
    words: [heard?.done, heard?.live].filter(Boolean).join(" "),
    press,
    release,
    call,
    hangUp,
    mute,
  };
}

/** Said once, before the first use: the models are a download. */
function Offer({ engine, children }: { engine: Engine; children: React.ReactElement }) {
  const { problem, run } = useCommand();
  return (
    <Popover>
      <PopoverTrigger render={children} />
      <PopoverContent className="w-80 text-xs">
        <p>Talking needs two speech models on this computer. What you say stays on it.</p>
        <Details engine={engine} />
        {engine.state === "downloading" ? (
          <p role="status">
            Downloading, {size(engine.receivedBytes)} of {size(engine.downloadBytes)}
          </p>
        ) : (
          <Button size="sm" className="justify-self-start" onClick={() => void run(() => engines.install(engine.id))}>
            Download
          </Button>
        )}
        {(problem ?? engine.problem) && <p className="text-destructive">{problem ?? engine.problem}</p>}
      </PopoverContent>
    </Popover>
  );
}

/** The microphone and the call, in the box's own row of tools. During a call, the call's own controls. */
export function VoiceButtons({ voice, disabled, calls }: { voice: Voice; disabled: boolean; calls: boolean }) {
  const { engine, mode } = voice;
  if (!engine) return null;
  if (mode === "call") return <CallControls voice={voice} />;
  const mic = (
    <Button
      variant="ghost"
      size="icon-sm"
      disabled={disabled || mode === "finishing"}
      aria-label={mode === "dictating" ? "Stop dictating" : "Dictate (hold, or Ctrl+M)"}
      title={mode === "dictating" ? "Stop dictating" : "Dictate (hold, or Ctrl+M)"}
      aria-pressed={mode === "dictating"}
      {...(engine.state === "installed" && {
        onPointerDown: (e: React.PointerEvent<HTMLButtonElement>) => {
          if (e.button !== 0) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          voice.press();
        },
        onPointerUp: voice.release,
        // From the keyboard there is no holding: one press starts and the next stops.
        onClick: (e: React.MouseEvent) => {
          if (e.detail === 0) voice.press();
        },
      })}
    >
      {mode === "dictating" ? <Square aria-hidden className="fill-current" /> : <MicIcon aria-hidden />}
    </Button>
  );
  const call = calls && (
    <Button
      variant="ghost"
      size="icon-sm"
      disabled={disabled || mode !== "off"}
      aria-label="Talk to openform"
      title="Talk to openform"
      {...(engine.state === "installed" && { onClick: voice.call })}
    >
      <AudioLines aria-hidden />
    </Button>
  );
  if (engine.state === "installed")
    return (
      <>
        {mic}
        {call}
      </>
    );
  return (
    <>
      <Offer engine={engine}>{mic}</Offer>
      {call && <Offer engine={engine}>{call}</Offer>}
    </>
  );
}

/** Above the box while dictating, and when the microphone could not be used. */
export function VoiceBar({ voice }: { voice: Voice }) {
  const { mode, problem } = voice;
  if (mode === "dictating" || mode === "finishing")
    return (
      <div className="grid gap-1 rounded-2xl bg-card px-3 py-2">
        <div className="flex">
          <Waveform levels={voice.levels} />
        </div>
        <p role="status" className="truncate text-xs text-muted-foreground">
          {mode === "finishing" ? "Finishing the words…" : "Listening. Let go or press again to stop."}
        </p>
      </div>
    );
  return mode === "off" && problem ? (
    <p role="alert" className="px-1 text-xs text-destructive">
      {problem}
    </p>
  ) : null;
}
