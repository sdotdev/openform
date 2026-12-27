// Chat on the left, the product on the right, and a divider between them that
// the mouse drags and the arrow keys move.
import { type CSSProperties, type ReactNode, useRef, useState } from "react";

const KEY = "openform.chat";
const LEAST = 24;
const MOST = 55;
const within = (share: number) => Math.min(MOST, Math.max(LEAST, share));

function remembered() {
  try {
    return within(Number(localStorage.getItem(KEY)) || 36);
  } catch {
    return 36;
  }
}

export function Split({ chat, children }: { chat: ReactNode; children: ReactNode }) {
  const [share, setShare] = useState(remembered);
  const box = useRef<HTMLDivElement>(null);
  const move = (to: number) => {
    const next = within(to);
    setShare(next);
    try {
      localStorage.setItem(KEY, String(next));
    } catch {
      // A preference not kept is not worth failing for.
    }
  };
  return (
    <div ref={box} className="flex h-full min-h-0 flex-col-reverse sm:flex-row">
      {/* In a narrow window the chat goes under the product, where there is room to type. */}
      <div
        className="h-2/5 shrink-0 border-t sm:h-auto sm:w-(--chat) sm:min-w-64 sm:border-t-0"
        style={{ "--chat": `${share}%` } as CSSProperties}
      >
        {chat}
      </div>
      {/* biome-ignore lint/a11y/useSemanticElements: a divider that moves has no element of its own. */}
      <div
        role="separator"
        aria-orientation="vertical"
        aria-label="Width of the chat"
        aria-valuemin={LEAST}
        aria-valuemax={MOST}
        aria-valuenow={Math.round(share)}
        tabIndex={0}
        className="hidden w-1 shrink-0 cursor-col-resize sm:block touch-none border-l hover:bg-ring focus-visible:bg-ring"
        onKeyDown={(e) => {
          if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
          e.preventDefault();
          move(share + (e.key === "ArrowLeft" ? -2 : 2));
        }}
        onPointerDown={(e) => e.currentTarget.setPointerCapture(e.pointerId)}
        onPointerMove={(e) => {
          const room = box.current?.getBoundingClientRect();
          if (e.buttons === 1 && room?.width) move(((e.clientX - room.left) / room.width) * 100);
        }}
      />
      <div className="min-h-0 min-w-0 flex-1">{children}</div>
    </div>
  );
}
