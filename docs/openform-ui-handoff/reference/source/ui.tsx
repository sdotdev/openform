// Primitives: shadcn-style Button, plus patterns adapted from KokonutUI (MIT, kokonutui.com)
import React, { useEffect, useRef, useState } from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { clsx } from "clsx";
import { twMerge } from "tailwind-merge";
import { LuChevronDown, LuCheck } from "react-icons/lu";

export const cn = (...a: any[]) => twMerge(clsx(a));

const button = cva(
  "inline-flex shrink-0 items-center justify-center gap-1.5 rounded-full font-medium outline-none transition-[background-color,color,transform,filter] duration-150 focus-visible:ring-2 focus-visible:ring-accent/60 active:scale-[0.97] disabled:pointer-events-none disabled:opacity-40",
  {
    variants: {
      variant: {
        primary: "bg-fg text-bg hover:brightness-90 shadow-[inset_0_1px_0_rgb(255_255_255/0.2),0_1px_2px_rgb(0_0_0/0.2)]",
        accent: "bg-accent text-[#1a0d03] hover:brightness-110 shadow-[inset_0_1px_0_rgb(255_255_255/0.3)]",
        ghost: "text-muted hover:bg-hover hover:text-fg",
        outline: "ring-1 ring-line text-fg hover:bg-hover",
      },
      size: { sm: "h-7 px-3 text-[12px]", md: "h-8 px-3.5 text-[13px]", lg: "h-10 px-5 text-[14px]", icon: "size-8" },
    },
    defaultVariants: { variant: "ghost", size: "md" },
  }
);
export const Button = ({ className, variant, size, ...p }: React.ButtonHTMLAttributes<HTMLButtonElement> & VariantProps<typeof button>) => (
  <button type="button" className={cn(button({ variant, size }), className)} {...p} />
);

/** KokonutUI's double-shell card: a tinted tray holding a raised surface. */
export const Shell = ({ children, className, inner, footer }: any) => (
  <div className={cn("rounded-2xl bg-tray p-1", className)}>
    <div className={cn("rounded-xl bg-card ring-1 ring-line shadow-[0_1px_2px_rgb(0_0_0/0.04),0_14px_34px_-20px_rgb(0_0_0/0.5)]", inner)}>{children}</div>
    {footer}
  </div>
);

export const Orb = ({ hue = 24, size = 20, live = false }: { hue?: number; size?: number; live?: boolean }) => {
  const body = hue === 200 ? "M10 2 18 10 10 18 2 10Z" : hue === 270 || hue === 260 ? "M10 2 17 6v8l-7 4-7-4V6Z" : hue === 160 ? "M10 2a8 8 0 1 1 0 16 8 8 0 0 1 0-16Z" : "M5 2.5h10a2.5 2.5 0 0 1 2.5 2.5v10a2.5 2.5 0 0 1-2.5 2.5H5A2.5 2.5 0 0 1 2.5 15V5A2.5 2.5 0 0 1 5 2.5Z";
  return (
    <svg width={size} height={size} viewBox="0 0 20 20" className={cn("shrink-0", live && "bob")} aria-hidden>
      <path d={body} fill={`hsl(${hue} 80% 62%)`} stroke="var(--bg)" strokeWidth="1" />
      <circle cx="7.6" cy="9.5" r="1.3" fill="#111" /><circle cx="12.4" cy="9.5" r="1.3" fill="#111" />
    </svg>
  );
};

export const Shimmer = ({ children, className }: any) => <span className={cn("shimmer", className)}>{children}</span>;

export function Menu({ trigger, items, value, onPick, up = false }: { trigger: React.ReactNode; items: { id: string; label: string; hint?: string; group?: string }[]; value: string; onPick: (id: string) => void; up?: boolean }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const off = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    document.addEventListener("mousedown", off);
    return () => document.removeEventListener("mousedown", off);
  }, []);
  return (
    <div ref={ref} className="relative">
      <Button size="sm" onClick={() => setOpen(!open)}>
        {trigger}
        <LuChevronDown className={cn("size-3 opacity-60 transition-transform", open && "rotate-180")} />
      </Button>
      {open && (
        <div className={cn("pop absolute left-0 z-40 w-64 rounded-2xl bg-card p-1 shadow-[0_12px_32px_-8px_rgb(0_0_0/0.45)] ring-1 ring-line", up ? "bottom-full mb-2" : "top-full mt-2")}>
          {items.map((i, n) => (
            <React.Fragment key={i.id}>
              {i.group && i.group !== items[n - 1]?.group && <p className="px-2.5 pt-2 pb-1 text-[11px] text-muted">{i.group}</p>}
              <button type="button" className="flex w-full items-center gap-2 rounded-xl px-2.5 py-1.5 text-left hover:bg-hover" onClick={() => { onPick(i.id); setOpen(false); }}>
                <span className="min-w-0 flex-1">
                  <span className="block text-[13px]">{i.label}</span>
                  {i.hint && <span className="block text-[11px] text-muted">{i.hint}</span>}
                </span>
                {value === i.id && <LuCheck className="size-3.5 text-accent" />}
              </button>
            </React.Fragment>
          ))}
        </div>
      )}
    </div>
  );
}

/** After KokonutUI's hold-to-allow: for anything that touches hardware. */
export function HoldButton({ label, done, onConfirm }: { label: string; done: boolean; onConfirm: () => void }) {
  const [holding, setHolding] = useState(false);
  const t = useRef<any>(null);
  const start = () => { if (done) return; setHolding(true); t.current = setTimeout(() => { setHolding(false); onConfirm(); }, 1100); };
  const stop = () => { setHolding(false); clearTimeout(t.current); };
  return (
    <button type="button" onPointerDown={start} onPointerUp={stop} onPointerLeave={stop}
      onKeyDown={(e) => (e.key === " " || e.key === "Enter") && !e.repeat && start()} onKeyUp={stop}
      className="relative h-9 w-full select-none overflow-hidden rounded-full bg-accent/12 px-4 font-medium text-[13px] text-accent ring-1 ring-accent/30">
      {done ? "Sent to board (pretend)" : label}
      <span aria-hidden className="absolute inset-0 flex items-center justify-center bg-accent text-[#1a0d03]"
        style={{ clipPath: holding ? "inset(0 0 0 0)" : "inset(0 100% 0 0)", transition: holding ? "clip-path 1100ms linear" : "clip-path 200ms ease-out" }}>
        {label}
      </span>
    </button>
  );
}
