// Chat on the left, the product on the right, and a divider between them that
// the mouse drags and the arrow keys move.
import { type CSSProperties, type ReactNode, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { CHAT_WIDTH, keep, onForgotten, read } from "./own";

const LEAST = 24;
const MOST = 55;
const within = (share: number) => Math.min(MOST, Math.max(LEAST, share));

const FIRST = 30;
const remembered = () => within(Number(read(CHAT_WIDTH)) || FIRST);

const wide = () => matchMedia("(min-width: 40rem)");
function useWide() {
  return useSyncExternalStore(
    (changed) => {
      const query = wide();
      query.addEventListener("change", changed);
      return () => query.removeEventListener("change", changed);
    },
    () => wide().matches,
  );
}

export function Split({ chat, full, children }: { chat: ReactNode; full: boolean; children: ReactNode }) {
  const [share, setShare] = useState(remembered);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => onForgotten(CHAT_WIDTH, () => setShare(FIRST)), []);
  const move = (to: number) => {
    const next = within(to);
    setShare(next);
    keep(CHAT_WIDTH, String(next));
  };
  const sideBySide = useWide();
  const talk = (
    <div
      key="chat"
      // Put away rather than taken out, so that what is typed and where it was read stay.
      className="side h-2/5 shrink-0 border-t border-edge bg-background text-foreground sm:h-auto sm:w-(--chat) sm:min-w-64 sm:border-t-0"
      hidden={full}
      style={{ "--chat": `${share}%` } as CSSProperties}
    >
      {chat}
    </div>
  );
  const width = (
    // biome-ignore lint/a11y/useSemanticElements: a divider that moves has no element of its own.
    <div
      key="width"
      role="separator"
      aria-orientation="vertical"
      aria-label="Width of the chat"
      aria-valuemin={LEAST}
      aria-valuemax={MOST}
      aria-valuenow={Math.round(share)}
      tabIndex={0}
      hidden={full}
      className="hidden w-1 shrink-0 cursor-col-resize sm:block touch-none border-l border-edge hover:bg-ring focus-visible:bg-ring"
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
  );
  const product = (
    <div key="product" className="min-h-0 min-w-0 flex-1">
      {children}
    </div>
  );
  // In a narrow window the chat goes under the product, where there is room to
  // type, and it comes after it for the keyboard too.
  return (
    <div ref={box} className="flex h-full min-h-0 flex-col sm:flex-row">
      {sideBySide ? [talk, width, product] : [product, width, talk]}
    </div>
  );
}
