// A voice call, inside the chat's own box: what is said shows in it, its controls
// stand in its row, and a glow behind it says who is talking.
import { Button } from "@openform/ui";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@openform/ui/components/dropdown-menu";
import { ChevronDown, Mic as MicIcon, MicOff } from "@openform/ui/icons";
import { motion, useReducedMotion } from "motion/react";
import { useState } from "react";
import { type Prefs, prefs, SPEEDS, setPrefs, voices } from "./prefs";
import type { Voice } from "./Voice";

/** What the empty box says during a call: the words being said, or what is going on. */
export function callState(voice: Voice, running: boolean): string {
  if (!voice.connected) return "Connecting…";
  if (voice.words) return voice.words;
  if (voice.speaking) return "openform is speaking…";
  if (voice.muted) return "Muted";
  if (voice.thinking) return "Thinking…";
  if (!("speechSynthesis" in window)) return "Listening… (no voice on this computer: replies are in the chat)";
  return running ? "Listening… the agent is working" : "Listening…";
}

/** A soft light behind the box. Blue and moving with you, pale while openform speaks. */
export function CallGlow({ voice }: { voice: Voice }) {
  const still = useReducedMotion();
  if (voice.mode !== "call") return null;
  const level = voice.muted ? 0 : (voice.levels.at(-1) ?? 0);
  const theirs = voice.speaking;
  return (
    <motion.div
      aria-hidden
      // A gradient and not a blur: a blur that moves is drawn anew each frame, slowly without a graphics card.
      className={`pointer-events-none absolute -inset-x-4 -top-16 -z-10 h-40 bg-radial to-transparent to-70% ${theirs ? "from-foreground" : "from-primary"}`}
      animate={{ opacity: theirs ? (still ? 0.2 : [0.14, 0.3, 0.16]) : 0.2 + level * 0.7 }}
      transition={theirs && !still ? { duration: 1.2, repeat: Number.POSITIVE_INFINITY } : { duration: 0.15 }}
    />
  );
}

/** Three marks that are dots while it is quiet and bars while somebody talks. */
function Talking({ voice }: { voice: Voice }) {
  const still = useReducedMotion();
  const level = voice.muted ? 0 : (voice.levels.at(-1) ?? 0);
  return (
    <span aria-hidden className="flex h-3.5 items-center gap-0.5">
      {[0.7, 1, 0.55].map((share, at) => (
        <motion.span
          key={share}
          className="h-full w-[3px] rounded-full bg-primary"
          animate={{
            scaleY: still ? 0.25 : voice.speaking ? [0.25, share, 0.35] : Math.max(0.22, level * share),
          }}
          transition={
            voice.speaking && !still
              ? { duration: 0.5, delay: at * 0.12, repeat: Number.POSITIVE_INFINITY, repeatType: "mirror" }
              : { duration: 0.08 }
          }
        />
      ))}
    </span>
  );
}

function Settings() {
  const [chosen, setChosen] = useState<Prefs>(prefs);
  const [microphones, setMicrophones] = useState<MediaDeviceInfo[]>([]);
  const change = (next: Partial<Prefs>) => {
    setPrefs(next);
    setChosen({ ...chosen, ...next });
  };
  const list = (label: string, value: string, items: [string, string][], pick: (value: string) => void) => (
    <DropdownMenuGroup>
      <DropdownMenuLabel>{label}</DropdownMenuLabel>
      <DropdownMenuRadioGroup value={value} onValueChange={pick}>
        {items.map(([id, name]) => (
          <DropdownMenuRadioItem key={id} value={id} closeOnClick={false}>
            <span className="truncate">{name}</span>
          </DropdownMenuRadioItem>
        ))}
      </DropdownMenuRadioGroup>
    </DropdownMenuGroup>
  );
  const speaks = voices();
  return (
    <DropdownMenu
      onOpenChange={(open) => {
        if (!open) return;
        void navigator.mediaDevices
          .enumerateDevices()
          .then((all) => setMicrophones(all.filter((d) => d.kind === "audioinput" && d.deviceId)));
      }}
    >
      <DropdownMenuTrigger
        render={<Button variant="ghost" size="icon-xs" aria-label="Voice settings" title="Voice settings" />}
      >
        <ChevronDown aria-hidden />
      </DropdownMenuTrigger>
      <DropdownMenuContent className="max-h-80 w-64" side="top">
        {list(
          "Microphone (from the next call)",
          chosen.microphone,
          [
            ["", "System default"],
            ...microphones.map((m, at): [string, string] => [m.deviceId, m.label || `Microphone ${at + 1}`]),
          ],
          (microphone) => change({ microphone }),
        )}
        {speaks.length > 0 && (
          <>
            <DropdownMenuSeparator />
            {list(
              "Voice",
              chosen.voice || (speaks[0]?.name ?? ""),
              speaks.map((v) => [v.name, v.name]),
              (voice) => change({ voice }),
            )}
            <DropdownMenuSeparator />
            {list(
              "Speed",
              chosen.speed,
              Object.keys(SPEEDS).map((s) => [s, s]),
              (speed) => change({ speed: speed as Prefs["speed"] }),
            )}
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function CallControls({ voice }: { voice: Voice }) {
  return (
    <span className="flex items-center gap-0.5">
      <Button
        variant="ghost"
        size="icon-sm"
        aria-pressed={voice.muted}
        aria-label="Mute"
        title={voice.muted ? "Unmute" : "Mute"}
        onClick={voice.mute}
      >
        {voice.muted ? <MicOff aria-hidden className="text-destructive" /> : <MicIcon aria-hidden />}
      </Button>
      <Settings />
      <Button variant="secondary" size="sm" onClick={voice.hangUp}>
        <Talking voice={voice} />
        {voice.connected ? "End call" : "Cancel"}
      </Button>
    </span>
  );
}
