import { FlaskConical, History } from "lucide-react";
import type { EventSource } from "./events.ts";

/** Says when the crew on screen is not live. It reads the events, so no screen can forget it. */
export function SourceNote({ source }: { source: EventSource }) {
  if (source === "live") return null;
  const Icon = source === "sample" ? FlaskConical : History;
  return (
    <span className="crew crew-source">
      <Icon size={14} aria-hidden />
      {source === "sample" ? "Sample data, no agents are running" : "Replay of recorded events"}
    </span>
  );
}
