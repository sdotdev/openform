import { Button } from "@openform/ui";
import { Volume2, VolumeX } from "@openform/ui/icons";
import { useState } from "react";
import { setSounds, soundsOn } from "./sounds";

/** Turns the sounds of the boxes off and on. */
export function Sounds({ className }: { className: string }) {
  const [on, setOn] = useState(soundsOn);
  return (
    <Button
      variant="ghost"
      size="icon"
      className={`text-muted-foreground ${className}`}
      aria-label="Sounds"
      aria-pressed={on}
      title={on ? "Turn sounds off" : "Turn sounds on"}
      onClick={() => {
        setSounds(!on);
        setOn(!on);
      }}
    >
      {on ? <Volume2 aria-hidden /> : <VolumeX aria-hidden />}
    </Button>
  );
}
