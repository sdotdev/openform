import {
  Check,
  Circle,
  CircleDashed,
  Hand,
  Hourglass,
  Loader,
  OctagonPause,
  Pause,
  Undo as Undo2,
  Unplug,
  X,
} from "@openform/ui/icons";
import { type AgentStatus, statusLabel } from "./crew";

const icons = {
  ready: Circle,
  between: Pause,
  queued: CircleDashed,
  working: Loader,
  waiting: Hand,
  blocked: OctagonPause,
  interrupted: Unplug,
  review: Hourglass,
  returned: Undo2,
  done: Check,
  failed: X,
};

/** Status as an icon and a word. Colour only repeats what they say. */
export function StatusMark({ status, wordless = false }: { status: AgentStatus; wordless?: boolean }) {
  const Icon = icons[status];
  return (
    <span className="crew-status" data-status={status}>
      <Icon aria-hidden size={14} strokeWidth={2.4} />
      <span className={wordless ? "crew-sr" : undefined}>{statusLabel[status]}</span>
    </span>
  );
}
