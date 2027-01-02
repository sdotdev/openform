// The skeleton of a view whose layout is only known once its data is read: a brand, the steps, a
// chat's history. What the view drew last is kept as boxes, with no words, and drawn again while it
// is on its way. The idea is that of boneyard-js, measured as the app runs instead of at build time.

import { type ReactNode, useCallback, useContext, useLayoutEffect, useRef, useState } from "react";
import { SessionContext } from "../../context";

/** x, y, width, height, corner radius, and whether it is ink (words, pictures, buttons) or a card. */
type Box = [number, number, number, number, string, 0 | 1];
type Shape = { width: number; boxes: Box[] };

const SOLID = new Set(["IMG", "svg", "CANVAS", "VIDEO", "INPUT", "TEXTAREA", "SELECT", "BUTTON"]);
const CLEAR = new Set(["rgba(0, 0, 0, 0)", "transparent"]);

/** Where the content of an element starts, and how wide it is. */
function inside(host: Element) {
  const r = host.getBoundingClientRect();
  const s = getComputedStyle(host);
  const left = Number.parseFloat(s.paddingLeft) || 0;
  const right = Number.parseFloat(s.paddingRight) || 0;
  const borders = (Number.parseFloat(s.borderLeftWidth) || 0) + (Number.parseFloat(s.borderRightWidth) || 0);
  const bar = host instanceof HTMLElement ? Math.max(0, host.offsetWidth - host.clientWidth - Math.round(borders)) : 0;
  const y = r.y + (Number.parseFloat(s.paddingTop) || 0);
  return { x: r.x + left, y, width: r.width - left - right - bar, rect: r };
}

/** The boxes of what can be seen of a view. */
function measure(host: Element): Shape {
  const { x, y, width, rect } = inside(host);
  const boxes: Box[] = [];
  const add = (r: DOMRect, radius: string, ink: 0 | 1) => {
    const left = Math.max(r.left, rect.left);
    const top = Math.max(r.top, rect.top);
    const w = Math.min(r.right, rect.right) - left;
    const h = Math.min(r.bottom, Math.max(rect.bottom, innerHeight)) - top;
    if (w > 1 && h > 1 && top < innerHeight && boxes.length < 500) boxes.push([left - x, top - y, w, h, radius, ink]);
  };
  const range = document.createRange();
  const walk = (el: Element) => {
    // What is folded away still answers with boxes, which would lie over what follows it.
    if (el.matches("details:not([open]) > :not(summary)")) return;
    const s = getComputedStyle(el);
    if (s.visibility === "hidden" || s.opacity === "0" || el.classList.contains("sr-only")) return;
    // What is scrolled out of sight is passed over, however much of it there is.
    const at = el.getBoundingClientRect();
    if (at.height && (at.bottom < rect.top || at.top > innerHeight)) return;
    if (SOLID.has(el.tagName)) return add(el.getBoundingClientRect(), s.borderRadius, 1);
    if (!CLEAR.has(s.backgroundColor) || (s.borderTopWidth !== "0px" && s.borderLeftWidth !== "0px"))
      add(el.getBoundingClientRect(), s.borderRadius, 0);
    for (const node of el.childNodes) {
      if (node instanceof Element) walk(node);
      else if (node.nodeType === Node.TEXT_NODE && node.textContent?.trim()) {
        range.selectNodeContents(node);
        for (const line of range.getClientRects()) add(line, "4px", 1);
      }
    }
  };
  for (const child of host.children) walk(child);
  return { width, boxes };
}

const keyOf = (project: string, name: string) => `openform.shape.${project}.${name}`;

function useKey(name: string) {
  const project = useContext(SessionContext)?.state.opened?.project.manifest.id;
  // What is the same in every project is named "app:…". No name, nothing is kept.
  const id = name.startsWith("app:") ? "app" : project;
  return id && name ? keyOf(id, name) : "";
}

/** A ref for the element that holds a view: its shape is kept each time it comes to rest. */
export function useRemember(name: string) {
  const key = useKey(name);
  return useCallback(
    (host: Element | null) => {
      if (!host || !key) return;
      let timer: ReturnType<typeof setTimeout> | undefined;
      const keep = () => {
        // Not while it is still coming, is put away, or says that something went wrong.
        if (host.querySelector('[aria-busy="true"], [role="alert"]:not(:empty)') || !host.getBoundingClientRect().width)
          return;
        const shape = measure(host);
        if (shape.boxes.length === 0) return;
        try {
          localStorage.setItem(key, JSON.stringify(shape));
        } catch {
          // No room, or no storage: the plain skeleton serves.
        }
      };
      const soon = () => {
        clearTimeout(timer);
        timer = setTimeout(keep, 600);
      };
      const changes = new MutationObserver(soon);
      changes.observe(host, { subtree: true, childList: true, characterData: true, attributes: true });
      const sizes = new ResizeObserver(soon);
      sizes.observe(host);
      return () => {
        clearTimeout(timer);
        changes.disconnect();
        sizes.disconnect();
      };
    },
    [key],
  );
}

function read(key: string): Shape | undefined {
  try {
    const shape = JSON.parse(localStorage.getItem(key) ?? "null") as Shape | null;
    return shape && Array.isArray(shape.boxes) ? shape : undefined;
  } catch {
    return undefined;
  }
}

/** An element that holds a view whose shape is kept. */
export function Keep({ name, children }: { name: string; children: ReactNode }) {
  return <div ref={useRemember(name)}>{children}</div>;
}

/** The shape kept under this name, if it was measured at the width there is now; `or` otherwise. */
export function Remembered({ name, or }: { name: string; or: ReactNode }) {
  const key = useKey(name);
  const [shape] = useState(() => (key ? read(key) : undefined));
  const [fits, setFits] = useState(true);
  const here = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (shape && here.current) setFits(Math.abs(here.current.getBoundingClientRect().width - shape.width) <= 1);
  }, [shape]);
  if (!shape || !fits) return or;
  return (
    <div
      ref={here}
      role="status"
      aria-label="Loading"
      aria-busy
      className="relative w-full shrink-0"
      style={{ height: Math.max(0, ...shape.boxes.map(([, y, , h]) => y + h)) }}
    >
      {shape.boxes.map(([left, top, width, height, borderRadius, ink]) => (
        <span
          key={`${left} ${top} ${width} ${height} ${ink}`}
          data-slot="skeleton"
          data-fit="kept"
          aria-hidden
          className={ink ? "absolute animate-pulse bg-muted" : "absolute bg-muted/40"}
          style={{ left, top, width, height, borderRadius }}
        />
      ))}
    </div>
  );
}
